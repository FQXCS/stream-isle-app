package expo.modules.remotehost

/**
 * 遥控协议常量（Kotlin 侧）。
 * 协议数值与 mobile/src/constant/remote.ts 同源，改动同改（plan §4.1 跨语言常量重复为强制口径）；
 * 消息类型 / JSON 字段名 / 事件名按遥控设计 §5.2 / plan §4.3 契约收敛于此，禁散落字面量。
 */
object RemoteConstants {
  // region 协议数值（与 mobile/src/constant/remote.ts 逐值对应）

  /** 遥控 TCP 服务固定端口（避开 Emby 8096 / Jellyfin 8097；设计 D8） */
  const val REMOTE_PORT = 19655

  /** 协议版本号（hello.v 不匹配 → VERSION 错误断开） */
  const val REMOTE_PROTOCOL_VERSION = 1

  /** 帧类型：JSON 消息帧（UTF-8） */
  const val FRAME_TYPE_JSON = 0x01

  /** 帧类型：JPEG 截屏帧（Task 3 产出） */
  const val FRAME_TYPE_JPEG = 0x02

  /** 帧类型：H.264 预留升级位（R1 明确不做，设计 §5.1） */
  const val FRAME_TYPE_H264_RESERVED = 0x03

  /** 最大并发认证客户端数（第 5 个连接收 FULL 断开；设计 D9） */
  const val MAX_CLIENTS = 4

  /** 心跳发送间隔（毫秒）：TV 定时向认证客户端发 ping（设计 §4.3） */
  const val HEARTBEAT_INTERVAL_MS = 5000L

  /** 心跳超时（毫秒）：未收到对端任何数据判死连接断开（读超时同值） */
  const val HEARTBEAT_TIMEOUT_MS = 15000L

  /** 单帧长度上限（字节，1MB）：超限断开该客户端，防 OOM */
  const val MAX_FRAME_BYTES = 1024 * 1024

  /** 截屏目标宽度（像素，Task 3 PixelCopy 直接缩放拷贝） */
  const val CAPTURE_WIDTH = 1280

  /** 截屏目标高度（像素） */
  const val CAPTURE_HEIGHT = 720

  /** JPEG 压缩质量（0-100） */
  const val JPEG_QUALITY = 65

  /** 导航爆发帧率上限（fps）：poke() 触发立即截帧 + 短爆发（设计 D14；welcome.fps 传此值） */
  const val CAPTURE_BURST_FPS = 10

  /** 静态心跳帧率（fps）：无变化时的兜底截帧频率 */
  const val CAPTURE_HEARTBEAT_FPS = 2

  /** 播放态帧率上限（fps，设计 D11） */
  const val CAPTURE_PLAYBACK_FPS = 2

  /** 爆发窗口时长（毫秒）：窗口内无新 poke 则衰减回心跳帧率 */
  const val BURST_WINDOW_MS = 500L

  // endregion

  // region 帧编码辅助

  /** 帧头长度（字节）：1B 类型 + 4B 大端长度 */
  const val FRAME_HEADER_BYTES = 5

  /** 帧长度字段字节数（4B 大端） */
  const val FRAME_LENGTH_BYTES = 4

  /** 长度字段逐字节移位（bit）：第 1 字节 */
  const val LENGTH_SHIFT_24 = 24

  /** 长度字段逐字节移位（bit）：第 2 字节 */
  const val LENGTH_SHIFT_16 = 16

  /** 长度字段逐字节移位（bit）：第 3 字节 */
  const val LENGTH_SHIFT_8 = 8

  /** 字节无符号掩码 */
  const val BYTE_MASK = 0xFF

  // endregion

  // region 消息类型（遥控设计 §5.2 目录）

  /** 手机→TV：鉴权握手 */
  const val MSG_HELLO = "hello"

  /** TV→手机：鉴权成功应答 */
  const val MSG_WELCOME = "welcome"

  /** 手机→TV：触摸（原生截留，Task 4 注入） */
  const val MSG_TOUCH = "touch"

  /** 手机→TV：按键（原生截留，Task 4 注入） */
  const val MSG_KEY = "key"

  /** 手机→TV：镜像视图活跃态（原生截留，截屏门控 D13） */
  const val MSG_ACTIVE = "active"

  /** 手机→TV：输入全量值（转 JS onCommand） */
  const val MSG_TEXT = "text"

  /** 手机→TV：字段提交（转 JS onCommand） */
  const val MSG_SUBMIT = "submit"

  /** 手机→TV：播控指令（转 JS onCommand） */
  const val MSG_PLAY = "play"

  /** TV→手机：状态快照（Task 5 编排器广播） */
  const val MSG_STATE = "state"

  /** 双向：心跳请求 */
  const val MSG_PING = "ping"

  /** 双向：心跳应答 */
  const val MSG_PONG = "pong"

  /** TV→手机：错误（AUTH/FULL/VERSION）后断开 */
  const val MSG_ERROR = "error"

  /** 双向：告别后断开 */
  const val MSG_BYE = "bye"

  // endregion

  // region 消息载荷取值

  /** touch.kind：点按（归一化坐标） */
  const val TOUCH_KIND_TAP = "tap"

  /** touch.kind：滑动（映射 D-pad 方向键注入） */
  const val TOUCH_KIND_SWIPE = "swipe"

  /** touch.swipe.dir：上（→ KEYCODE_DPAD_UP） */
  const val SWIPE_DIR_UP = "up"

  /** touch.swipe.dir：下（→ KEYCODE_DPAD_DOWN） */
  const val SWIPE_DIR_DOWN = "down"

  /** touch.swipe.dir：左（→ KEYCODE_DPAD_LEFT） */
  const val SWIPE_DIR_LEFT = "left"

  /** touch.swipe.dir：右（→ KEYCODE_DPAD_RIGHT） */
  const val SWIPE_DIR_RIGHT = "right"

  /** key.code：返回键 */
  const val KEY_CODE_BACK = "back"

  /** error.code：token 校验失败 */
  const val ERROR_AUTH = "AUTH"

  /** error.code：客户端已满 */
  const val ERROR_FULL = "FULL"

  /** error.code：协议版本不匹配 */
  const val ERROR_VERSION = "VERSION"

  /** welcome.state.screen 占位值（R1 口径，Task 5 编排器接管真实屏态） */
  const val SCREEN_UNKNOWN = "unknown"

  /** hello.deviceName 缺省兜底名 */
  const val DEFAULT_DEVICE_NAME = "未知设备"

  // endregion

  // region JSON 字段名（与 Task 1 RemoteMessage 联合字段同名）

  /** 消息判别字段 */
  const val FIELD_TYPE = "type"

  /** hello：协议版本 */
  const val FIELD_V = "v"

  /** hello：配对凭证 */
  const val FIELD_TOKEN = "token"

  /** hello：手机设备名 */
  const val FIELD_DEVICE_NAME = "deviceName"

  /** welcome：TV 窗口宽（px） */
  const val FIELD_TV_W = "tvW"

  /** welcome：TV 窗口高（px） */
  const val FIELD_TV_H = "tvH"

  /** welcome：截屏帧率上限 */
  const val FIELD_FPS = "fps"

  /** welcome：TV 设备名（Build.MODEL） */
  const val FIELD_NAME = "name"

  /** welcome/state：状态快照 */
  const val FIELD_STATE = "state"

  /** state：当前屏 */
  const val FIELD_SCREEN = "screen"

  /** state：输入接力态 */
  const val FIELD_INPUT = "input"

  /** active/input：活跃布尔 */
  const val FIELD_ACTIVE = "active"

  /** input/text/submit：字段枚举 */
  const val FIELD_FIELD = "field"

  /** input：密码字段标记 */
  const val FIELD_SECURE = "secure"

  /** state：播放快照（可 null） */
  const val FIELD_PLAYBACK = "playback"

  /** touch：手势类别 */
  const val FIELD_KIND = "kind"

  /** touch.tap：归一化横坐标 */
  const val FIELD_X = "x"

  /** touch.tap：归一化纵坐标 */
  const val FIELD_Y = "y"

  /** touch.swipe：方向 */
  const val FIELD_DIR = "dir"

  /** key：按键码名 */
  const val FIELD_CODE = "code"

  /** ping/pong：时间戳 */
  const val FIELD_T = "t"

  /** error：错误码 */
  const val FIELD_MESSAGE = "message"

  /** bye：断开原因 */
  const val FIELD_REASON = "reason"

  /** 事件：客户端 id */
  const val FIELD_ID = "id"

  /** 事件：指令来源客户端 id */
  const val FIELD_CLIENT_ID = "clientId"

  /** 事件：原始消息 JSON 串 */
  const val FIELD_JSON = "json"

  // endregion

  // region 原生事件名（plan §4.3 契约）

  /** 客户端认证成功事件（载荷 {id,name}） */
  const val EVENT_CLIENT_CONNECTED = "onClientConnected"

  /** 客户端断开事件（载荷 {id,reason}） */
  const val EVENT_CLIENT_DISCONNECTED = "onClientDisconnected"

  /** JS 类指令事件（载荷 {clientId,json}，仅 text/submit/play） */
  const val EVENT_COMMAND = "onCommand"

  // endregion

  // region 实现辅助

  /** 日志 TAG（全模块统一） */
  const val LOG_TAG = "RemoteHost"

  /** start 主线程取窗口尺寸的等待上限（毫秒） */
  const val UI_WAIT_TIMEOUT_MS = 2000L

  /** stop 等待 accept 线程退出的上限（毫秒） */
  const val THREAD_JOIN_TIMEOUT_MS = 1000L

  /** 客户端线程名截取 id 前缀长度 */
  const val THREAD_NAME_ID_CHARS = 8

  /** 每秒毫秒数（帧率 fps → 帧间隔 ms 换算） */
  const val MS_PER_SECOND = 1000L

  /** 爆发帧间隔（毫秒）：1000 / CAPTURE_BURST_FPS（D14 爆发窗口内节拍） */
  const val CAPTURE_BURST_INTERVAL_MS = MS_PER_SECOND / CAPTURE_BURST_FPS

  /** 心跳帧间隔（毫秒）：1000 / CAPTURE_HEARTBEAT_FPS（D14 衰减兜底节拍） */
  const val CAPTURE_HEARTBEAT_INTERVAL_MS = MS_PER_SECOND / CAPTURE_HEARTBEAT_FPS

  /** 播放态帧间隔（毫秒）：1000 / CAPTURE_PLAYBACK_FPS（D11 播放态上限节拍） */
  const val CAPTURE_PLAYBACK_INTERVAL_MS = MS_PER_SECOND / CAPTURE_PLAYBACK_FPS

  /** 截屏 HandlerThread 线程名 */
  const val CAPTURE_THREAD_NAME = "RemoteHost-Capture"

  /** stop 释放在途 PixelCopy 的重探间隔（毫秒）：等回调落地再回收 bitmap，防回收竞态 */
  const val CAPTURE_SHUTDOWN_POLL_MS = 20L

  // endregion
}