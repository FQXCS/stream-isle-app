package expo.modules.remoteview

/**
 * 遥控协议常量（Kotlin 手机客户端侧）。
 * 协议数值与 mobile/src/constant/remote.ts 同源，改动同改（plan §4.1 跨语言常量重复为强制口径）；
 * 与 expo-remote-host RemoteConstants.kt 为同值独立副本（双端各自闭包，照双 patch 先例），协议改动双仓同改。
 * 消息类型 / JSON 字段名 / 事件名按遥控设计 §5.2 / plan §4.4 契约收敛于此，禁散落字面量。
 */
object RemoteViewConstants {
  // region 协议数值（与 mobile/src/constant/remote.ts 逐值对应）

  /** 协议版本号（hello.v 不匹配 → VERSION 错误断开） */
  const val REMOTE_PROTOCOL_VERSION = 1

  /** 帧类型：JSON 消息帧（UTF-8） */
  const val FRAME_TYPE_JSON = 0x01

  /** 帧类型：JPEG 截屏帧（TV→手机，原生解码渲染不过 JS 桥） */
  const val FRAME_TYPE_JPEG = 0x02

  /** 心跳发送间隔（毫秒）：客户端定时发 ping，与 TV 侧对称（设计 §5.2） */
  const val HEARTBEAT_INTERVAL_MS = 5000L

  /** 心跳超时（毫秒）：未收到对端任何数据判死连接断开（读超时同值） */
  const val HEARTBEAT_TIMEOUT_MS = 15000L

  /** 单帧长度上限（字节，1MB）：超限断开连接，防 OOM */
  const val MAX_FRAME_BYTES = 1024 * 1024

  // endregion

  // region 帧编码辅助（与 host FrameCodec 同构）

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

  // region 消息类型（遥控设计 §5.2 目录，客户端收发子集）

  /** 手机→TV：鉴权握手 */
  const val MSG_HELLO = "hello"

  /** TV→手机：鉴权成功应答 */
  const val MSG_WELCOME = "welcome"

  /** 手机→TV：触摸（手势分类产出，原生直发） */
  const val MSG_TOUCH = "touch"

  /** 手机→TV：镜像视图活跃态（视图挂载/前后台，原生直发，D13） */
  const val MSG_ACTIVE = "active"

  /** TV→手机：状态快照（R1 契约仅 onConnected/onDisconnected 两事件，state 转发留 R2 键盘接力） */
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

  /** touch.kind：滑动（TV 侧映射 D-pad 方向键注入） */
  const val TOUCH_KIND_SWIPE = "swipe"

  /** touch.swipe.dir：上（→ KEYCODE_DPAD_UP） */
  const val SWIPE_DIR_UP = "up"

  /** touch.swipe.dir：下（→ KEYCODE_DPAD_DOWN） */
  const val SWIPE_DIR_DOWN = "down"

  /** touch.swipe.dir：左（→ KEYCODE_DPAD_LEFT） */
  const val SWIPE_DIR_LEFT = "left"

  /** touch.swipe.dir：右（→ KEYCODE_DPAD_RIGHT） */
  const val SWIPE_DIR_RIGHT = "right"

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

  /** hello：手机窗口宽（px） */
  const val FIELD_CLIENT_W = "clientW"

  /** hello：手机窗口高（px） */
  const val FIELD_CLIENT_H = "clientH"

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

  /** active：活跃布尔 */
  const val FIELD_ACTIVE = "active"

  /** touch：手势类别 */
  const val FIELD_KIND = "kind"

  /** touch.tap：归一化横坐标 */
  const val FIELD_X = "x"

  /** touch.tap：归一化纵坐标 */
  const val FIELD_Y = "y"

  /** touch.swipe：方向 */
  const val FIELD_DIR = "dir"

  /** ping/pong：时间戳 */
  const val FIELD_T = "t"

  /** error：错误码 */
  const val FIELD_CODE = "code"

  /** error：错误描述 */
  const val FIELD_MESSAGE = "message"

  /** bye：断开原因 */
  const val FIELD_REASON = "reason"

  /** getConnection：目标地址 */
  const val FIELD_HOST = "host"

  /** getConnection：目标端口 */
  const val FIELD_PORT = "port"

  // endregion

  // region 原生事件名（plan §4.4 契约）

  /** 连接认证成功事件（载荷 welcome 全量 {tvW,tvH,fps,name,state}） */
  const val EVENT_CONNECTED = "onConnected"

  /** 连接断开事件（载荷 {reason}） */
  const val EVENT_DISCONNECTED = "onDisconnected"

  /** TV 状态快照推送事件（载荷 {state}，R2 键盘接力/播控面板消费，plan §4.7） */
  const val EVENT_STATE = "onState"

  // endregion

  // region 视图与手势（plan §4.4 原生要点）

  /** 镜像内容区宽高比分子（16:9 letterbox，设计 §6.2） */
  const val ASPECT_WIDTH = 16

  /** 镜像内容区宽高比分母 */
  const val ASPECT_HEIGHT = 9

  /** tap 判定时长上限（毫秒）：位移 < touchSlop 且时长 < 此值才判 tap */
  const val TAP_MAX_DURATION_MS = 300L

  /** swipe 判定最小位移（dp）：≥ 此值取主方向判 swipe */
  const val SWIPE_MIN_DISTANCE_DP = 24

  /** 无效触摸指针 id 哨兵（MotionEvent 指针 id 恒 ≥0） */
  const val INVALID_POINTER_ID = -1

  /** 归一化坐标下界（钳制口径，Task 4 deferred：客户端恒发有效坐标） */
  const val NORM_MIN = 0f

  /** 归一化坐标上界 */
  const val NORM_MAX = 1f

  // endregion

  // region 实现辅助

  /** 日志 TAG（全模块统一） */
  const val LOG_TAG = "RemoteView"

  /** TCP connect 阻塞上限（毫秒）：超时 reject 连接 Promise */
  const val CONNECT_TIMEOUT_MS = 5000

  /** connect 主线程取窗口尺寸的等待上限（毫秒） */
  const val UI_WAIT_TIMEOUT_MS = 2000L

  /** 连接线程名（connect + hello + 读循环复用单线程） */
  const val CONNECT_THREAD_NAME = "RemoteView-Connect"

  /** 心跳调度线程名 */
  const val HEARTBEAT_THREAD_NAME = "RemoteView-Heartbeat"

  /** 上行写线程名（单线程串行，主线程禁网络 IO） */
  const val WRITE_THREAD_NAME = "RemoteView-Write"

  /** JPEG 解码线程名（独立线程丢旧保新） */
  const val DECODE_THREAD_NAME = "RemoteView-Decode"

  /** 端口合法下界（含） */
  const val PORT_MIN = 1

  /** 端口合法上界（含） */
  const val PORT_MAX = 65535

  // endregion
}
