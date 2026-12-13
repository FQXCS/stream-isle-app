/**
 * TV 遥控编排器（遥控设计 §7.2，R1 启动接管/屏幕态广播/poke；R2 增量见开发文档 §4.7）：
 * - 屏幕态组装：screen（navigationRef 当前路由）+ input（remoteInput 桥）+ playback（playerStore 快照）；
 * - 广播节流：结构变化（屏/输入/播放状态/控制层/时长）即时广播 + poke；仅播放位置变化 1Hz（R2 面板同步）；
 * - 播放态通知：session 存在 → setPlaybackActive(true)（截屏降 2fps，D11）；
 * - 指令分发：onCommand 的 text/submit/play → remoteInput / 提交总线 / remoteCommandBus；
 * - 路由变化：清除跨路由残留输入态（不依赖 onBlur 必达）+ 广播。
 * 仅 TV 层引用（host 模块 import 限 tv/src）；TvPressable onFocus 经 remoteHostPoke 接入 D14 爆发。
 */
import { REMOTE_PORT, type RemoteMessage, type RemoteState } from '@/constant/remote';
import { useAccountStore } from '@/store/accountStore';
import { usePlayerStore } from '@/store/playerStore';

import RemoteHost, {
  broadcast,
  poke,
  setPlaybackActive,
  start,
  stop,
  type RemoteClientInfo,
  type RemoteCommand,
} from '../../../modules/expo-remote-host';
import {
  REMOTE_EVENT_CLIENT_CONNECTED,
  REMOTE_EVENT_COMMAND,
  REMOTE_STATE_PLAYBACK_SYNC_MS,
} from '@tv/constant/remote';
import { navigationRef } from '@tv/navigation/navigationRef';
import { dispatchPlay } from '@tv/util/remoteCommandBus';
import {
  applyRemoteText,
  blurField,
  emitSubmit,
  getActiveInput,
  remoteInputStore,
} from '@tv/util/remoteInput';
import { getOrCreateToken } from '@tv/util/remoteToken';

/** 编排器订阅是否已建立（模块单例守卫；dev reload 后 JS 模块重建自然复位） */
let orchestratorReady = false;
/** 结构性状态键（不含播放位置）：变化即即时广播 + poke */
let lastStaticKey = '';
/** 上次广播时刻（仅位置变化的 1Hz 节流基准） */
let lastBroadcastAt = 0;
/** 播放态通知去重（setPlaybackActive 仅变化时调） */
let lastPlaybackActive = false;
/** 上次输入态签名（field|secure；避免仅 value 变化的重复广播） */
let lastInputSignature = '';

/**
 * 当前屏幕名：容器就绪取路由名；未就绪时按 gate 结构判定——无活跃账号为 Onboarding
 * （TV-m1：onboarding 由 App gate 直渲、不在 NavigationContainer 栈内，键盘接力四字段恰在此屏）。
 * 返回 null = 启动引导期（尚无有效屏幕，跳过广播）。
 */
function currentScreenName(): string | null {
  if (navigationRef.isReady()) {
    return navigationRef.getCurrentRoute()?.name ?? null;
  }
  return useAccountStore.getState().active === null ? 'Onboarding' : null;
}

/** 组装当前状态快照（R2：input/playback 真实值）；无有效屏幕返回 null */
function buildState(): RemoteState | null {
  const screen = currentScreenName();
  if (screen === null) {
    return null;
  }
  const input = getActiveInput();
  const store = usePlayerStore.getState();
  const playback =
    store.session === null
      ? null
      : {
          itemId: store.session.itemId,
          name: store.session.name ?? '',
          status: store.status,
          positionMs: store.positionMs,
          durationMs: store.durationMs,
          controlsVisible: store.controlsVisible,
        };
  return {
    screen,
    input: { active: input.field !== null, field: input.field, secure: input.secure },
    playback,
  };
}

/** 结构性键：抹掉播放位置（位置变化走节流，其余变化即时） */
function staticKeyOf(state: RemoteState): string {
  return JSON.stringify(
    state.playback === null
      ? state
      : { ...state, playback: { ...state.playback, positionMs: 0 } }
  );
}

/**
 * 广播状态（节流口径）：结构变化即时 + poke；仅位置变化 1Hz 静默刷新。
 * @param force 强制广播（连接补发/导航变化/输入态变化用）
 */
function broadcastState(force = false): void {
  const state = buildState();
  if (state === null) {
    return;
  }
  const key = staticKeyOf(state);
  const now = Date.now();
  const structural = key !== lastStaticKey;
  if (!force && !structural && now - lastBroadcastAt < REMOTE_STATE_PLAYBACK_SYNC_MS) {
    return;
  }
  lastStaticKey = key;
  lastBroadcastAt = now;
  const message: RemoteMessage = { type: 'state', state };
  broadcast(JSON.stringify(message));
  if (structural || force) {
    poke();
  }
}

/** 路由变化清除跨路由残留输入态（活动 field 的 focus 路由 ≠ 当前路由 → 清） */
function clearCrossRouteInput(): void {
  const input = getActiveInput();
  if (input.field === null || !navigationRef.isReady()) {
    return;
  }
  const route = navigationRef.getCurrentRoute()?.name ?? '';
  if (input.route !== route) {
    blurField(input.field);
  }
}

/** 手机指令分发（text/submit/play；解析失败静默丢弃不崩编排器） */
function dispatchCommand(command: RemoteCommand): void {
  let message: RemoteMessage;
  try {
    message = JSON.parse(command.json) as RemoteMessage;
  } catch {
    return;
  }
  switch (message.type) {
    case 'text':
      applyRemoteText(message.field, message.value);
      break;
    case 'submit':
      emitSubmit(message.field);
      break;
    case 'play':
      dispatchPlay(message);
      break;
    default:
      break;
  }
}

/** 建立编排器订阅（幂等）：导航/输入/播放/客户端连接/指令分发 */
function ensureOrchestrator(): void {
  if (orchestratorReady) {
    return;
  }
  orchestratorReady = true;
  // 导航态订阅：清跨路由输入 + 广播（容器重挂载时 ref 自动重挂监听，gate 切换不丢）
  navigationRef.addListener('state', () => {
    clearCrossRouteInput();
    broadcastState(true);
  });
  // 输入态订阅：field/secure 变化才广播 + poke（手机键盘 sheet 显隐依据）
  remoteInputStore.subscribe((state) => {
    const signature = `${state.field ?? ''}|${state.secure}`;
    if (signature === lastInputSignature) {
      return;
    }
    lastInputSignature = signature;
    broadcastState(true);
  });
  // 播放态订阅：setPlaybackActive 去重 + 状态广播（结构变化即时 / 位置 1Hz）
  usePlayerStore.subscribe((state) => {
    const active = state.session !== null;
    if (active !== lastPlaybackActive) {
      lastPlaybackActive = active;
      setPlaybackActive(active);
    }
    broadcastState();
  });
  // 新客户端连接：补发当前状态（welcome 为原生占位 unknown，编排器接管真实屏态）
  RemoteHost.addListener<RemoteClientInfo>(REMOTE_EVENT_CLIENT_CONNECTED, () => {
    broadcastState(true);
  });
  // JS 类指令（text/submit/play）
  RemoteHost.addListener<RemoteCommand>(REMOTE_EVENT_COMMAND, (command) => {
    dispatchCommand(command);
  });
  // 初始同步：播放态 + 状态快照
  lastPlaybackActive = usePlayerStore.getState().session !== null;
  setPlaybackActive(lastPlaybackActive);
  broadcastState(true);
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
