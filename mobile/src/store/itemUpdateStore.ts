/**
 * 条目更新发布（内存态，不持久化）：详情页/播放器/歌单等变更方把最新
 * UserData / 删除 / 改名发布给库页已加载列表，替代聚焦整页重拉。
 * 发布时同步合并 browseStore 墙缓存（仅当前活跃账号作用域），并通知局部列表订阅者。
 */
import type { ItemUpdate } from '@/util/itemUpdate';
import { useAccountStore } from '@/store/accountStore';
import { useBrowseStore } from '@/store/browseStore';

/** 列表补丁订阅回调（批量传入，便于一次 setState 合并） */
export type ItemUpdateListener = (updates: readonly ItemUpdate[]) => void;

const listenerSet = new Set<ItemUpdateListener>();

/** 订阅条目补丁，返回取消订阅函数（列表 hook/页面 on mount 订阅，unmount 释放） */
export function subscribeItemUpdate(listener: ItemUpdateListener): () => void {
  listenerSet.add(listener);
  return () => {
    listenerSet.delete(listener);
  };
}

/** 发布单条补丁 */
export function publishItemUpdate(update: ItemUpdate): void {
  publishItemUpdates([update]);
}

/** 批量发布补丁（如详情页集列表整季回写、详情 + 集列表一次发布） */
export function publishItemUpdates(updates: readonly ItemUpdate[]): void {
  if (updates.length === 0) {
    return;
  }
  const active = useAccountStore.getState().active;
  if (active !== null) {
    // wallKey 前缀为 `${serverId}|${userId}|`（见 wallKeyOf），仅更新当前账号缓存
    const accountPrefix = `${active.serverId}|${active.userId}|`;
    useBrowseStore.getState().actions.applyItemUpdates(updates, accountPrefix);
  }
  listenerSet.forEach((listener) => listener(updates));
}
