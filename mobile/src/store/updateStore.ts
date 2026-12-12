/**
 * 应用内更新的下载状态 store（应用内更新设计 §7.5）：内存态，不持久化。
 * AppUpdateService 写入、更新页订阅；下载任务由服务单例持有，离开页面不中断。
 * 进程重启后回到 idle，已下载的安装包由服务在下次开始时复用。
 */
import { create } from 'zustand';

/** 下载阶段：空闲 / 选线路中 / 下载中 / 失败 / 已下载待安装 */
export type UpdateDownloadPhase = 'idle' | 'probing' | 'downloading' | 'failed' | 'ready';

/** 下载失败原因（更新页据此映射文案） */
export type UpdateFailReason = 'no_route' | 'no_space' | 'download';

/** 下载状态数据 */
export interface UpdateDownloadState {
  phase: UpdateDownloadPhase;
  /** 目标版本；更新页据此判断状态是否属于当前展示的 Release */
  version: string | null;
  progressBytes: number;
  totalBytes: number;
  /** 当前线路的完整地址；null = 直连 */
  siteUrl: string | null;
  /** 仅 failed 阶段有值 */
  failReason: UpdateFailReason | null;
}

interface UpdateStoreState extends UpdateDownloadState {
  setDownload(patch: Partial<UpdateDownloadState>): void;
}

export const useUpdateStore = create<UpdateStoreState>()((set) => ({
  phase: 'idle',
  version: null,
  progressBytes: 0,
  totalBytes: 0,
  siteUrl: null,
  failReason: null,

  setDownload: (patch) => set(patch),
}));
