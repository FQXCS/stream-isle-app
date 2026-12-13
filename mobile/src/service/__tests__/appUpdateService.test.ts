/**
 * AppUpdateService 单测（应用内更新 §6.1）：下载编排、校验、取消竞态、停滞超时、安装。
 * Review Focus 3 / 4 / 6：取消后状态不被改写、停滞换线路、安装必须经 content://。
 * expo-file-system / expo-intent-launcher 以最小替身防止原生加载，实际行为经依赖注入的假实现控制。
 */
import {
  APK_INSTALL_ACTION,
  APK_MIME_TYPE,
  INTENT_FLAG_GRANT_READ,
  UPDATE_DOWNLOAD_DIR_NAME,
  UPDATE_STALL_CHECK_INTERVAL_MS,
} from '@/constant/appUpdate';
import {
  AppUpdateService,
  type AppUpdateFileSystem,
  type AppUpdateLauncher,
} from '@/service/AppUpdateService';
import type { AppReleaseInfo, ReleaseAssetInfo } from '@/service/UpdateService';
import { useUpdateStore } from '@/store/updateStore';
import type { GithubProxyPreference } from '@/util/githubProxy';

jest.mock('expo-file-system/legacy', () => ({ EncodingType: { Base64: 'base64' } }));
jest.mock('expo-intent-launcher', () => ({}));

const ORIGINAL_URL = 'https://github.com/o/r/releases/download/v1.3.0/StreamIsle-mobile-1.3.0.apk';
const PROXY_URL = `https://ghfast.top/${ORIGINAL_URL}`;
const DIR_URI = `file:///cache/${UPDATE_DOWNLOAD_DIR_NAME}`;
const FILE_URI = `${DIR_URI}/StreamIsle-mobile-1.3.0.apk`;
const CONTENT_URI = `content://provider/cache/${UPDATE_DOWNLOAD_DIR_NAME}/StreamIsle-mobile-1.3.0.apk`;

/** ZIP（APK）本地文件头签名 50 4B 03 04 */
const ZIP_SIGNATURE = [0x50, 0x4b, 0x03, 0x04];
/** 「<html」开头：模拟代理站错误页 */
const HTML_SIGNATURE = [0x3c, 0x68, 0x74, 0x6d];
const PACKAGE_BYTES = 100;

/** 造一段定长内容，前若干字节为指定文件头 */
function bytesOf(head: number[], length = PACKAGE_BYTES): Uint8Array {
  const bytes = new Uint8Array(length);
  bytes.set(head);
  return bytes;
}

const APK_BYTES = bytesOf(ZIP_SIGNATURE);
const FAKE_BYTES = bytesOf(HTML_SIGNATURE);

/** 字节内容 → 数组（断言用） */
function listOf(bytes: Uint8Array | undefined): number[] {
  return bytes === undefined ? [] : Array.from(bytes);
}

/** 假文件系统读文件头时返回的 Base64：前 4 字节是 ZIP 签名才是 APK */
function base64HeadOf(bytes: Uint8Array): string {
  return ZIP_SIGNATURE.every((byte, index) => bytes[index] === byte) ? 'UEsDBA==' : 'PD9waA==';
}

const ASSET: ReleaseAssetInfo = {
  name: 'StreamIsle-mobile-1.3.0.apk',
  url: ORIGINAL_URL,
  sizeBytes: APK_BYTES.length,
  digest: null,
};
const RELEASE: AppReleaseInfo = {
  version: '1.3.0',
  name: 'Stream Isle v1.3.0',
  notes: '',
  htmlUrl: 'https://github.com/o/r/releases/tag/v1.3.0',
  asset: ASSET,
};

/** 下载脚本拿到的操作面：写文件、上报进度、被取消信号 */
interface DownloadContext {
  write: (bytes: Uint8Array) => void;
  report: (written: number, total: number) => void;
  cancelled: Promise<void>;
}

/** 下载结果 */
interface DownloadResult {
  status: number;
}

type DownloadScript = (context: DownloadContext) => Promise<DownloadResult>;

/** 假文件系统的可配置替身类型（每个方法都是 jest.Mock） */
type FakeFs = { cacheDirectory: string } & Record<
  Exclude<keyof AppUpdateFileSystem, 'cacheDirectory'>,
  jest.Mock
>;

/** 默认脚本：两次进度上报 + 写完整安装包 */
const OK_SCRIPT: DownloadScript = async ({ write, report }) => {
  report(40, APK_BYTES.length);
  write(APK_BYTES.subarray(0, 40));
  report(APK_BYTES.length, APK_BYTES.length);
  write(APK_BYTES);
  return { status: 200 };
};

/** 构造加速设置（开启 + 自动） */
function pref(): GithubProxyPreference {
  return { enabled: true, site: 'auto', customSite: '' };
}

/** 等待已排队的微任务跑完 */
function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

let now = 0;
let downloadRouteMap: Record<string, DownloadScript> = {};
let fake: FakeFs;
let launcher: { startActivityAsync: jest.Mock };
let proxy: { rankUrlList: jest.Mock };
let service: AppUpdateService;
let disk: Map<string, Uint8Array>;
let dirs: Set<string>;

/** 假文件系统：以「路径 → 字节」表模拟磁盘；下载行为按地址路由到脚本 */
function createFakeFs(): { fake: FakeFs; disk: Map<string, Uint8Array>; dirs: Set<string> } {
  const fileTable = new Map<string, Uint8Array>();
  const dirSet = new Set<string>(['file:///cache/']);
  const implementation = {
    cacheDirectory: 'file:///cache/',
    makeDirectoryAsync: jest.fn(async (uri: string) => {
      dirSet.add(uri);
    }),
    readDirectoryAsync: jest.fn(async (uri: string) =>
      [...fileTable.keys()]
        .filter((path) => path.startsWith(`${uri}/`))
        .map((path) => path.slice(uri.length + 1))
    ),
    deleteAsync: jest.fn(async (uri: string) => {
      // 目录删除：连同内部文件一起清掉（expo-file-system 语义）
      if (dirSet.has(uri)) {
        dirSet.delete(uri);
        [...fileTable.keys()]
          .filter((path) => path.startsWith(`${uri}/`))
          .forEach((path) => fileTable.delete(path));
        return;
      }
      fileTable.delete(uri);
    }),
    getInfoAsync: jest.fn(async (uri: string) => {
      if (dirSet.has(uri)) {
        return { exists: true, uri, isDirectory: true };
      }
      const bytes = fileTable.get(uri);
      return bytes === undefined
        ? { exists: false, uri, isDirectory: false }
        : { exists: true, uri, isDirectory: false, size: bytes.length };
    }),
    readAsStringAsync: jest.fn(
      async (uri: string, options: { position: number; length: number }) => {
        const bytes = fileTable.get(uri);
        if (bytes === undefined) {
          throw new Error('文件不存在');
        }
        return base64HeadOf(bytes.subarray(options.position, options.position + options.length));
      }
    ),
    getFreeDiskStorageAsync: jest.fn(async () => Number.MAX_SAFE_INTEGER),
    getContentUriAsync: jest.fn(
      async (uri: string) => `content://provider${uri.slice('file://'.length)}`
    ),
    createDownloadResumable: jest.fn(
      (
        url: string,
        fileUri: string,
        _options: unknown,
        onProgress: (progress: { totalBytesWritten: number; totalBytesExpectedToWrite: number }) => void
      ) => {
        let markCancelled = (): void => undefined;
        const cancelled = new Promise<void>((resolve) => {
          markCancelled = resolve;
        });
        const context: DownloadContext = {
          write: (bytes) => fileTable.set(fileUri, bytes),
          report: (written, total) =>
            onProgress({ totalBytesWritten: written, totalBytesExpectedToWrite: total }),
          cancelled,
        };
        return {
          downloadAsync: async (): Promise<DownloadResult | undefined> => {
            const result = (downloadRouteMap[url] ?? OK_SCRIPT)(context);
            // 被取消时 downloadAsync 以 undefined 结束（与 expo-file-system 契约一致）
            return Promise.race([result, cancelled.then(() => undefined)]);
          },
          // 真实 cancelAsync 只中止下载、不删除半截文件（2026-12-12 模拟器实测），清理由服务负责
          cancelAsync: async () => {
            markCancelled();
          },
        };
      }
    ),
  };
  return { fake: implementation as unknown as FakeFs, disk: fileTable, dirs: dirSet };
}

beforeEach(() => {
  now = 0;
  downloadRouteMap = {};
  const created = createFakeFs();
  fake = created.fake;
  disk = created.disk;
  dirs = created.dirs;
  proxy = { rankUrlList: jest.fn(async () => [PROXY_URL]) };
  launcher = { startActivityAsync: jest.fn(async () => ({ resultCode: 0 })) };
  service = new AppUpdateService({
    fileSystem: fake as unknown as AppUpdateFileSystem,
    launcher: launcher as unknown as AppUpdateLauncher,
    proxy,
    readPreference: pref,
    nowFn: () => now,
  });
  useUpdateStore.getState().setDownload({
    phase: 'idle',
    version: null,
    progressBytes: 0,
    totalBytes: 0,
    siteUrl: null,
    failReason: null,
  });
});

describe('AppUpdateService.start（下载编排）', () => {
  it('本地已有完整安装包 → 不探测不下载，直接待安装', async () => {
    dirs.add(DIR_URI);
    disk.set(FILE_URI, APK_BYTES);
    await service.start(RELEASE);
    expect(useUpdateStore.getState()).toMatchObject({
      phase: 'ready',
      version: '1.3.0',
      progressBytes: APK_BYTES.length,
    });
    expect(proxy.rankUrlList).not.toHaveBeenCalled();
    expect(fake.createDownloadResumable).not.toHaveBeenCalled();
  });

  it('没有可用线路 → failed + no_route，不发起下载', async () => {
    proxy.rankUrlList.mockResolvedValue([]);
    await service.start(RELEASE);
    expect(useUpdateStore.getState()).toMatchObject({ phase: 'failed', failReason: 'no_route' });
    expect(fake.createDownloadResumable).not.toHaveBeenCalled();
  });

  it('剩余空间不足 → failed + no_space，不选线路', async () => {
    fake.getFreeDiskStorageAsync.mockResolvedValue(APK_BYTES.length);
    await service.start(RELEASE);
    expect(useUpdateStore.getState()).toMatchObject({ phase: 'failed', failReason: 'no_space' });
    expect(proxy.rankUrlList).not.toHaveBeenCalled();
  });

  it('下载成功且校验通过 → 待安装；进度与线路写入 store', async () => {
    downloadRouteMap[PROXY_URL] = async ({ write, report }) => {
      expect(useUpdateStore.getState()).toMatchObject({
        phase: 'downloading',
        siteUrl: PROXY_URL,
        totalBytes: APK_BYTES.length,
      });
      now += 600;
      report(40, APK_BYTES.length);
      expect(useUpdateStore.getState().progressBytes).toBe(40);
      now += 600;
      report(APK_BYTES.length, APK_BYTES.length);
      write(APK_BYTES);
      expect(useUpdateStore.getState().progressBytes).toBe(APK_BYTES.length);
      return { status: 200 };
    };
    await service.start(RELEASE);
    expect(useUpdateStore.getState()).toMatchObject({
      phase: 'ready',
      progressBytes: APK_BYTES.length,
    });
    expect(proxy.rankUrlList).toHaveBeenCalledWith(ORIGINAL_URL, pref(), APK_BYTES.length);
  });

  it('进度上报按节流写入 store（首个进度不节流）', async () => {
    const seen: number[] = [];
    downloadRouteMap[PROXY_URL] = async ({ write, report }) => {
      report(10, 100);
      report(20, 100); // 与上一次同一时刻：被节流
      seen.push(useUpdateStore.getState().progressBytes);
      now += 600;
      report(30, 100);
      seen.push(useUpdateStore.getState().progressBytes);
      write(APK_BYTES);
      return { status: 200 };
    };
    await service.start(RELEASE);
    expect(seen).toEqual([10, 30]);
  });

  it('第一个线路抛错 → 换下一个；直连线路的 siteUrl 为 null', async () => {
    proxy.rankUrlList.mockResolvedValue([PROXY_URL, ORIGINAL_URL]);
    downloadRouteMap[PROXY_URL] = async () => {
      throw new Error('网络断开');
    };
    downloadRouteMap[ORIGINAL_URL] = async ({ write, report }) => {
      expect(useUpdateStore.getState().siteUrl).toBeNull();
      report(100, 100);
      write(APK_BYTES);
      return { status: 200 };
    };
    await service.start(RELEASE);
    expect(useUpdateStore.getState().phase).toBe('ready');
    expect(fake.createDownloadResumable.mock.calls.map((call) => call[0])).toEqual([
      PROXY_URL,
      ORIGINAL_URL,
    ]);
  });

  it('下载成功但文件大小不符 → 删文件 → 换下一个线路', async () => {
    proxy.rankUrlList.mockResolvedValue([PROXY_URL, ORIGINAL_URL]);
    downloadRouteMap[PROXY_URL] = async ({ write }) => {
      write(APK_BYTES.subarray(0, 99));
      return { status: 200 };
    };
    await service.start(RELEASE);
    expect(fake.deleteAsync).toHaveBeenCalledWith(FILE_URI, { idempotent: true });
    expect(useUpdateStore.getState().phase).toBe('ready');
    expect(listOf(disk.get(FILE_URI))).toEqual(listOf(APK_BYTES));
  });

  it('文件大小相同但文件头不是 APK → 同样换线路', async () => {
    proxy.rankUrlList.mockResolvedValue([PROXY_URL, ORIGINAL_URL]);
    downloadRouteMap[PROXY_URL] = async ({ write }) => {
      write(FAKE_BYTES);
      return { status: 200 };
    };
    await service.start(RELEASE);
    expect(useUpdateStore.getState().phase).toBe('ready');
    expect(listOf(disk.get(FILE_URI))).toEqual(listOf(APK_BYTES));
  });

  it('HTTP 非 200 → 判该线路失败', async () => {
    downloadRouteMap[PROXY_URL] = async ({ write }) => {
      write(APK_BYTES);
      return { status: 404 };
    };
    await service.start(RELEASE);
    expect(useUpdateStore.getState()).toMatchObject({ phase: 'failed', failReason: 'download' });
  });

  it('全部线路失败 → failed + download，半截文件被删', async () => {
    proxy.rankUrlList.mockResolvedValue([PROXY_URL, ORIGINAL_URL]);
    downloadRouteMap[PROXY_URL] = async ({ write }) => {
      write(FAKE_BYTES);
      return { status: 200 };
    };
    downloadRouteMap[ORIGINAL_URL] = async () => {
      throw new Error('Connection was reset');
    };
    await service.start(RELEASE);
    expect(useUpdateStore.getState()).toMatchObject({
      phase: 'failed',
      failReason: 'download',
      progressBytes: 0,
    });
    expect(disk.has(FILE_URI)).toBe(false);
  });

  it('开始下载前删除目录内其他 apk，不动目标文件与非 apk 文件', async () => {
    dirs.add(DIR_URI);
    const oldApkUri = `${DIR_URI}/StreamIsle-mobile-1.2.0.apk`;
    const noteUri = `${DIR_URI}/note.txt`;
    const NOTE_BYTES = [0x6b, 0x65, 0x65, 0x70];
    disk.set(oldApkUri, new Uint8Array([0x6f, 0x6c, 0x64]));
    disk.set(noteUri, new Uint8Array(NOTE_BYTES));
    await service.start(RELEASE);
    expect(disk.has(oldApkUri)).toBe(false);
    expect(listOf(disk.get(noteUri))).toEqual(NOTE_BYTES);
    expect(useUpdateStore.getState().phase).toBe('ready');
  });

  it('选线路中 / 下载中再次 start 无效果；同版本待安装时也无效果', async () => {
    proxy.rankUrlList.mockImplementation(async () => {
      await service.start(RELEASE);
      expect(useUpdateStore.getState().phase).toBe('probing');
      return [PROXY_URL];
    });
    await service.start(RELEASE);
    expect(useUpdateStore.getState().phase).toBe('ready');
    await service.start(RELEASE);
    expect(fake.createDownloadResumable).toHaveBeenCalledTimes(1);
  });
});

describe('AppUpdateService.cancel（取消与完成的竞态）', () => {
  it('下载中取消 → idle、半截文件被删；随后底层任务结束也不改写状态', async () => {
    let finishDownload: (result: DownloadResult) => void = () => undefined;
    downloadRouteMap[PROXY_URL] = () =>
      new Promise<DownloadResult>((resolve) => {
        finishDownload = resolve;
      });
    const pending = service.start(RELEASE);
    await flush();
    expect(useUpdateStore.getState().phase).toBe('downloading');
    disk.set(FILE_URI, APK_BYTES.subarray(0, 40));
    await service.cancel();
    expect(useUpdateStore.getState()).toMatchObject({
      phase: 'idle',
      progressBytes: 0,
      siteUrl: null,
    });
    // cancelAsync 不删文件，服务显式清理半截安装包
    expect(fake.deleteAsync).toHaveBeenCalledWith(FILE_URI, { idempotent: true });
    expect(disk.has(FILE_URI)).toBe(false);
    // 取消后底层任务才返回「成功」：不得被写成待安装
    finishDownload({ status: 200 });
    await pending;
    expect(useUpdateStore.getState().phase).toBe('idle');
  });

  it('半截文件被原生写入重建 → 确认后重试清理', async () => {
    downloadRouteMap[PROXY_URL] = () => new Promise<DownloadResult>(() => undefined);
    const pending = service.start(RELEASE);
    await flush();
    disk.set(FILE_URI, APK_BYTES.subarray(0, 40));
    // 第一次删除「无效」（模拟原生中止尚未完成、文件仍被写入）
    fake.deleteAsync.mockImplementationOnce(async () => undefined);
    await service.cancel();
    expect(fake.deleteAsync.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(disk.has(FILE_URI)).toBe(false);
    await pending;
  });

  it('非下载中调用 cancel 无效果', async () => {
    useUpdateStore.getState().setDownload({ phase: 'failed', failReason: 'download' });
    await service.cancel();
    expect(useUpdateStore.getState().phase).toBe('failed');
  });
});

describe('AppUpdateService.clearDownloadedPackage（存储空间页清理安装包）', () => {
  it('待安装态清理 → 删除 updates 目录并复位 idle', async () => {
    await service.start(RELEASE);
    expect(useUpdateStore.getState().phase).toBe('ready');
    expect(disk.has(FILE_URI)).toBe(true);

    await service.clearDownloadedPackage();

    expect(fake.deleteAsync).toHaveBeenCalledWith(DIR_URI, { idempotent: true });
    expect(disk.has(FILE_URI)).toBe(false);
    expect(dirs.has(DIR_URI)).toBe(false);
    expect(useUpdateStore.getState()).toMatchObject({
      phase: 'idle',
      progressBytes: 0,
      totalBytes: 0,
      siteUrl: null,
      failReason: null,
    });
  });

  it('下载中清理 → 不删除文件、不改写下载状态', async () => {
    downloadRouteMap[PROXY_URL] = () => new Promise<DownloadResult>(() => undefined);
    const pending = service.start(RELEASE);
    await flush();
    expect(useUpdateStore.getState().phase).toBe('downloading');
    disk.set(FILE_URI, APK_BYTES.subarray(0, 40));

    await service.clearDownloadedPackage();

    expect(fake.deleteAsync).not.toHaveBeenCalled();
    expect(disk.has(FILE_URI)).toBe(true);
    expect(useUpdateStore.getState().phase).toBe('downloading');
    // 收尾：取消在途下载，避免悬挂任务
    await service.cancel();
    await pending;
  });
});

describe('AppUpdateService 停滞超时', () => {
  it('超过停滞阈值无进度 → 取消该线路并判失败', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    try {
      downloadRouteMap[PROXY_URL] = () => new Promise<DownloadResult>(() => undefined);
      const pending = service.start(RELEASE);
      await flush();
      expect(useUpdateStore.getState().phase).toBe('downloading');
      now += 31_000;
      jest.advanceTimersByTime(UPDATE_STALL_CHECK_INTERVAL_MS);
      await pending;
      expect(useUpdateStore.getState()).toMatchObject({ phase: 'failed', failReason: 'download' });
      expect(fake.createDownloadResumable).toHaveBeenCalledTimes(1);
    } finally {
      jest.useRealTimers();
    }
  });

  it('持续有进度 → 不触发停滞', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate'] });
    try {
      downloadRouteMap[PROXY_URL] = async ({ write, report }) => {
        for (let round = 0; round < 5; round += 1) {
          now += 20_000;
          jest.advanceTimersByTime(UPDATE_STALL_CHECK_INTERVAL_MS);
          report(20 * (round + 1), PACKAGE_BYTES);
        }
        write(APK_BYTES);
        return { status: 200 };
      };
      await service.start(RELEASE);
      expect(useUpdateStore.getState().phase).toBe('ready');
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('AppUpdateService.install', () => {
  /** 走到待安装态 */
  async function reachReady(): Promise<void> {
    await service.start(RELEASE);
    expect(useUpdateStore.getState().phase).toBe('ready');
  }

  it('经 getContentUriAsync 转 content:// 后以安装动作拉起安装器', async () => {
    await reachReady();
    expect(await service.install()).toBeNull();
    expect(fake.getContentUriAsync).toHaveBeenCalledWith(FILE_URI);
    expect(launcher.startActivityAsync).toHaveBeenCalledTimes(1);
    expect(launcher.startActivityAsync).toHaveBeenCalledWith(APK_INSTALL_ACTION, {
      data: CONTENT_URI,
      type: APK_MIME_TYPE,
      flags: INTENT_FLAG_GRANT_READ,
    });
    // 拉起后仍是待安装态：用户从安装器返回可再次点安装
    expect(useUpdateStore.getState().phase).toBe('ready');
  });

  it('非待安装态调用 → not_ready，不拉起安装器', async () => {
    expect(await service.install()).toBe('not_ready');
    expect(launcher.startActivityAsync).not.toHaveBeenCalled();
  });

  it('安装包已被系统清理 → 回到 idle 并返回 package_missing', async () => {
    await reachReady();
    disk.delete(FILE_URI);
    expect(await service.install()).toBe('package_missing');
    expect(useUpdateStore.getState().phase).toBe('idle');
    expect(launcher.startActivityAsync).not.toHaveBeenCalled();
  });

  it('拉起安装器失败 → 返回 installer_failed，状态保持待安装', async () => {
    await reachReady();
    launcher.startActivityAsync.mockRejectedValue(new Error('No Activity found'));
    expect(await service.install()).toBe('installer_failed');
    expect(useUpdateStore.getState().phase).toBe('ready');
  });
});
