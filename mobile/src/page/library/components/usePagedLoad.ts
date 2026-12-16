/**
 * 通用分页加载 hook（音乐区/文件夹区共用；原 MusicLibraryScreen 内部实现抽出复用）：
 * 挂载/查询变化加载第 0 页、滚动到底追加、refresh 可等待供下拉刷新、retry 供错误态重试；
 * 返回页面不聚焦重拉，条目变更由共享条目补丁通道原地合并（保留分页与滚动位置）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';

import { AppError, type AppErrorCode } from '@/infra/error';
import { subscribeItemUpdate } from '@/store/itemUpdateStore';
import { applyItemUpdateToList } from '@/util/itemUpdate';

/** 分页加载状态（页面局部，不进 browseStore——M5 文档 §4.7「browseStore 无需变更」） */
export interface PagedState<T> {
  itemList: T[];
  total: number;
  /** 已加载页码（0 起；-1 = 尚未加载） */
  page: number;
  loading: boolean;
  errorCode: AppErrorCode | null;
}

function initialPaged<T>(): PagedState<T> {
  return { itemList: [], total: 0, page: -1, loading: true, errorCode: null };
}

/** 通用分页加载 hook（切换区即重置；滚动到底自动追加；refresh 可等待供下拉刷新） */
export function usePagedLoad<T extends { id: string }>(
  loadPage: (page: number) => Promise<{ items: T[]; total: number }>
): PagedState<T> & {
  loadMore: () => void;
  refresh: () => Promise<void>;
  retry: () => void;
  /** 就地更新条目（长按菜单标记已看/收藏的乐观更新与失败回滚） */
  patchItem: (itemId: string, updater: (item: T) => T) => void;
  /** 删除成功后摘除条目 */
  removeItem: (itemId: string) => void;
} {
  const [state, setState] = useState<PagedState<T>>(initialPaged);

  const fetchPage = useCallback(
    async (page: number) => {
      try {
        const result = await loadPage(page);
        setState((prev) => ({
          itemList: page === 0 ? result.items : [...prev.itemList, ...result.items],
          total: result.total,
          page,
          loading: false,
          errorCode: null,
        }));
      } catch (err) {
        const code = err instanceof AppError ? err.code : 'UNKNOWN';
        setState((prev) => ({ ...prev, loading: false, errorCode: code }));
      }
    },
    [loadPage]
  );

  // 聚焦加载守卫：仅在挂载首次聚焦或 loadPage 查询变化时拉第 0 页；
  // 从详情/播放器返回（同一 fetchPage）不重拉，保留已加载分页与滚动位置
  const loadedFetchPageRef = useRef<typeof fetchPage | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (loadedFetchPageRef.current === fetchPage) {
        return;
      }
      loadedFetchPageRef.current = fetchPage;
      void fetchPage(0);
    }, [fetchPage])
  );

  const loadMore = useCallback(() => {
    setState((prev) => {
      if (
        prev.loading ||
        prev.errorCode !== null ||
        prev.page < 0 ||
        prev.itemList.length >= prev.total
      ) {
        return prev;
      }
      void fetchPage(prev.page + 1);
      return { ...prev, loading: true };
    });
  }, [fetchPage]);

  const refresh = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true, errorCode: null }));
    await fetchPage(0);
  }, [fetchPage]);

  const retry = useCallback(() => {
    setState((prev) => ({ ...prev, loading: true, errorCode: null }));
    void fetchPage(0);
  }, [fetchPage]);

  const patchItem = useCallback((itemId: string, updater: (item: T) => T) => {
    setState((prev) => ({
      ...prev,
      itemList: prev.itemList.map((item) => (item.id === itemId ? updater(item) : item)),
    }));
  }, []);

  const removeItem = useCallback((itemId: string) => {
    setState((prev) => ({
      ...prev,
      itemList: prev.itemList.filter((item) => item.id !== itemId),
      total: Math.max(0, prev.total - 1),
    }));
  }, []);

  // 订阅详情/播放器等发布方发来的条目补丁：原地合并 UserData / 摘除已删除条目
  useEffect(() => {
    return subscribeItemUpdate((updates) => {
      setState((prev) => {
        const result = applyItemUpdateToList(prev.itemList, updates);
        if (!result.changed) {
          return prev;
        }
        return {
          ...prev,
          itemList: result.itemList,
          total: Math.max(0, prev.total - result.removedCount),
        };
      });
    });
  }, []);

  return { ...state, loadMore, refresh, retry, patchItem, removeItem };
}
