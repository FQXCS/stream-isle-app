/**
 * 存储空间/缓存清理域常量（设置 → 存储空间）：各缓存分类对应的目录名与文件名前缀。
 * 目录均位于 FileSystem.cacheDirectory 下（系统「清除缓存」同一口径）；files/ 下的
 * 离线下载、MMKV、SQLite 与 SecureStore 属于用户内容或凭证，不参与缓存清理。
 */

/** expo-image 图片磁盘缓存目录名（Glide InternalCacheDiskCacheFactory 默认目录） */
export const IMAGE_CACHE_DIR_NAME = 'image_manager_disk_cache';

/** RN 内置 Image（Fresco）磁盘缓存目录名：照片查看器整图（react-native-image-viewing）使用 */
export const FRESCO_IMAGE_CACHE_DIR_NAME = 'image_cache';

/** 图书阅读缓存目录名（BookReaderService 阅读时下载的 PDF 原文件） */
export const READER_CACHE_DIR_NAME = 'pdf';

/** 保存相册时原图临时文件目录名（保存完成即删，异常残留由存储空间页兜底） */
export const PHOTO_SAVE_TEMP_DIR_NAME = 'photo-save';

/** 播放器截图临时文件名前缀（原生 PlayerSnapshotModule 写入缓存根目录） */
export const PLAYER_SNAPSHOT_FILE_PREFIX = 'player-snapshot-';
