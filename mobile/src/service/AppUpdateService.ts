/**
 * 应用内更新的下载编排（应用内更新设计 §7.3 / §7.4）：选线路 → 下载（进度 / 取消 /
 * 停滞超时）→ 校验（大小 + APK 文件头）→ 失败换线路 → 拉起系统安装器。
 * 不做断点续传：取消或失败后重试从头下（D7）。安装包落 cacheDirectory/updates/，
 * 已有完整包时跳过下载直接进待安装态（D13）。
 * 本文件是更新相关共享层文件中唯一引用 expo-file-system / expo-intent-launcher 的
 * （D2）：UpdateService / GithubProxyService 只依赖 fetch，TV 侧可直接复用。
 */
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';

import {
  APK_FILE_SUFFIX,
  APK_INSTALL_ACTION,
  APK_MAGIC_BASE64_PREFIX,
  APK_MAGIC_READ_BYTES,
  APK_MIME_TYPE,
  CANCEL_CLEANUP_MAX_ATTEMPTS,
  CANCEL_CLEANUP_RETRY_DELAY_MS,
  INTENT_FLAG_GRANT_READ,
  UPDATE_DOWNLOAD_DIR_NAME,
  UPDATE_DOWNLOAD_STALL_TIMEOUT_MS,
  UPDATE_PROGRESS_THROTTLE_MS,
  UPDATE_STALL_CHECK_INTERVAL_MS,
} from '@/constant/appUpdate';
import { MIN_FREE_DISK_MARGIN_BYTES } from '@/constant/download';
import { githubProxyService, type GithubProxyService } from '@/service/GithubProxyService';
import type { AppReleaseInfo } from '@/service/UpdateService';
import { useSettingsStore } from '@/store/settingsStore';
import {
  useUpdateStore,
  type UpdateDownloadState,
  type UpdateFailReason,
} from '@/store/updateStore';
import { hostOf, type GithubProxyPreference } from '@/util/githubProxy';

/** HTTP 200（下载成功的状态码） */
const HTTP_OK = 200;

/** expo-file-system（legacy）中本服务用到的方法子集 */
export type AppUpdateFileSystem = Pick<
  typeof FileSystem,
  | 'cacheDirectory'
  | 'makeDirectoryAsync'
  | 'readDirectoryAsync'
  | 'deleteAsync'
  | 'getInfoAsync'
  | 'readAsStringAsync'
  | 'getFreeDiskStorageAsync'
  | 'createDownloadResumable'
  | 'getContentUriAsync'
>;

/** expo-intent-launcher 中本服务用到的方法子集 */
export type AppUpdateLauncher = Pick<typeof IntentLauncher, 'startActivityAsync'>;

/** 可注入依赖（单测用假实现；缺省取真实环境值） */
export interface AppUpdateServiceDeps {
  fileSystem: AppUpdateFileSystem;
  launcher: AppUpdateLauncher;
  proxy: Pick<GithubProxyService, 'rankUrlList'>;
  readPreference: () => GithubProxyPreference;
  nowFn: () => number;
}

/** install 的结果：null = 已拉起安装器；其余为未能拉起的原因（页面映射文案） */
export type InstallOutcome = 'not_ready' | 'package_missing' | 'installer_failed' | null;

/** 从设置 store 读取加速设置（服务层消费；store 不反向依赖 service） */
function readPreferenceFromStore(): GithubProxyPreference {
  const state = useSettingsStore.getState();
  return {
    enabled: state.githubProxyEnabled,
    site: state.githubProxySite,
    customSite: state.githubProxyCustomSite,
  };
}

/** 未知错误 → 可打印的文本（日志用） */
function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export class AppUpdateService {
  private readonly fileSystem: AppUpdateFileSystem;

  private readonly launcher: AppUpdateLauncher;

  private readonly proxy: Pick<GithubProxyService, 'rankUrlList'>;

  private readonly readPreference: () => GithubProxyPreference;

  private readonly nowFn: () => number;

  /** 当前活动下载任务（null = 无） */
  private activeResumable: FileSystem.DownloadResumable | null = null;

  /** 当前活动下载的落盘路径（取消时清理半截文件用；null = 无） */
  private activeFileUri: string | null = null;

  /** 运行标识：start / cancel 时自增，在途异步流程据此判断自己是否已被取消或取代 */
  private runToken = 0;

  /** 待安装包的本地路径（进入 ready 时记录，install 消费） */
  private readyFileUri: string | null = null;

  constructor(deps?: Partial<AppUpdateServiceDeps>) {
    this.fileSystem = deps?.fileSystem ?? FileSystem;
    this.launcher = deps?.launcher ?? IntentLauncher;
    this.proxy = deps?.proxy ?? githubProxyService;
    this.readPreference = deps?.readPreference ?? readPreferenceFromStore;
    this.nowFn = deps?.nowFn ?? Date.now;
  }

  /**
   * 开始下载安装包（不抛错，失败写入 store）：本地已有完整包 → 直接待安装；
   * 否则选线路后逐个尝试，每个线路下载后校验，不过则换下一个；全部失败 → failed。
   * 选线路中 / 下载中再次调用无效果；同一版本已待安装也无效果。
   */
  async start(release: AppReleaseInfo): Promise<void> {
    const { asset } = release;
    if (asset === null) {
      return;
    }
    const state = useUpdateStore.getState();
    if (state.phase === 'probing' || state.phase === 'downloading') {
      return;
    }
    if (state.phase === 'ready' && state.version === release.version) {
      return;
    }
    this.runToken += 1;
    const token = this.runToken;
    const fileUri = `${this.dirUri}/${asset.name}`;
    this.readyFileUri = null;
    this.commit(token, {
      phase: 'probing',
      version: release.version,
      progressBytes: 0,
      totalBytes: asset.sizeBytes,
      siteUrl: null,
      failReason: null,
    });
    let candidateList: string[] = [];
    try {
      await this.prepareDir(asset.name);
      if (await this.isCompletePackage(fileUri, asset.sizeBytes)) {
        console.log('[更新] 本地已有完整安装包，跳过下载');
        this.markReady(token, fileUri, asset.sizeBytes);
        return;
      }
      const freeBytes = await this.fileSystem.getFreeDiskStorageAsync();
      if (freeBytes < asset.sizeBytes + MIN_FREE_DISK_MARGIN_BYTES) {
        console.log(`[更新] 存储空间不足：剩余 ${freeBytes}，需要 ${asset.sizeBytes}`);
        this.fail(token, 'no_space');
        return;
      }
      candidateList = await this.proxy.rankUrlList(asset.url, this.readPreference(), asset.sizeBytes);
    } catch (err) {
      console.log('[更新] 下载准备失败:', messageOf(err));
      this.fail(token, 'download');
      return;
    }
    if (token !== this.runToken) {
      return;
    }
    if (candidateList.length === 0) {
      this.fail(token, 'no_route');
      return;
    }
    for (const url of candidateList) {
      if (token !== this.runToken) {
        return;
      }
      this.commit(token, {
        phase: 'downloading',
        siteUrl: url === asset.url ? null : url,
        progressBytes: 0,
      });
      const downloaded = await this.downloadWithStallGuard(url, fileUri, token);
      if (token !== this.runToken) {
        return;
      }
      const complete = downloaded && (await this.isCompletePackage(fileUri, asset.sizeBytes));
      if (complete) {
        console.log(`[更新] 安装包下载完成（${hostOf(url)}）`);
        this.markReady(token, fileUri, asset.sizeBytes);
        return;
      }
      console.log(`[更新] 线路失败（${hostOf(url)}），换下一个线路`);
      await this.fileSystem.deleteAsync(fileUri, { idempotent: true }).catch(() => undefined);
    }
    this.fail(token, 'download');
  }

  /** 取消下载：仅下载中生效（选线路中不可取消，最长约 10 秒自然收敛） */
  async cancel(): Promise<void> {
    if (useUpdateStore.getState().phase !== 'downloading') {
      return;
    }
    this.runToken += 1;
    const resumable = this.activeResumable;
    const fileUri = this.activeFileUri;
    this.activeResumable = null;
    this.activeFileUri = null;
    if (resumable !== null) {
      // cancelAsync 只发起中止：原生下载可能还要再写一会儿，且不保证删除半截文件（2026-12-12 实测）
      await resumable.cancelAsync().catch(() => undefined);
    }
    if (fileUri !== null) {
      await this.deleteQuietlyWithRetry(fileUri);
    }
    this.readyFileUri = null;
    useUpdateStore.getState().setDownload({ phase: 'idle', progressBytes: 0, totalBytes: 0, siteUrl: null });
  }

  /**
   * 清理已下载的安装包（存储空间页调用）：选线路/下载中不生效（避免与在途下载互踩），
   * 删除 updates 目录并复位下载状态；删除失败时静默留给下次下载覆盖。
   */
  async clearDownloadedPackage(): Promise<void> {
    const phase = useUpdateStore.getState().phase;
    if (phase === 'probing' || phase === 'downloading') {
      console.log('[更新] 下载进行中，暂不清理安装包');
      return;
    }
    this.readyFileUri = null;
    await this.deleteQuietlyWithRetry(this.dirUri);
    useUpdateStore.getState().setDownload({
      phase: 'idle',
      progressBytes: 0,
      totalBytes: 0,
      siteUrl: null,
      failReason: null,
    });
  }

  /** 删除半截安装包：删除后确认，被原生写入打断则重试；仍失败则留给下次下载覆盖 */
  private async deleteQuietlyWithRetry(fileUri: string): Promise<void> {
    for (let attempt = 1; attempt <= CANCEL_CLEANUP_MAX_ATTEMPTS; attempt += 1) {
      try {
        await this.fileSystem.deleteAsync(fileUri, { idempotent: true });
      } catch (err) {
        console.log(`[更新] 清理安装包失败（第 ${attempt} 次）:`, messageOf(err));
      }
      let exists = false;
      try {
        exists = (await this.fileSystem.getInfoAsync(fileUri)).exists;
      } catch {
        exists = false;
      }
      if (!exists) {
        return;
      }
      if (attempt < CANCEL_CLEANUP_MAX_ATTEMPTS) {
        await new Promise((resolve) => setTimeout(resolve, CANCEL_CLEANUP_RETRY_DELAY_MS));
      }
    }
    console.log('[更新] 安装包清理未完成，下次下载会覆盖');
  }

  /** 拉起系统安装器（仅待安装态生效）；安装包已被系统清理时回到 idle */
  async install(): Promise<InstallOutcome> {
    const fileUri = this.readyFileUri;
    if (useUpdateStore.getState().phase !== 'ready' || fileUri === null) {
      return 'not_ready';
    }
    try {
      const info = await this.fileSystem.getInfoAsync(fileUri);
      if (!info.exists || info.isDirectory) {
        this.readyFileUri = null;
        useUpdateStore.getState().setDownload({ phase: 'idle', progressBytes: 0, totalBytes: 0 });
        return 'package_missing';
      }
      // 安装器只认 content://：经 expo-file-system 自带的 FileProvider 转换并授予读权限
      const contentUri = await this.fileSystem.getContentUriAsync(fileUri);
      await this.launcher.startActivityAsync(APK_INSTALL_ACTION, {
        data: contentUri,
        type: APK_MIME_TYPE,
        flags: INTENT_FLAG_GRANT_READ,
      });
      return null;
    } catch (err) {
      console.log('[更新] 启动安装器失败:', messageOf(err));
      return 'installer_failed';
    }
  }

  /** 安装包目录 */
  private get dirUri(): string {
    return `${this.fileSystem.cacheDirectory ?? ''}${UPDATE_DOWNLOAD_DIR_NAME}`;
  }

  /** 进入待安装态 */
  private markReady(token: number, fileUri: string, sizeBytes: number): void {
    this.readyFileUri = fileUri;
    this.commit(token, { phase: 'ready', progressBytes: sizeBytes, totalBytes: sizeBytes });
  }

  /** 建目录，并清理目录内其他安装包（上次下载后未安装的旧版本） */
  private async prepareDir(keepName: string): Promise<void> {
    await this.fileSystem.makeDirectoryAsync(this.dirUri, { intermediates: true });
    const nameList = await this.fileSystem.readDirectoryAsync(this.dirUri);
    await Promise.all(
      nameList
        .filter((name) => name.endsWith(APK_FILE_SUFFIX) && name !== keepName)
        .map((name) =>
          this.fileSystem.deleteAsync(`${this.dirUri}/${name}`, { idempotent: true }).catch(() => undefined)
        )
    );
  }

  /** 安装包是否完整：文件存在、大小等于期望、文件头为 APK（ZIP）签名 */
  private async isCompletePackage(fileUri: string, sizeBytes: number): Promise<boolean> {
    try {
      const info = await this.fileSystem.getInfoAsync(fileUri);
      return (
        info.exists &&
        !info.isDirectory &&
        info.size === sizeBytes &&
        (await this.hasApkMagic(fileUri))
      );
    } catch {
      return false;
    }
  }

  /** 读文件头前 4 字节判断是否 ZIP 签名（APK 是 ZIP） */
  private async hasApkMagic(fileUri: string): Promise<boolean> {
    try {
      const head = await this.fileSystem.readAsStringAsync(fileUri, {
        encoding: FileSystem.EncodingType.Base64,
        position: 0,
        length: APK_MAGIC_READ_BYTES,
      });
      return head.startsWith(APK_MAGIC_BASE64_PREFIX);
    } catch {
      return false;
    }
  }

  /**
   * 下载单个线路。停滞看门狗：距上次进度超过 UPDATE_DOWNLOAD_STALL_TIMEOUT_MS 即取消
   * 并判该线路失败（探测合格不代表整包下得完）。请求失败、被取消、非 200 均返回 false。
   */
  private async downloadWithStallGuard(url: string, fileUri: string, token: number): Promise<boolean> {
    let lastProgressAt = this.nowFn();
    // 初始为负无穷：首个进度总是写入（启动即有反馈）
    let lastThrottledAt = -Infinity;
    let stalled = false;
    const resumable = this.fileSystem.createDownloadResumable(url, fileUri, {}, (progress) => {
      lastProgressAt = this.nowFn();
      // 每次写入都刷新停滞计时；写 store 按节流
      if (lastProgressAt - lastThrottledAt < UPDATE_PROGRESS_THROTTLE_MS) {
        return;
      }
      lastThrottledAt = lastProgressAt;
      this.commit(token, {
        progressBytes: progress.totalBytesWritten,
        totalBytes: progress.totalBytesExpectedToWrite,
      });
    });
    this.activeResumable = resumable;
    this.activeFileUri = fileUri;
    const watchdog = setInterval(() => {
      if (this.nowFn() - lastProgressAt > UPDATE_DOWNLOAD_STALL_TIMEOUT_MS) {
        stalled = true;
        console.log(`[更新] 下载停滞（${hostOf(url)}），放弃该线路`);
        void resumable.cancelAsync().catch(() => undefined);
      }
    }, UPDATE_STALL_CHECK_INTERVAL_MS);
    try {
      const result = await resumable.downloadAsync();
      return !stalled && result !== undefined && result.status === HTTP_OK;
    } catch {
      return false;
    } finally {
      clearInterval(watchdog);
      if (this.activeResumable === resumable) {
        this.activeResumable = null;
        this.activeFileUri = null;
      }
    }
  }

  /** 写 store（运行标识已失效则丢弃，避免取消后被在途流程改写状态） */
  private commit(token: number, patch: Partial<UpdateDownloadState>): void {
    if (token !== this.runToken) {
      return;
    }
    useUpdateStore.getState().setDownload(patch);
  }

  /** 记失败 */
  private fail(token: number, reason: UpdateFailReason): void {
    this.commit(token, { phase: 'failed', failReason: reason, progressBytes: 0, siteUrl: null });
  }
}

/** 全局单例（更新页消费） */
export const appUpdateService = new AppUpdateService();
