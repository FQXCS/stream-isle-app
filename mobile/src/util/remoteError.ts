/**
 * 镜像遥控连接失败文案分类（遥控 plan §4.6 R1 最小集，R3 补全）。
 * 原生 connect reject / onDisconnected 的 reason 串来自 RemoteTcpClient：
 * 协议 error 帧 "CODE：message"（AUTH/FULL/VERSION，全角 colon）、网络 IOException
 * message（Connection refused / failed to connect / connect timed out）、鉴权/心跳超时等。
 * 纯函数：reason → i18n key；页面层 tr(key, { reason }) 渲染（errGeneric 携带原文）。
 */
import type { MessageKey } from '@/i18n/messages/zh';

/**
 * 连接失败原因分类（R1 最小集：可区分即可）。
 *
 * @param reason 原生 reject / onDisconnected 原因串
 * @returns 对应 i18n 文案 key（未识别归 errGeneric）
 */
export function classifyRemoteConnectError(reason: string): MessageKey {
  // 协议 error 帧："AUTH：…" / "FULL：…" / "VERSION：…"（前缀匹配，全角 colon 分隔）
  if (reason.startsWith('AUTH')) {
    return 'remote.errAuth';
  }
  if (reason.startsWith('FULL')) {
    return 'remote.errFull';
  }
  if (reason.startsWith('VERSION')) {
    return 'remote.errVersion';
  }
  const lower = reason.toLowerCase();
  // 连接被拒 / 不可达（ECONNREFUSED / failed to connect / Network is unreachable）；
  // 「对端关闭」= 端口接受连接后未发 welcome 即关闭（TV 遥控服务未启动/进程被杀；
  // AVD 场景经 adb forward 时表现为对端关闭而非 ECONNREFUSED，R3 归入不可达）
  if (
    lower.includes('refused') ||
    lower.includes('failed to connect') ||
    lower.includes('unreachable') ||
    lower.includes('econnrefused') ||
    reason.includes('对端关闭')
  ) {
    return 'remote.errUnreachable';
  }
  // 超时（connect timed out / ETIMEDOUT / 鉴权超时 / 心跳超时）
  if (
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('etimedout') ||
    reason.includes('超时')
  ) {
    return 'remote.errTimeout';
  }
  return 'remote.errGeneric';
}