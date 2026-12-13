/**
 * TV 遥控原生事件名常量（与 modules/expo-remote-host RemoteConstants.kt 事件名同源，改动同改）。
 * 编排器（remoteHost）与配对页（TvRemoteScreen）共同消费，收敛于此禁散落字面量。
 * 协议数值常量在共享层 mobile/src/constant/remote.ts；本文件仅 TV 侧事件名。
 */

/** 客户端认证成功事件（载荷 {id,name}） */
export const REMOTE_EVENT_CLIENT_CONNECTED = 'onClientConnected';

/** 客户端断开事件（载荷 {id,reason}） */
export const REMOTE_EVENT_CLIENT_DISCONNECTED = 'onClientDisconnected';

/** JS 类指令事件（载荷 {clientId,json}：text/submit/play，R2 编排器分发） */
export const REMOTE_EVENT_COMMAND = 'onCommand';

/** 播放位置同步节流（毫秒）：state 广播仅位置变化时限速 1Hz（R2；结构变化即时） */
export const REMOTE_STATE_PLAYBACK_SYNC_MS = 1000;