/**
 * TV 遥控播放指令总线（R2，开发文档 §4.7 / 遥控设计 §7.4）：
 * 手机播控面板的 play 指令经编排器 dispatchPlay 派发到 TvPlayerScreen 注册的既有方法
 * （togglePlay / seekTo / seekBy / setControlsVisible / BACK 同逻辑），零播控逻辑复制。
 * 播放页单实例：handlers 单槽；unmount 注销（register 返回的 disposer）。
 */
import type { RemoteMessage } from '@/constant/remote';

/** play 指令（RemoteMessage 判别联合的 play 分支） */
export type PlayCommand = Extract<RemoteMessage, { type: 'play' }>;

/** 播放页注册的处理器集合（全部可选；未注册的动作忽略） */
export interface PlayHandlers {
  /** 播放/暂停切换 */
  toggle?(): void;
  /** 绝对位置 seek（毫秒） */
  seek?(positionMs: number): void;
  /** 相对步进 seek（毫秒，±10s） */
  seekBy?(deltaMs: number): void;
  /** 控制层显隐（visible 缺省=切换） */
  controls?(visible: boolean | undefined): void;
  /** 播放页返回（BACK 层级同逻辑） */
  back?(): void;
}

/** 当前注册的处理器（播放页单实例单槽） */
let handlers: PlayHandlers | null = null;

/** 注册播放处理器（返回注销器；新注册覆盖旧注册） */
export function registerPlayHandlers(next: PlayHandlers): () => void {
  handlers = next;
  return () => {
    if (handlers === next) {
      handlers = null;
    }
  };
}

/** 派发 play 指令（按 action 映射到处理器；缺省处理器忽略） */
export function dispatchPlay(cmd: PlayCommand): void {
  const current = handlers;
  if (current === null) {
    return;
  }
  switch (cmd.action) {
    case 'toggle':
      current.toggle?.();
      break;
    case 'seek':
      if (typeof cmd.positionMs === 'number') {
        current.seek?.(cmd.positionMs);
      }
      break;
    case 'seekBy':
      if (typeof cmd.deltaMs === 'number') {
        current.seekBy?.(cmd.deltaMs);
      }
      break;
    case 'controls':
      current.controls?.(cmd.visible);
      break;
    case 'back':
      current.back?.();
      break;
    default:
      break;
  }
}
