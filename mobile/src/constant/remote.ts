/**
 * 手机镜像遥控协议常量与消息类型（遥控设计 §5/§6；plan §0 精确值 / §4.2 契约）。
 * 共享层：mobile 与 TV 经 Metro 同文件编译，纯 TS 无依赖。
 */

/** 遥控 TCP 服务固定端口（避开 Emby 8096 / Jellyfin 8097；设计 D8，不做自动换端口） */
export const REMOTE_PORT = 19655;

/** 协议版本号（hello.v 与 QR URI v 参数；不匹配 → VERSION 错误断开） */
export const REMOTE_PROTOCOL_VERSION = 1;

/** 配对 QR URI scheme */
export const REMOTE_URI_SCHEME = 'streamisle';

/** 配对 QR URI authority（固定值） */
export const REMOTE_URI_HOST = 'remote';

/** 帧类型：JSON 消息帧 */
export const FRAME_TYPE_JSON = 0x01;

/** 帧类型：JPEG 截屏帧 */
export const FRAME_TYPE_JPEG = 0x02;

/** 帧类型：H.264 预留升级位（R1 明确不做，设计 §5.1） */
export const FRAME_TYPE_H264_RESERVED = 0x03;

/** 最大并发客户端数（第 5 个连接收 FULL 断开；设计 D9） */
export const MAX_CLIENTS = 4;

/** 心跳发送间隔（毫秒）：任一端定时发 ping（设计 §5.3） */
export const HEARTBEAT_INTERVAL_MS = 5000;

/** 心跳超时（毫秒）：未收到对端任何数据判死连接断开（原生层处理） */
export const HEARTBEAT_TIMEOUT_MS = 15000;

/** 单帧长度上限（字节，1MB）：超限断开该客户端，防 OOM */
export const MAX_FRAME_BYTES = 1024 * 1024;

/** 截屏目标宽度（像素，PixelCopy 直接缩放拷贝） */
export const CAPTURE_WIDTH = 1280;

/** 截屏目标高度（像素） */
export const CAPTURE_HEIGHT = 720;

/** JPEG 压缩质量（0-100） */
export const JPEG_QUALITY = 65;

/** 导航爆发帧率上限（fps）：poke() 触发立即截帧 + 短爆发（设计 D14） */
export const CAPTURE_BURST_FPS = 10;

/** 静态心跳帧率（fps）：无变化时的兜底截帧频率 */
export const CAPTURE_HEARTBEAT_FPS = 2;

/** 播放态帧率上限（fps，设计 D11：看片仍看 TV 大屏） */
export const CAPTURE_PLAYBACK_FPS = 2;

/** 爆发窗口时长（毫秒）：窗口内无新 poke 则衰减回心跳帧率（覆盖 120ms 焦点动画） */
export const BURST_WINDOW_MS = 500;

/** 可接力输入的字段枚举（R2 键盘接力；遥控设计 §5.2） */
export const INPUT_FIELDS = ['search', 'loginUsername', 'loginPassword', 'serverAddress'] as const;

/** 输入字段类型（INPUT_FIELDS 成员联合） */
export type InputField = (typeof INPUT_FIELDS)[number];

/** 遥控消息判别联合（载荷严格按遥控设计 §5.2） */
export type RemoteMessage =
  | { type: 'hello'; v: number; token: string; deviceName: string; clientW: number; clientH: number }
  | { type: 'welcome'; tvW: number; tvH: number; fps: number; name: string; state: RemoteState }
  | { type: 'touch'; kind: 'tap'; x: number; y: number }
  | { type: 'touch'; kind: 'swipe'; dir: 'up' | 'down' | 'left' | 'right' }
  | { type: 'key'; code: 'back' }
  | { type: 'active'; active: boolean }
  | { type: 'text'; field: InputField; value: string }
  | { type: 'submit'; field: InputField }
  | { type: 'play'; action: 'toggle' | 'seek' | 'seekBy' | 'controls' | 'back'; positionMs?: number; deltaMs?: number; visible?: boolean }
  | { type: 'state'; state: RemoteState }
  | { type: 'ping'; t: number } | { type: 'pong'; t: number }
  | { type: 'error'; code: 'AUTH' | 'FULL' | 'VERSION'; message: string }
  | { type: 'bye'; reason: string };

/** TV 状态快照（welcome / state 消息载荷；遥控设计 §5.2） */
export type RemoteState = {
  screen: string;
  input: { active: boolean; field: InputField | null; secure: boolean };
  playback: { itemId: string; name: string; status: string; positionMs: number; durationMs: number; controlsVisible: boolean } | null;
};
