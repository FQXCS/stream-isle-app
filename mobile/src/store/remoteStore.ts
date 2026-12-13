/**
 * 手机端记住的 TV 设备（R3，开发文档 §4.8）：MMKV persist 仅存设备身份（**不放 token**——
 * token 在 expo-secure-store，见 util/remoteDeviceToken.ts，沿用 accountStore 同口径）。
 * tvId = host:port（重扫同机去重）；最近连接时间降序；上限防列表无限增长。
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

import { REMOTE_DEVICE_STORE_KEY } from '@/constant/storage';
import { createMmkvJSONStorage } from '@/infra/storage';

/** 记住设备列表上限（超出淘汰最旧） */
export const REMOTE_DEVICE_LIMIT = 8;

/** 记住的 TV 设备（token 不入本结构，SecureStore 按 tvId 另存） */
export interface RemoteDevice {
  /** 设备标识：host:port（重扫同机去重键） */
  tvId: string;
  /** TV 显示名（welcome.name） */
  name: string;
  host: string;
  port: number;
  /** 最近成功连接时间（毫秒时间戳） */
  lastConnected: number;
}

interface RemoteStoreState {
  tvList: RemoteDevice[];
  actions: {
    /** 新增/更新（同 tvId 去重置顶；超上限淘汰最旧） */
    upsert(device: RemoteDevice): void;
    /** 删除设备记录（token 由调用方同步从 SecureStore 删除） */
    remove(tvId: string): void;
    /** 刷新最近连接时间（免扫码直连成功） */
    touch(tvId: string): void;
  };
}

/** 设备标识拼装（列表去重键；host 为 IP 或域名） */
export function tvIdOf(host: string, port: number): string {
  return `${host}:${port}`;
}

export const useRemoteStore = create<RemoteStoreState>()(
  persist(
    (set) => ({
      tvList: [],
      actions: {
        upsert: (device) => {
          set((state) => {
            const rest = state.tvList.filter((item) => item.tvId !== device.tvId);
            return { tvList: [device, ...rest].slice(0, REMOTE_DEVICE_LIMIT) };
          });
        },
        remove: (tvId) => {
          set((state) => ({ tvList: state.tvList.filter((item) => item.tvId !== tvId) }));
        },
        touch: (tvId) => {
          set((state) => ({
            tvList: state.tvList.map((item) =>
              item.tvId === tvId ? { ...item, lastConnected: Date.now() } : item
            ),
          }));
        },
      },
    }),
    {
      name: REMOTE_DEVICE_STORE_KEY,
      storage: createMmkvJSONStorage(),
      // actions 是函数集合，JSON 序列化为 {}，回灌会清空全部 action —— 只持久化设备列表
      partialize: (state) => ({ tvList: state.tvList }),
      // 回灌保留当前 actions（旧快照 "actions":{} 不清空）
      merge: (persistedState, currentState) => ({
        ...currentState,
        ...(persistedState as Partial<RemoteStoreState>),
      }),
    }
  )
);
