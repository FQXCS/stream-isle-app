/**
 * 存储空间服务（设置 → 存储空间）：统计四类缓存占用并逐类清理。
 * 仅处理 FileSystem.cacheDirectory 下的可再生数据：图片缓存（expo-image/Glide + 照片查看器
 * RN Image/Fresco 两套）/ 图书阅读缓存 / 更新安装包 / 临时文件；files/ 下的离线下载
 * （用户内容）、MMKV 与 SQLite（偏好与记录）、SecureStore（登录凭据）不参与清理。
 * expo-image 的磁盘缓存只能整体清理（库无按 URL/key 删除的 API）；Fresco 无 JS 清理 API，
 * 直接删除其缓存目录，下次查看照片时重建。
 */
import { Image } from 'expo-image';
import * as FileSystem from 'expo-file-system/legacy';

import { UPDATE_DOWNLOAD_DIR_NAME } from '@/constant/appUpdate';
import {
  FRESCO_IMAGE_CACHE_DIR_NAME,
  IMAGE_CACHE_DIR_NAME,
  PHOTO_SAVE_TEMP_DIR_NAME,
  PLAYER_SNAPSHOT_FILE_PREFIX,
  READER_CACHE_DIR_NAME,
} from '@/constant/cache';
import { appUpdateService } from '@/service/AppUpdateService';

/** 缓存分类标识：图片 / 图书阅读 / 更新安装包 / 临时文件 */
export type CacheCategoryId = 'image' | 'reader' | 'update' | 'temp';

/** 一次统计结果（单位：字节） */
export interface CacheUsage {
  imageBytes: number;
  readerBytes: number;
  updateBytes: number;
  tempBytes: number;
  /** 四类缓存合计（不含离线下载） */
  totalBytes: number;
  /** 手机内部存储总容量；读取失败为 null（页面隐藏占比文案） */
  phoneTotalBytes: number | null;
}

/** expo-file-system（legacy）中本服务用到的方法子集 */
export type CacheFileSystem = Pick<
  typeof FileSystem,
  | 'cacheDirectory'
  | 'getInfoAsync'
  | 'readDirectoryAsync'
  | 'deleteAsync'
  | 'getTotalDiskCapacityAsync'
>;

/** expo-image 中本服务用到的静态方法子集 */
export type CacheImageModule = Pick<typeof Image, 'clearDiskCache' | 'clearMemoryCache'>;

/** 可注入依赖（单测用假实现；缺省取真实环境值） */
export interface CacheServiceDeps {
  fileSystem: CacheFileSystem;
  image: CacheImageModule;
  /** 清更新安装包（缺省委托 AppUpdateService，含下载中守卫与状态复位） */
  clearUpdatePackage: () => Promise<void>;
}

/** 目录扫描单批并发上限：Glide 缓存条目可能上千，限制桥调用洪峰 */
const SCAN_BATCH_SIZE = 12;

/**
 * 递归统计目录体积：legacy getInfoAsync 对目录不返回真实 size，
 * 只能 readDirectoryAsync 逐项累加；读取失败按 0 处理（统计失败不阻塞页面）。
 */
async function measureDirectory(uri: string, fs: CacheFileSystem): Promise<number> {
  const info = await fs.getInfoAsync(uri).catch(() => null);
  if (info === null || !info.exists) {
    return 0;
  }
  if (!info.isDirectory) {
    return info.size;
  }
  const nameList = await fs.readDirectoryAsync(uri).catch(() => [] as string[]);
  let total = 0;
  // 分批并发，避免一次性打出过多桥调用
  for (let index = 0; index < nameList.length; index += SCAN_BATCH_SIZE) {
    const batchList = nameList.slice(index, index + SCAN_BATCH_SIZE);
    const sizeList = await Promise.all(
      batchList.map((name) => measureDirectory(`${uri}/${name}`, fs))
    );
    total += sizeList.reduce((sum, size) => sum + size, 0);
  }
  return total;
}

export class CacheService {
  private readonly fileSystem: CacheFileSystem;

  private readonly image: CacheImageModule;

  private readonly clearUpdatePackage: () => Promise<void>;

  constructor(deps?: Partial<CacheServiceDeps>) {
    this.fileSystem = deps?.fileSystem ?? FileSystem;
    this.image = deps?.image ?? Image;
    this.clearUpdatePackage =
      deps?.clearUpdatePackage ?? (() => appUpdateService.clearDownloadedPackage());
  }

  /** 统计四类缓存与手机总容量（各分类读取失败按 0；容量读取失败置 null） */
  async measure(): Promise<CacheUsage> {
    const [glideBytes, frescoBytes, readerBytes, updateBytes, tempBytes, phoneTotalBytes] =
      await Promise.all([
        measureDirectory(this.dirUri(IMAGE_CACHE_DIR_NAME), this.fileSystem),
        measureDirectory(this.dirUri(FRESCO_IMAGE_CACHE_DIR_NAME), this.fileSystem),
        measureDirectory(this.dirUri(READER_CACHE_DIR_NAME), this.fileSystem),
        measureDirectory(this.dirUri(UPDATE_DOWNLOAD_DIR_NAME), this.fileSystem),
        this.measureTemp(),
        this.fileSystem.getTotalDiskCapacityAsync().catch(() => null),
      ]);
    // 图片缓存 = expo-image（Glide）+ 照片查看器（RN Image/Fresco）两套磁盘缓存
    const imageBytes = glideBytes + frescoBytes;
    const totalBytes = imageBytes + readerBytes + updateBytes + tempBytes;
    console.log(
      `[缓存] 统计完成：图片 ${imageBytes}（Glide ${glideBytes} + Fresco ${frescoBytes}）/ 图书 ${readerBytes} / 安装包 ${updateBytes} / 临时 ${tempBytes} 字节`
    );
    return { imageBytes, readerBytes, updateBytes, tempBytes, totalBytes, phoneTotalBytes };
  }

  /** 清理某一类缓存（清空后下次使用重新生成；失败抛错由页面 toast） */
  async clear(category: CacheCategoryId): Promise<void> {
    switch (category) {
      case 'image': {
        const [diskCleared, memoryCleared] = await Promise.all([
          this.image.clearDiskCache(),
          this.image.clearMemoryCache(),
        ]);
        console.log(`[缓存] 图片缓存清理：Glide 磁盘 ${diskCleared}，内存 ${memoryCleared}`);
        // Fresco 无 JS 清理 API（RN 内置 Image）：删目录，下次查看照片时重建
        await this.fileSystem.deleteAsync(this.dirUri(FRESCO_IMAGE_CACHE_DIR_NAME), {
          idempotent: true,
        });
        if (!diskCleared) {
          throw new Error('图片磁盘缓存清理失败');
        }
        return;
      }
      case 'reader': {
        await this.fileSystem.deleteAsync(this.dirUri(READER_CACHE_DIR_NAME), { idempotent: true });
        console.log('[缓存] 图书阅读缓存已清理');
        return;
      }
      case 'update': {
        await this.clearUpdatePackage();
        console.log('[缓存] 更新安装包已清理');
        return;
      }
      case 'temp': {
        await this.clearTemp();
        console.log('[缓存] 临时文件已清理');
        return;
      }
    }
  }

  /** 缓存目录下的分类目录 uri（cacheDirectory 以 / 结尾，直接拼接） */
  private dirUri(dirName: string): string {
    return `${this.fileSystem.cacheDirectory ?? ''}${dirName}`;
  }

  /** 临时文件：photo-save 目录 + 缓存根目录的播放器截图残留（原生写入） */
  private async measureTemp(): Promise<number> {
    const dirBytes = await measureDirectory(this.dirUri(PHOTO_SAVE_TEMP_DIR_NAME), this.fileSystem);
    const root = this.fileSystem.cacheDirectory ?? '';
    const nameList = await this.fileSystem.readDirectoryAsync(root).catch(() => [] as string[]);
    const snapshotList = nameList.filter((name) => name.startsWith(PLAYER_SNAPSHOT_FILE_PREFIX));
    let snapshotBytes = 0;
    for (const name of snapshotList) {
      const info = await this.fileSystem.getInfoAsync(`${root}${name}`).catch(() => null);
      if (info !== null && info.exists && !info.isDirectory) {
        snapshotBytes += info.size;
      }
    }
    return dirBytes + snapshotBytes;
  }

  /** 清理临时文件：删 photo-save 目录 + 按前缀删缓存根目录下的截图残留 */
  private async clearTemp(): Promise<void> {
    await this.fileSystem.deleteAsync(this.dirUri(PHOTO_SAVE_TEMP_DIR_NAME), { idempotent: true });
    const root = this.fileSystem.cacheDirectory ?? '';
    const nameList = await this.fileSystem.readDirectoryAsync(root).catch(() => [] as string[]);
    await Promise.all(
      nameList
        .filter((name) => name.startsWith(PLAYER_SNAPSHOT_FILE_PREFIX))
        .map((name) => this.fileSystem.deleteAsync(`${root}${name}`, { idempotent: true }))
    );
  }
}

/** 全局单例（存储空间页消费） */
export const cacheService = new CacheService();
