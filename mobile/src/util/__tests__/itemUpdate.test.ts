/**
 * 条目补丁工具单测：UserData 浅合并、AudioItem favorite 映射、name 更新、
 * 无变化返回原引用、列表批量应用与删除计数。
 */
import type { AudioItem, MediaLibraryItem } from '@/adapter/model';
import { applyItemUpdate, applyItemUpdateToList, type ItemUpdate } from '@/util/itemUpdate';

function mediaItemOf(id: string, overrides?: Partial<MediaLibraryItem>): MediaLibraryItem {
  return {
    id,
    type: 'Movie',
    name: `条目 ${id}`,
    userData: {
      played: false,
      playCount: 0,
      favorite: false,
      playbackPositionMs: 0,
    },
    ...overrides,
  };
}

describe('applyItemUpdate', () => {
  it('UserData 增量浅合并并保留未变字段', () => {
    const item = mediaItemOf('i1', {
      userData: { played: false, playCount: 1, favorite: false, playbackPositionMs: 1000, playedPercentage: 10 },
    });
    const next = applyItemUpdate(item, { itemId: 'i1', userData: { played: true, favorite: true } });
    expect(next).not.toBe(item);
    expect(next.userData).toEqual({
      played: true,
      playCount: 1,
      favorite: true,
      playbackPositionMs: 1000,
      playedPercentage: 10,
    });
  });

  it('无实际变化返回原引用', () => {
    const item = mediaItemOf('i1');
    expect(applyItemUpdate(item, { itemId: 'i1', userData: { played: false } })).toBe(item);
    expect(applyItemUpdate(item, { itemId: 'i1', name: item.name })).toBe(item);
    expect(applyItemUpdate(item, { itemId: 'other', userData: { played: true } })).toBe(item);
  });

  it('AudioItem 无 userData 时映射 favorite 字段', () => {
    const song: AudioItem = { id: 'a1', name: '歌曲', favorite: false };
    const next = applyItemUpdate(song, { itemId: 'a1', userData: { favorite: true } });
    expect(next.favorite).toBe(true);
  });

  it('支持 name 更新（歌单重命名）', () => {
    const item = mediaItemOf('p1', { type: 'Playlist', name: '旧名' });
    const next = applyItemUpdate(item, { itemId: 'p1', name: '新名' });
    expect(next.name).toBe('新名');
  });
});

describe('applyItemUpdateToList', () => {
  it('批量合并、摘除删除条目并统计 removedCount', () => {
    const list = [mediaItemOf('i1'), mediaItemOf('i2'), mediaItemOf('i3')];
    const updates: ItemUpdate[] = [
      { itemId: 'i1', userData: { played: true } },
      { itemId: 'i2', removed: true },
      { itemId: 'i3', name: '新名' },
    ];
    const result = applyItemUpdateToList(list, updates);
    expect(result.changed).toBe(true);
    expect(result.removedCount).toBe(1);
    expect(result.itemList.map((item) => item.id)).toEqual(['i1', 'i3']);
    expect(result.itemList[0].userData.played).toBe(true);
    expect(result.itemList[1].name).toBe('新名');
  });

  it('无匹配变更时返回原数组引用', () => {
    const list = [mediaItemOf('i1')];
    const result = applyItemUpdateToList(list, [{ itemId: 'missing', userData: { played: true } }]);
    expect(result.changed).toBe(false);
    expect(result.itemList).toBe(list);
  });
});
