/**
 * 条目更新发布单测：补丁同步到当前活跃账号 wall 缓存（多账号隔离）、
 * 删除摘除并同步 total、订阅通知与取消订阅。
 */
import type { ItemUpdate } from '@/util/itemUpdate';
import type { MediaLibraryItem } from '@/adapter/model';
import { useAccountStore } from '@/store/accountStore';
import { useBrowseStore, wallKeyOf } from '@/store/browseStore';
import { publishItemUpdate, publishItemUpdates, subscribeItemUpdate } from '@/store/itemUpdateStore';

jest.mock('@/service/BrowseService', () => ({
  fetchLibraries: jest.fn(),
  fetchWallPage: jest.fn(),
}));

jest.mock('@/infra/tlsBypass', () => ({
  syncTlsBypassHosts: jest.fn(),
  probeTls: jest.fn(),
}));

jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn().mockResolvedValue(null),
  setItemAsync: jest.fn().mockResolvedValue(undefined),
  deleteItemAsync: jest.fn().mockResolvedValue(undefined),
}));

function itemOf(id: string): MediaLibraryItem {
  return {
    id,
    type: 'Movie',
    name: `条目 ${id}`,
    userData: { played: false, playCount: 0, favorite: false, playbackPositionMs: 0 },
  };
}

function wallKeyOfAccount(serverId: string, userId: string): string {
  return wallKeyOf(serverId, userId, 'lib1', { sortBy: 'SORT_NAME' }, 'all');
}

describe('itemUpdateStore 发布与订阅', () => {
  const activeKey = wallKeyOfAccount('s1', 'u1');
  const otherKey = wallKeyOfAccount('s2', 'u2');

  beforeEach(() => {
    useAccountStore.setState({ active: { serverId: 's1', userId: 'u1' } });
    useBrowseStore.setState({
      librariesByKey: {},
      walls: {
        [activeKey]: {
          items: [itemOf('i1'), itemOf('i2')],
          total: 2,
          startIndex: 0,
          status: 'DONE',
        },
        [otherKey]: {
          items: [itemOf('i1')],
          total: 1,
          startIndex: 0,
          status: 'DONE',
        },
      },
    });
  });

  it('只更新活跃账号 wall 缓存，其它账号缓存不变', () => {
    publishItemUpdate({ itemId: 'i1', userData: { played: true, favorite: true } });
    const active = useBrowseStore.getState().walls[activeKey];
    const other = useBrowseStore.getState().walls[otherKey];
    expect(active.items[0].userData.played).toBe(true);
    expect(active.items[0].userData.favorite).toBe(true);
    expect(other.items[0].userData.played).toBe(false);
  });

  it('removed 摘除条目并同步 total', () => {
    publishItemUpdate({ itemId: 'i1', removed: true });
    const active = useBrowseStore.getState().walls[activeKey];
    expect(active.items.map((item) => item.id)).toEqual(['i2']);
    expect(active.total).toBe(1);
  });

  it('批量发布一次合并多个条目并通知订阅者，取消订阅后不再回调', () => {
    const received: (readonly ItemUpdate[])[] = [];
    const unsubscribe = subscribeItemUpdate((updates) => received.push(updates));
    publishItemUpdates([
      { itemId: 'i1', userData: { played: true } },
      { itemId: 'i2', name: '新名' },
    ]);
    expect(received).toHaveLength(1);
    expect(received[0]).toHaveLength(2);
    expect(useBrowseStore.getState().walls[activeKey].items[1].name).toBe('新名');
    unsubscribe();
    publishItemUpdate({ itemId: 'i1', userData: { favorite: true } });
    expect(received).toHaveLength(1);
  });
});
