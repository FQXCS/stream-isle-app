/**
 * 列表条目原地补丁工具（详情/播放器 → 库页列表）：不重新请求整页，只按 itemId
 * 合并最新 UserData / 名称 / 删除标记，保持已加载分页顺序与滚动位置。
 */
import type { UserItemData } from '@/adapter/model';

/** 单条条目变更补丁 */
export interface ItemUpdate {
  itemId: string;
  /** 增量 UserData，与条目现有 userData 浅合并 */
  userData?: Partial<UserItemData>;
  /** 条目已删除：列表摘除 */
  removed?: boolean;
  /** 名称变更（歌单重命名等） */
  name?: string;
}

/** 列表条目补丁应用结果 */
export interface ItemListUpdateResult<T> {
  itemList: T[];
  removedCount: number;
  changed: boolean;
}

interface ItemWithUserData {
  userData: UserItemData;
}

interface ItemWithFavorite {
  favorite?: boolean;
}

interface ItemWithName {
  name: string;
}

/** 条目是否带统一 UserData（MediaLibraryItem 家族） */
function hasUserData(item: unknown): item is ItemWithUserData {
  return typeof item === 'object' && item !== null && 'userData' in item;
}

/** 条目是否带扁平收藏字段（AudioItem） */
function hasFavorite(item: unknown): item is ItemWithFavorite {
  return typeof item === 'object' && item !== null && 'favorite' in item;
}

/** 条目是否带名称字段 */
function hasName(item: unknown): item is ItemWithName {
  return typeof item === 'object' && item !== null && 'name' in item;
}

/**
 * 应用单条补丁：UserData 浅合并；AudioItem 映射 favorite；支持 name 更新。
 * 无实际变化时返回原引用，便于调用方跳过重渲染。
 */
export function applyItemUpdate<T extends { id: string }>(item: T, update: ItemUpdate): T {
  if (item.id !== update.itemId) {
    return item;
  }
  let next: T = item;
  let changed = false;
  if (update.userData !== undefined) {
    if (hasUserData(next)) {
      const nextUserData: UserItemData = { ...next.userData, ...update.userData };
      if (userDataChanged(next.userData, nextUserData)) {
        next = { ...next, userData: nextUserData } as T;
        changed = true;
      }
    } else if (
      hasFavorite(next) &&
      update.userData.favorite !== undefined &&
      next.favorite !== update.userData.favorite
    ) {
      next = { ...next, favorite: update.userData.favorite } as T;
      changed = true;
    }
  }
  if (update.name !== undefined && hasName(next) && next.name !== update.name) {
    next = { ...next, name: update.name } as T;
    changed = true;
  }
  return changed ? next : item;
}

/** 比较合并后的 UserData 是否与旧值有差异（字段少，浅比较足够） */
function userDataChanged(prev: UserItemData, next: UserItemData): boolean {
  return (
    prev.played !== next.played ||
    prev.playCount !== next.playCount ||
    prev.favorite !== next.favorite ||
    prev.playbackPositionMs !== next.playbackPositionMs ||
    prev.playedPercentage !== next.playedPercentage
  );
}

/**
 * 将一批补丁应用到列表：匹配条目调用 applyItemUpdate，removed 条目摘除并计数。
 * 无匹配变化时返回原数组引用。
 */
export function applyItemUpdateToList<T extends { id: string }>(
  itemList: readonly T[],
  updates: readonly ItemUpdate[]
): ItemListUpdateResult<T> {
  if (updates.length === 0 || itemList.length === 0) {
    return { itemList: itemList as T[], removedCount: 0, changed: false };
  }
  const updateById = new Map(updates.map((update) => [update.itemId, update]));
  let changed = false;
  let removedCount = 0;
  const nextList: T[] = [];
  itemList.forEach((item) => {
    const update = updateById.get(item.id);
    if (update === undefined) {
      nextList.push(item);
      return;
    }
    if (update.removed === true) {
      changed = true;
      removedCount += 1;
      return;
    }
    const nextItem = applyItemUpdate(item, update);
    if (nextItem !== item) {
      changed = true;
    }
    nextList.push(nextItem);
  });
  return {
    itemList: changed ? nextList : (itemList as T[]),
    removedCount,
    changed,
  };
}
