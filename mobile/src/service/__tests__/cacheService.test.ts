/**
 * CacheService 单测（存储空间页）：四类缓存体积统计与逐类清理路径。
 * expo-file-system / expo-image / expo-intent-launcher 以最小替身防止原生加载，
 * 实际行为经依赖注入的假文件系统与假图片模块控制。
 */
import { UPDATE_DOWNLOAD_DIR_NAME } from '@/constant/appUpdate';
import {
  FRESCO_IMAGE_CACHE_DIR_NAME,
  IMAGE_CACHE_DIR_NAME,
  PHOTO_SAVE_TEMP_DIR_NAME,
  PLAYER_SNAPSHOT_FILE_PREFIX,
  READER_CACHE_DIR_NAME,
} from '@/constant/cache';
import { CacheService, type CacheFileSystem } from '@/service/CacheService';

jest.mock('expo-file-system/legacy', () => ({}));
jest.mock('expo-intent-launcher', () => ({}));
jest.mock('expo-image', () => ({ Image: {} }));

const CACHE_ROOT = 'file:///cache/';
const PHONE_TOTAL_BYTES = 20_000;

/** 假目录树节点 */
interface FakeDir {
  kind: 'dir';
  children: Record<string, FakeNode>;
}

interface FakeFile {
  kind: 'file';
  size: number;
}

type FakeNode = FakeDir | FakeFile;

function dir(children: Record<string, FakeNode>): FakeDir {
  return { kind: 'dir', children };
}

function file(size: number): FakeFile {
  return { kind: 'file', size };
}

interface FakeFsBundle {
  fs: CacheFileSystem;
  root: FakeDir;
  deletedUris: string[];
}

/** 以目录树模拟文件系统（与 expo-file-system/legacy 的最小语义一致） */
function createFakeFs(root: FakeDir): FakeFsBundle {
  const deletedUris: string[] = [];

  const nodeOf = (uri: string): FakeNode | null => {
    if (!uri.startsWith(CACHE_ROOT)) {
      return null;
    }
    let node: FakeNode = root;
    for (const part of uri.slice(CACHE_ROOT.length).split('/')) {
      if (part === '') {
        continue;
      }
      if (node.kind !== 'dir') {
        return null;
      }
      const next: FakeNode | undefined = node.children[part];
      if (next === undefined) {
        return null;
      }
      node = next;
    }
    return node;
  };

  const fs = {
    cacheDirectory: CACHE_ROOT,
    getInfoAsync: jest.fn(async (uri: string) => {
      const node = nodeOf(uri);
      if (node === null) {
        return { exists: false, uri, isDirectory: false };
      }
      return {
        exists: true,
        uri,
        isDirectory: node.kind === 'dir',
        size: node.kind === 'file' ? node.size : 0,
        modificationTime: 0,
      };
    }),
    readDirectoryAsync: jest.fn(async (uri: string) => {
      const node = nodeOf(uri);
      if (node === null || node.kind !== 'dir') {
        throw new Error('目录不存在');
      }
      return Object.keys(node.children);
    }),
    deleteAsync: jest.fn(async (uri: string, options?: { idempotent?: boolean }) => {
      const parentUri = uri.slice(0, uri.lastIndexOf('/') + 1);
      const name = uri.slice(parentUri.length);
      const parent = nodeOf(parentUri);
      if (parent === null || parent.kind !== 'dir' || parent.children[name] === undefined) {
        if (options?.idempotent === true) {
          return;
        }
        throw new Error('文件不存在');
      }
      delete parent.children[name];
      deletedUris.push(uri);
    }),
    getTotalDiskCapacityAsync: jest.fn(async () => PHONE_TOTAL_BYTES),
  };

  return { fs: fs as unknown as CacheFileSystem, root, deletedUris };
}

let bundle: FakeFsBundle;
let imageModule: { clearDiskCache: jest.Mock; clearMemoryCache: jest.Mock };
let clearUpdatePackage: jest.Mock;
let service: CacheService;

beforeEach(() => {
  bundle = createFakeFs(
    dir({
      [IMAGE_CACHE_DIR_NAME]: dir({ 'a.jpg': file(100), 'b.jpg': file(50) }),
      // 照片查看器（RN Image/Fresco）磁盘缓存
      [FRESCO_IMAGE_CACHE_DIR_NAME]: dir({ v2: dir({ entry: file(80) }) }),
      // 图书缓存按 serverId/itemId 两层目录组织
      [READER_CACHE_DIR_NAME]: dir({ '1': dir({ '2.pdf': file(300) }) }),
      [UPDATE_DOWNLOAD_DIR_NAME]: dir({ 'StreamIsle-mobile.apk': file(1000) }),
      [PHOTO_SAVE_TEMP_DIR_NAME]: dir({ 'photo.jpg': file(20) }),
      [`${PLAYER_SNAPSHOT_FILE_PREFIX}1.png`]: file(5),
      [`${PLAYER_SNAPSHOT_FILE_PREFIX}2.png`]: file(7),
      // 缓存根目录的其他文件不属于临时文件，不计入
      'unrelated.txt': file(42),
      // 其他缓存目录不属于四类之一，不计入
      'other-cache': dir({ 'x.bin': file(999) }),
    })
  );
  imageModule = {
    clearDiskCache: jest.fn(async () => true),
    clearMemoryCache: jest.fn(async () => true),
  };
  clearUpdatePackage = jest.fn(async () => undefined);
  service = new CacheService({
    fileSystem: bundle.fs,
    image: imageModule,
    clearUpdatePackage,
  });
});

describe('CacheService.measure（四类缓存统计）', () => {
  it('递归累加各分类目录体积，排除非四类数据', async () => {
    await expect(service.measure()).resolves.toEqual({
      imageBytes: 230,
      readerBytes: 300,
      updateBytes: 1000,
      tempBytes: 32,
      totalBytes: 1562,
      phoneTotalBytes: PHONE_TOTAL_BYTES,
    });
  });

  it('目录缺失按 0 统计，不影响整体结果', async () => {
    bundle = createFakeFs(dir({}));
    service = new CacheService({
      fileSystem: bundle.fs,
      image: imageModule,
      clearUpdatePackage,
    });
    await expect(service.measure()).resolves.toEqual({
      imageBytes: 0,
      readerBytes: 0,
      updateBytes: 0,
      tempBytes: 0,
      totalBytes: 0,
      phoneTotalBytes: PHONE_TOTAL_BYTES,
    });
  });

  it('手机总容量读取失败 → phoneTotalBytes 为 null', async () => {
    (bundle.fs.getTotalDiskCapacityAsync as jest.Mock).mockRejectedValueOnce(new Error('不可用'));
    await expect(service.measure()).resolves.toMatchObject({ phoneTotalBytes: null });
  });
});

describe('CacheService.clear（逐类清理）', () => {
  it('图书缓存 → 删除 pdf 目录', async () => {
    await service.clear('reader');
    expect(bundle.deletedUris).toContain(`${CACHE_ROOT}${READER_CACHE_DIR_NAME}`);
    expect(bundle.root.children[READER_CACHE_DIR_NAME]).toBeUndefined();
  });

  it('临时文件 → 删除 photo-save 目录与截图残留，不动根目录其他文件', async () => {
    await service.clear('temp');
    expect(bundle.root.children[PHOTO_SAVE_TEMP_DIR_NAME]).toBeUndefined();
    expect(bundle.root.children[`${PLAYER_SNAPSHOT_FILE_PREFIX}1.png`]).toBeUndefined();
    expect(bundle.root.children[`${PLAYER_SNAPSHOT_FILE_PREFIX}2.png`]).toBeUndefined();
    expect(bundle.root.children['unrelated.txt']).toBeDefined();
  });

  it('更新安装包 → 委托 AppUpdateService（含下载中守卫与状态复位）', async () => {
    await service.clear('update');
    expect(clearUpdatePackage).toHaveBeenCalledTimes(1);
  });

  it('图片缓存 → 清 Glide 磁盘/内存缓存，并删除 Fresco 目录', async () => {
    await service.clear('image');
    expect(imageModule.clearDiskCache).toHaveBeenCalledTimes(1);
    expect(imageModule.clearMemoryCache).toHaveBeenCalledTimes(1);
    expect(bundle.root.children[FRESCO_IMAGE_CACHE_DIR_NAME]).toBeUndefined();
  });

  it('图片磁盘缓存清理失败 → 抛错（页面 toast），Fresco 与内存缓存照常清理', async () => {
    imageModule.clearDiskCache.mockResolvedValueOnce(false);
    await expect(service.clear('image')).rejects.toThrow('图片磁盘缓存清理失败');
    expect(imageModule.clearMemoryCache).toHaveBeenCalledTimes(1);
    expect(bundle.root.children[FRESCO_IMAGE_CACHE_DIR_NAME]).toBeUndefined();
  });
});
