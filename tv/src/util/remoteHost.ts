/**
 * TV 遥控编排器 R1（遥控设计 §7.2 / plan §4.5）：服务启动接管 + 屏幕态广播 + poke。
 * R2 增量：输入态（remoteInput 桥）/ 播放态（playerStore 订阅）/ JS 类指令分发。
 * 仅 TV 层引用（host 模块 import 限 tv/src）；TvPressable onFocus/onBlur 经 remoteHostPoke 接入 D14 爆发。
 */
import { REMOTE_PORT, type RemoteMessage, type RemoteState } from '@/constant/remote';

import RemoteHost, {
  broadcast,
  poke,
  start,
  stop,
  type RemoteClientInfo,
} from '../../../modules/expo-remote-host';
import { REMOTE_EVENT_CLIENT_CONNECTED } from '@tv/constant/remote';
import { navigationRef } from '@tv/navigation/navigationRef';
import { getOrCreateToken } from '@tv/util/remoteToken';

/** 编排器订阅是否已建立（模块单例守卫；dev reload 后 JS 模块重建自然复位） */
let orchestratorReady = false;

/** 组装当前屏幕态快照（R1：input/playback 占位，R2 填实）；无路由态返回 null */
function currentState(): RemoteState | null {
  const route = navigationRef.getCurrentRoute();
  if (route === undefined) {
    return null;
  }
  return {
    screen: route.name,
    input: { active: false, field: null, secure: false },
    playback: null,
  };
}

/** 广播当前屏幕态（无路由态跳过；服务未启动时原生侧 no-op） */
function broadcastState(): void {
  const state = currentState();
  if (state === null) {
    return;
  }
  const message: RemoteMessage = { type: 'state', state };
  broadcast(JSON.stringify(message));
}

/** 建立编排器订阅（幂等）：导航态 → state 广播 + poke；客户端连接 → 补发当前态 */
function ensureOrchestrator(): void {
  if (orchestratorReady) {
    return;
  }
  orchestratorReady = true;
  // 导航态订阅：推导当前路由名广播 + D14 爆发（容器重挂载时 ref 自动重挂监听，gate 切换不丢）
  navigationRef.addListener('state', () => {
    broadcastState();
    poke();
  });
  // 新客户端连接：补发当前屏幕态（welcome 为原生占位 unknown，编排器接管真实屏态）
  RemoteHost.addListener<RemoteClientInfo>(REMOTE_EVENT_CLIENT_CONNECTED, () => {
    broadcastState();
  });
}

/** 启动遥控服务（App.tsx rehydrate 后调；幂等接管——dev reload 重调即接管运行中服务）；失败抛错供调用方处置 */
export async function initRemoteHost(): Promise<void> {
  ensureOrchestrator();
  const token = await getOrCreateToken();
  await start(REMOTE_PORT, token);
}

/** 吊销重启（Review Focus 5）：stop 断全部在线客户端 → 以新 token 重起 */
export async function restartRemoteHost(token: string): Promise<void> {
  await stop();
  await start(REMOTE_PORT, token);
}

/** D14 焦点爆发触发（TvPressable onFocus/onBlur 合成处一行接入） */
export function remoteHostPoke(): void {
  poke();
}