/**
 * expo-remote-view TS 出口（遥控设计 §6.2 / plan §4.4 契约）：手机端镜像遥控原生桥。
 * 仅 mobile/src 可 import（TV autolinking exclude 本模块）；
 * Kotlin 侧协议常量同值复制于 RemoteViewConstants.kt（同源，改动同改）；
 * FrameCodec.kt 为 expo-remote-host 同构副本（文件头标注同步义务，照双 patch 先例）。
 * Task 7 正式页消费本出口；Task 6 临时 __DEV__ 调试页同消费（正式页落地时删除）。
 */
// react 不做 paths 映射（Metro tsconfigPaths 对 @types/react 空 main 抛 InvalidPackageError，
// TV-m1 先例）；MirrorView 经 requireNativeViewManager 泛型推断得 React.ComponentType 契约形态
import type { ViewStyle } from 'react-native';
import { requireNativeModule, requireNativeViewManager } from 'expo-modules-core';

/** welcome 四字段载荷（connect resolve 口径） */
export interface RemoteWelcome {
  tvW: number;
  tvH: number;
  fps: number;
  name: string;
}

/** TV 状态快照（onConnected.state；与 mobile/src/constant/remote.ts RemoteState 同形） */
export interface RemoteViewState {
  screen: string;
  input: { active: boolean; field: string | null; secure: boolean };
  playback: {
    itemId: string;
    name: string;
    status: string;
    positionMs: number;
    durationMs: number;
    controlsVisible: boolean;
  } | null;
}

/** onConnected 载荷（welcome 全量含 state） */
export interface RemoteConnectedEvent extends RemoteWelcome {
  state: RemoteViewState;
}

/** onDisconnected 载荷 */
export interface RemoteDisconnectedEvent {
  reason: string;
}

/** onState 载荷（TV 状态快照推送，R2 键盘接力/播控面板消费；与 RemoteViewState 同形） */
export interface RemoteStateEvent {
  state: RemoteViewState;
}

/** 当前连接目标（getConnection 载荷） */
export interface RemoteConnection {
  host: string;
  port: number;
  name: string;
}

/** 原生事件名（plan §4.4 契约；与 RemoteViewConstants.kt 同源） */
export const REMOTE_EVENT_CONNECTED = 'onConnected';
export const REMOTE_EVENT_DISCONNECTED = 'onDisconnected';
/** TV 状态快照推送（R2；与 RemoteViewConstants.EVENT_STATE 同源） */
export const REMOTE_EVENT_STATE = 'onState';

/** 原生模块方法形态（与 RemoteViewModule.kt 定义一致） */
interface RemoteViewModuleType {
  connect(host: string, port: number, token: string, deviceName: string): Promise<RemoteWelcome>;
  disconnect(): Promise<void>;
  sendCommand(json: string): Promise<void>;
  isConnected(): boolean;
  getConnection(): RemoteConnection | null;
  addListener<T>(eventName: string, listener: (payload: T) => void): { remove(): void };
}

const nativeModule = requireNativeModule<RemoteViewModuleType>('ExpoRemoteView');

/** 最近一次状态快照（连接期持续更新、断开清空；页面挂载时取初值，避免错过连接瞬间的推送） */
let lastState: RemoteViewState | null = null;
nativeModule.addListener<RemoteConnectedEvent>(REMOTE_EVENT_CONNECTED, (event) => {
  lastState = event.state;
});
nativeModule.addListener<RemoteStateEvent>(REMOTE_EVENT_STATE, (event) => {
  lastState = event.state;
});
nativeModule.addListener<RemoteDisconnectedEvent>(REMOTE_EVENT_DISCONNECTED, () => {
  lastState = null;
});

/** 最近一次 TV 状态快照（未连接/已断开为 null；同步） */
export function getLastState(): RemoteViewState | null {
  return lastState;
}

/**
 * 连接 TV 被控端（hello 鉴权 → welcome resolve）。
 * 幂等：已连接同目标直接返回现状；不同目标先断再起；连接进行中 reject。
 * 失败（AUTH/FULL/VERSION/网络）reject 同时发 onDisconnected。
 */
export function connect(host: string, port: number, token: string, deviceName: string): Promise<RemoteWelcome> {
  return nativeModule.connect(host, port, token, deviceName);
}

/** 主动断开（发 bye + close + onDisconnected）；即发即忘 */
export function disconnect(): void {
  void nativeModule.disconnect();
}

/** 指令上行（key/text/submit/play 完整 JSON 串）；即发即忘，未连接静默忽略 */
export function sendCommand(json: string): void {
  void nativeModule.sendCommand(json);
}

/** 是否已认证连接（同步） */
export function isConnected(): boolean {
  return nativeModule.isConnected();
}

/** 当前连接目标（未连接 null；同步） */
export function getConnection(): RemoteConnection | null {
  return nativeModule.getConnection();
}

/**
 * 镜像视图（原生解码渲染 + 手势分类直发 + 活跃态上报，帧不过 JS 桥）。
 * 16:9 letterbox 居中；触摸按内容区归一化；连接保持不受视图挂载影响。
 */
export const MirrorView = requireNativeViewManager<{ style?: ViewStyle }>('ExpoRemoteView');

export default nativeModule;
