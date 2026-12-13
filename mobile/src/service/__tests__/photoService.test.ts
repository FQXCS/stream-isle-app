/**
 * PhotoService.saveToGallery 单测：原图临时下载落 cache/photo-save/，
 * 保存完成（或失败）后删除临时文件，异常残留由存储空间页「临时文件」兜底。
 * expo-file-system / expo-media-library 以最小替身防止原生加载。
 */
import * as FileSystem from 'expo-file-system/legacy';
import * as MediaLibrary from 'expo-media-library/legacy';

import type { PhotoItem } from '@/adapter/model';
import { PHOTO_SAVE_TEMP_DIR_NAME } from '@/constant/cache';
import { PhotoService } from '@/service/PhotoService';

jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  makeDirectoryAsync: jest.fn(async () => undefined),
  downloadAsync: jest.fn(async () => ({ status: 200 })),
  deleteAsync: jest.fn(async () => undefined),
}));

jest.mock('expo-media-library/legacy', () => ({
  requestPermissionsAsync: jest.fn(async () => ({ granted: true })),
  createAssetAsync: jest.fn(async () => ({ id: 'asset-1' })),
  getAlbumAsync: jest.fn(async () => ({ id: 'album-1' })),
  createAlbumAsync: jest.fn(async () => ({ id: 'album-1' })),
  addAssetsToAlbumAsync: jest.fn(async () => undefined),
}));

const PHOTO = {
  id: 'photo-1',
  type: 'Photo',
  name: '测试照片',
  userData: {},
  gridImageUrl: 'http://server/grid.jpg',
  viewerImageUrl: 'http://server/viewer.jpg',
  originalImageUrl: 'http://server/original.jpg',
  fileName: 'test.jpg',
} as unknown as PhotoItem;

const TEMP_DIR_URI = `file:///cache/${PHOTO_SAVE_TEMP_DIR_NAME}/`;
const TEMP_FILE_URI = `${TEMP_DIR_URI}test.jpg`;

const downloadMock = FileSystem.downloadAsync as jest.Mock;
const deleteMock = FileSystem.deleteAsync as jest.Mock;
const createAssetMock = MediaLibrary.createAssetAsync as jest.Mock;
const requestPermissionMock = MediaLibrary.requestPermissionsAsync as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  downloadMock.mockResolvedValue({ status: 200 });
  deleteMock.mockResolvedValue(undefined);
  requestPermissionMock.mockResolvedValue({ granted: true });
  createAssetMock.mockResolvedValue({ id: 'asset-1' });
});

describe('PhotoService.saveToGallery（临时原图治理）', () => {
  it('下载到 photo-save 子目录，保存后删除临时文件', async () => {
    const service = new PhotoService();
    await service.saveToGallery(PHOTO);

    expect(FileSystem.makeDirectoryAsync).toHaveBeenCalledWith(TEMP_DIR_URI, {
      intermediates: true,
    });
    expect(downloadMock).toHaveBeenCalledWith(PHOTO.originalImageUrl, TEMP_FILE_URI);
    expect(createAssetMock).toHaveBeenCalledWith(TEMP_FILE_URI);
    expect(deleteMock).toHaveBeenCalledWith(TEMP_FILE_URI, { idempotent: true });
  });

  it('下载失败 → PHOTO_SAVE_FAILED，半截临时文件被删', async () => {
    downloadMock.mockRejectedValueOnce(new Error('连接被重置'));
    const service = new PhotoService();

    await expect(service.saveToGallery(PHOTO)).rejects.toMatchObject({ code: 'PHOTO_SAVE_FAILED' });
    expect(createAssetMock).not.toHaveBeenCalled();
    expect(deleteMock).toHaveBeenCalledWith(TEMP_FILE_URI, { idempotent: true });
  });

  it('无相册权限 → 原样抛 PHOTO_SAVE_PERMISSION_DENIED，临时文件仍被删', async () => {
    requestPermissionMock.mockResolvedValueOnce({ granted: false });
    const service = new PhotoService();

    await expect(service.saveToGallery(PHOTO)).rejects.toMatchObject({
      code: 'PHOTO_SAVE_PERMISSION_DENIED',
    });
    expect(createAssetMock).not.toHaveBeenCalled();
    expect(deleteMock).toHaveBeenCalledWith(TEMP_FILE_URI, { idempotent: true });
  });
});
