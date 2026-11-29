/**
 * expo-remote-host TS 出口（遥控设计 §6.1 / plan §4.3 契约）：TV 侧遥控被控端原生桥。
 * 仅 tv/src 可 import（共享层只持协议常量 mobile/src/constant/remote.ts，不引用本文件）；
 * Kotlin 侧协议常量同值复制于 RemoteConstants.kt（同源，改动同改）。
 * 截屏循环（Task 3）/ 注入（Task 4）/ 编排器（Task 5）增量消费本出口。
 */
import { requireNativeModule } from 'expo-modules-core';

/** 在线客户端信息（getClients 列表项 / onClientConnected 载荷） */
export interface RemoteClientInfo {
  id: string;
  name: string;
}

/** onClientDisconnected 载荷 */
export interface RemoteClientDisconnected {
  id: string;
  reason: string;
}

/** onCommand 载荷：json 为 text/submit/play 消息原始 JSON 串（含 type 字段，编排器自行判别） */
export interface RemoteCommand {
  clientId: string;
  json: string;
}

/** 原生模块方法形态（与 RemoteHostModule.kt 定义一致） */
interface RemoteHostModuleType {
  start(port: number, token: string): Promise<void>;
  stop(): Promise<void>;
  broadcast(json: string): Promise<void>;
  poke(): Promise<void>;
  setPlaybackActive(active: boolean): Promise<void>;
  kickClient(clientId: string): Promise<void>;
  getClients(): Promise<RemoteClientInfo[]>;
  addListener<T>(eventName: string, listener: (payload: T) => void): { remove(): void };
}

const nativeModule = requireNativeModule<RemoteHostModuleType>('ExpoRemoteHost');

/** 启动 TCP 服务（绑 0.0.0.0）；同端口同 token 重复调用幂等，参数不同先停再起 */
export function start(port: number, token: string): Promise<void> {
  return nativeModule.start(port, token);
}

/** 停止服务并关闭全部客户端连接 */
export function stop(): Promise<void> {
  return nativeModule.stop();
}

/** 向全部认证客户端广播 JSON（0x01 帧 fanout）；即发即忘，原生侧不 reject */
export function broadcast(json: string): void {
  nativeModule.broadcast(json);
}

/** D14 爆发触发：立即截帧 + 爆发窗口（截屏调度 Task 3 接线）；即发即忘 */
export function poke(): void {
  nativeModule.poke();
}

/** 播放态通知：截屏降 2fps 上限（D11，Task 3 接线）；即发即忘 */
export function setPlaybackActive(active: boolean): void {
  nativeModule.setPlaybackActive(active);
}

/** 踢除指定客户端（幂等：不在线无操作） */
export function kickClient(clientId: string): Promise<void> {
  return nativeModule.kickClient(clientId);
}

/** 获取在线认证客户端列表 */
export function getClients(): Promise<RemoteClientInfo[]> {
  return nativeModule.getClients();
}

export default nativeModule;