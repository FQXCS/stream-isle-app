/**
 * 镜像遥控配对 QR URI 构建与解析（遥控 plan §4.2 契约）。
 * QR 内容即配对凭证（设计 D8）；parse 严格校验防误扫——TV 登录页 Quick Connect
 * 码 QR 内容为 6 位数字，必须返回 null 让扫码器忽略继续。
 * 纯函数：不依赖 infra、不抛错；非法输入返回 null。
 */
import { REMOTE_PROTOCOL_VERSION, REMOTE_URI_HOST, REMOTE_URI_SCHEME } from '@/constant/remote';

/**
 * 构建配对 QR URI（TV 配对页渲染 QR；手机扫码 / 调试直连消费）。
 *
 * @param p host=TV 局域网 IP；port=遥控服务端口；token=32 位 hex 配对凭证
 * @returns streamisle://remote?v=1&host=<host>&port=<port>&token=<token>
 */
export function buildRemoteUri(p: { host: string; port: number; token: string }): string {
  return `${REMOTE_URI_SCHEME}://${REMOTE_URI_HOST}?v=${REMOTE_PROTOCOL_VERSION}&host=${p.host}&port=${p.port}&token=${p.token}`;
}

/**
 * 解析扫码内容并严格校验配对参数。
 *
 * 校验规则（任一不满足 → null）：scheme=streamisle 且 authority=remote、
 * v=当前协议版本、host 非空、port 为 1..65535 整数、token 为 32 位 hex。
 * 额外未知参数忽略（前向兼容）。
 *
 * @param data 扫码原始内容
 * @returns 配对参数；非配对 QR（QC 码 / 普通链接等）或参数非法返回 null
 */
export function parseRemoteUri(data: string): { host: string; port: number; token: string } | null {
  let url: URL;
  try {
    url = new URL(data);
  } catch {
    // 非 URL 内容（如 Quick Connect 6 位数字码）直接拒绝
    return null;
  }
  // scheme 与 authority 精确匹配（authority 带端口视为不匹配）
  if (url.protocol !== `${REMOTE_URI_SCHEME}:` || url.host !== REMOTE_URI_HOST) {
    return null;
  }
  // 协议版本精确匹配当前版本
  if (url.searchParams.get('v') !== String(REMOTE_PROTOCOL_VERSION)) {
    return null;
  }
  const host = url.searchParams.get('host');
  if (host === null || host === '') {
    return null;
  }
  // port 须为纯十进制整数字符串（拒绝符号 / 小数点 / 科学计数法 / 空白）
  const portRaw = url.searchParams.get('port');
  if (portRaw === null || !/^\d+$/.test(portRaw)) {
    return null;
  }
  const port = Number(portRaw);
  // TCP 端口法定范围 1..65535（超长数字串 Number 得 Infinity，在此一并拦截）
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }
  // token 须为 32 位 hex（128-bit 配对凭证；hex 含大小写 A-F）
  const token = url.searchParams.get('token');
  if (token === null || !/^[0-9a-f]{32}$/i.test(token)) {
    return null;
  }
  return { host, port, token };
}
