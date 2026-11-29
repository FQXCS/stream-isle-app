package expo.modules.remotehost

import android.os.Build
import android.util.Log
import org.json.JSONException
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.SocketTimeoutException
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 遥控 TCP 服务端（遥控设计 §6.1）：ServerSocket 绑 0.0.0.0，accept 线程 + 每客户端读线程 + fanout。
 * 鉴权（hello token 比对）/ FULL 容量 / 心跳（5s ping、15s 无数据判死）/ 消息路由全原生；
 * touch/key/active 原生截留（touch/key 经 InputInjector 注入，Task 4），
 * text/submit/play 经 eventSink 转 JS（onCommand）。截屏循环 Task 3 增量接入。
 * @param eventSink 原生事件出口（Module.sendEvent 桥接），事件名 to 载荷
 * @param tvW TV 窗口宽（px，start 时主线程取 decorView）
 * @param tvH TV 窗口高（px）
 * @param injector 触摸/按键注入器（Task 4，touch/key 消息执行器）
 */
class RemoteTcpServer(
  private val eventSink: (String, Map<String, Any?>) -> Unit,
  private val tvW: Int,
  private val tvH: Int,
  private val injector: InputInjector
) {
  /** 全部在线会话（含未认证；广播/容量/心跳按 authenticated 过滤） */
  private val sessions = ConcurrentHashMap<String, ClientSession>()

  /** 服务运行标记 */
  private val running = AtomicBoolean(false)

  /** 服务端 socket（未启动为 null） */
  @Volatile
  private var serverSocket: ServerSocket? = null

  /** accept 线程 */
  private var acceptThread: Thread? = null

  /** 心跳调度器（单线程：定时 ping + 超时判死） */
  private var heartbeatExecutor: ScheduledExecutorService? = null

  /** 当前绑定端口（start 幂等判定用） */
  @Volatile
  private var boundPort: Int = 0

  /** 当前生效 token（start 幂等判定用） */
  @Volatile
  private var boundToken: String = ""

  /** 活跃门控变化回调（D13：截屏启停只看活跃客户端）；Module 在 start 前注入，转 PixelCopyCapture */
  @Volatile
  var activeGateListener: ((Boolean) -> Unit)? = null

  /** 是否正以指定端口与 token 运行（Module start 幂等判定） */
  fun isRunningFor(port: Int, token: String): Boolean {
    return running.get() && boundPort == port && boundToken == token
  }

  /**
   * 启动服务：绑 0.0.0.0:port，起 accept 线程与心跳调度。
   * @throws IOException 端口绑定失败（由 Module 转 reject）
   */
  fun start(port: Int, token: String) {
    val server = ServerSocket()
    // 显式 reuseAddress：stop 后快速重启不受 TIME_WAIT 影响
    server.reuseAddress = true
    server.bind(InetSocketAddress(port))
    serverSocket = server
    boundPort = port
    boundToken = token
    running.set(true)
    heartbeatExecutor = Executors.newSingleThreadScheduledExecutor { runnable ->
      Thread(runnable, "RemoteHost-Heartbeat").apply { isDaemon = true }
    }.also {
      it.scheduleAtFixedRate(
        { heartbeatTick() },
        RemoteConstants.HEARTBEAT_INTERVAL_MS,
        RemoteConstants.HEARTBEAT_INTERVAL_MS,
        TimeUnit.MILLISECONDS
      )
    }
    acceptThread = Thread({ acceptLoop(server) }, "RemoteHost-Accept").apply {
      isDaemon = true
      start()
    }
    Log.i(RemoteConstants.LOG_TAG, "遥控服务已启动：端口=$port，窗口=${tvW}x$tvH")
  }

  /** 停止服务：关 serverSocket、向认证客户端发 bye 后断开全部连接、关心跳 */
  fun stop() {
    if (!running.compareAndSet(true, false)) {
      return
    }
    Log.i(RemoteConstants.LOG_TAG, "遥控服务停止中…")
    heartbeatExecutor?.shutdownNow()
    heartbeatExecutor = null
    try {
      serverSocket?.close()
    } catch (e: IOException) {
      Log.w(RemoteConstants.LOG_TAG, "关闭 serverSocket 异常：${e.message}")
    }
    serverSocket = null
    acceptThread?.join(RemoteConstants.THREAD_JOIN_TIMEOUT_MS)
    acceptThread = null
    for (session in sessions.values.toList()) {
      if (session.authenticated) {
        session.sendJson(byeJson("TV 服务停止"))
      }
      disconnect(session, "服务停止")
    }
    Log.i(RemoteConstants.LOG_TAG, "遥控服务已停止")
  }

  /** 向全部认证客户端 fanout 一帧 JSON（0x01）；写失败的客户端断开 */
  fun broadcast(json: String) {
    for (session in sessions.values) {
      if (session.authenticated && !session.sendJson(json)) {
        disconnect(session, "广播写失败")
      }
    }
  }

  /**
   * 向全部认证客户端 fanout 一帧字节载荷（截屏 JPEG 0x02）；写失败的客户端断开。
   * authenticated 经 sessions 锁读取（与 handleHello 置位 + welcome 同锁，heartbeatTick 同源口径）：
   * 只见「welcome 已发出」的认证态，截屏帧不会抢在 welcome 前上线。锁内仅读位不做 IO。
   * @param type 帧类型（FRAME_TYPE_JPEG）
   * @param payload 复用编码缓冲（截屏线程独占，串行写完全部客户端后才 reset）
   */
  fun broadcastFrame(type: Int, payload: ByteArrayOutputStream) {
    for (session in sessions.values) {
      val authenticated = synchronized(sessions) { session.authenticated }
      if (authenticated && !session.sendFrame(type, payload)) {
        disconnect(session, "截屏帧写失败")
      }
    }
  }

  /** 在线认证客户端列表（getClients 载荷 {id,name}） */
  fun clients(): List<Map<String, String>> {
    return sessions.values.filter { it.authenticated }.map {
      mapOf(RemoteConstants.FIELD_ID to it.id, RemoteConstants.FIELD_NAME to it.name)
    }
  }

  /** 踢除指定客户端（幂等：不在线无操作）；认证客户端先收 bye */
  fun kick(clientId: String) {
    val session = sessions[clientId] ?: return
    if (session.authenticated) {
      session.sendJson(byeJson("已被 TV 踢除"))
    }
    disconnect(session, "被踢除")
  }

  /** accept 循环：每连接建会话 + 派生读线程；stop 关 socket 后退出 */
  private fun acceptLoop(server: ServerSocket) {
    while (running.get()) {
      try {
        val socket = server.accept()
        // 读超时 = 心跳超时：未认证连接 15s 不发 hello 同样被清理
        socket.soTimeout = RemoteConstants.HEARTBEAT_TIMEOUT_MS.toInt()
        // 小 JSON 帧立即发出，不等 Nagle 合并
        socket.tcpNoDelay = true
        val session = ClientSession(socket)
        sessions[session.id] = session
        Thread({ readLoop(session) }, "RemoteHost-Client-${session.id.take(RemoteConstants.THREAD_NAME_ID_CHARS)}").apply {
          isDaemon = true
          start()
        }
        Log.i(RemoteConstants.LOG_TAG, "新连接：${session.id}（在线 ${sessions.size}）")
      } catch (e: IOException) {
        if (running.get()) {
          Log.w(RemoteConstants.LOG_TAG, "accept 异常：${e.message}")
        }
        // running=false 时由 stop 关闭 socket 触发，正常退出路径
      }
    }
    Log.i(RemoteConstants.LOG_TAG, "accept 线程退出")
  }

  /** 客户端读线程：循环读帧 → 路由；任何退出路径经 disconnect 收口（幂等） */
  private fun readLoop(session: ClientSession) {
    var reason = "对端关闭"
    try {
      while (running.get() && !session.isClosed()) {
        val frame = FrameCodec.readFrame(session.input)
        if (frame == null) {
          // 帧边界干净 EOF
          break
        }
        session.lastReceivedAt = System.currentTimeMillis()
        if (frame.first != RemoteConstants.FRAME_TYPE_JSON) {
          reason = "非法帧类型：${frame.first}"
          Log.w(RemoteConstants.LOG_TAG, "客户端 ${session.id} $reason")
          break
        }
        val routed = routeMessage(session, String(frame.second, Charsets.UTF_8))
        if (routed != null) {
          reason = routed
          break
        }
      }
    } catch (e: SocketTimeoutException) {
      reason = if (session.authenticated) "心跳超时" else "鉴权超时"
      Log.w(RemoteConstants.LOG_TAG, "客户端 ${session.id} $reason")
    } catch (e: IOException) {
      // 含帧长度越界（Review Focus 1：超大帧断开该客户端，服务存活）
      reason = e.message ?: "读异常"
      Log.w(RemoteConstants.LOG_TAG, "客户端 ${session.id} 断开：$reason")
    } catch (e: Exception) {
      reason = "处理异常：${e.message}"
      Log.e(RemoteConstants.LOG_TAG, "客户端 ${session.id} $reason", e)
    } finally {
      disconnect(session, reason)
    }
  }

  /**
   * 路由一条 JSON 消息。
   * @return 断开原因（null 表示保持连接）
   */
  private fun routeMessage(session: ClientSession, json: String): String? {
    val msg = try {
      JSONObject(json)
    } catch (e: JSONException) {
      Log.w(RemoteConstants.LOG_TAG, "客户端 ${session.id} JSON 解析失败：${e.message}")
      return "JSON 解析失败"
    }
    val type = msg.optString(RemoteConstants.FIELD_TYPE)
    // 未认证连接只允许 hello
    if (!session.authenticated && type != RemoteConstants.MSG_HELLO) {
      return "首条消息必须为 hello"
    }
    return when (type) {
      RemoteConstants.MSG_HELLO -> handleHello(session, msg)
      RemoteConstants.MSG_PING -> handlePing(session, msg)
      // pong 无需应答：lastReceivedAt 已在读层刷新
      RemoteConstants.MSG_PONG -> null
      RemoteConstants.MSG_BYE -> "对端 bye：${msg.optString(RemoteConstants.FIELD_REASON)}"
      RemoteConstants.MSG_ACTIVE -> handleActive(session, msg)
      RemoteConstants.MSG_TOUCH, RemoteConstants.MSG_KEY -> {
        handleInjection(session, type, msg)
        null
      }
      RemoteConstants.MSG_TEXT, RemoteConstants.MSG_SUBMIT, RemoteConstants.MSG_PLAY -> {
        // JS 类指令：原样 JSON 串转编排器（Task 5 消费）
        eventSink(
          RemoteConstants.EVENT_COMMAND,
          mapOf(RemoteConstants.FIELD_CLIENT_ID to session.id, RemoteConstants.FIELD_JSON to json)
        )
        null
      }
      else -> {
        Log.w(RemoteConstants.LOG_TAG, "客户端 ${session.id} 未知消息类型：$type")
        "未知消息类型：$type"
      }
    }
  }

  /** ping → pong 回显 t；写失败返回断开原因 */
  private fun handlePing(session: ClientSession, msg: JSONObject): String? {
    return if (session.sendJson(pongJson(msg.optLong(RemoteConstants.FIELD_T)))) null else "心跳应答写失败"
  }

  /** active 消息维护会话活跃态并通知截屏门控（D13：活跃客户端 ≥1 才运行截屏循环） */
  private fun handleActive(session: ClientSession, msg: JSONObject): String? {
    session.active = msg.optBoolean(RemoteConstants.FIELD_ACTIVE, false)
    Log.i(RemoteConstants.LOG_TAG, "客户端 ${session.name} 活跃态=${session.active}（截屏门控 D13）")
    notifyActiveGate()
    return null
  }

  /**
   * 重算活跃门控（认证且活跃的客户端 ≥1）并通知截屏管线。
   * 计算与回调同锁收口（F1 修复）：handleActive/disconnect 并发读线程下，锁外 invoke 会使「计算序」
   * 与「handler.post 序」不一致——先算得 true 者被抢占后 post，陈旧态覆盖新态致门控失真（违反 D13）。
   * 回调仅 handler.post 非阻塞、无锁获取，不引入锁序环（与 handleHello 锁内 eventSink 事件序模式同源）。
   */
  private fun notifyActiveGate() {
    synchronized(sessions) {
      val hasActive = sessions.values.any { it.authenticated && it.active }
      activeGateListener?.invoke(hasActive)
    }
  }

  /**
   * touch/key 原生截留 → InputInjector 注入（D4/D5，Task 4）：解析协议载荷后转注入原语。
   * key 仅 back（R1）；touch 按 kind 分 tap（归一化坐标）/ swipe（方向）；未知取值忽略并告警。
   * 注入本身经 injector 主线程 Handler 串行，多客户端并发 last-write-wins（Review Focus 4）。
   */
  private fun handleInjection(session: ClientSession, type: String, msg: JSONObject) {
    if (type == RemoteConstants.MSG_KEY) {
      val code = msg.optString(RemoteConstants.FIELD_CODE)
      if (code == RemoteConstants.KEY_CODE_BACK) {
        injector.back()
      } else {
        Log.w(RemoteConstants.LOG_TAG, "客户端 ${session.id} key 忽略：未知 code=$code")
      }
      return
    }
    when (msg.optString(RemoteConstants.FIELD_KIND)) {
      RemoteConstants.TOUCH_KIND_TAP ->
        injector.tap(
          msg.optDouble(RemoteConstants.FIELD_X).toFloat(),
          msg.optDouble(RemoteConstants.FIELD_Y).toFloat()
        )
      RemoteConstants.TOUCH_KIND_SWIPE -> injector.swipe(msg.optString(RemoteConstants.FIELD_DIR))
      else -> Log.w(RemoteConstants.LOG_TAG, "客户端 ${session.id} touch 忽略：未知 kind=${msg.optString(RemoteConstants.FIELD_KIND)}")
    }
  }

  /** hello 鉴权：版本 → token → 容量；置位 / welcome / CONNECTED 同 sessions 锁（锁序论证见块内注） */
  private fun handleHello(session: ClientSession, msg: JSONObject): String? {
    if (session.authenticated) {
      return "重复 hello"
    }
    val version = msg.optInt(RemoteConstants.FIELD_V, -1)
    if (version != RemoteConstants.REMOTE_PROTOCOL_VERSION) {
      Log.w(RemoteConstants.LOG_TAG, "客户端 ${session.id} 版本不匹配：$version（本端 ${RemoteConstants.REMOTE_PROTOCOL_VERSION}）")
      session.sendJson(
        errorJson(RemoteConstants.ERROR_VERSION, "协议版本不匹配：$version（本端 ${RemoteConstants.REMOTE_PROTOCOL_VERSION}）")
      )
      return "版本不匹配"
    }
    if (msg.optString(RemoteConstants.FIELD_TOKEN) != boundToken) {
      // 不记录 token 值（凭证卫生）
      Log.w(RemoteConstants.LOG_TAG, "客户端 ${session.id} 鉴权失败（token 不匹配）")
      session.sendJson(errorJson(RemoteConstants.ERROR_AUTH, "token 校验失败"))
      return "鉴权失败"
    }
    session.name = msg.optString(RemoteConstants.FIELD_DEVICE_NAME, RemoteConstants.DEFAULT_DEVICE_NAME)
    // 容量判定 / authenticated 置位 / welcome 发送 / CONNECTED 发射同锁收口（审查 Important 修复）：
    // disconnect 的 remove 持同一监视器，锁序保证 CONNECTED 发射必先于 DISCONNECTED——
    // 否则 stop 并发可见 authenticated=true 先发 DISCONNECTED，hello 线程后发 CONNECTED，
    // JS 事件倒序产生幻影客户端。welcome 写失败则回退置位、不发 CONNECTED，走断开路径。
    // 持锁含 welcome flush（~200B 小帧，对端停滞时宁可阻塞容量判定也要保事件序）；
    // FULL 分支未置位无竞态，应答仍放锁外。
    synchronized(sessions) {
      if (sessions.values.count { it.authenticated } < RemoteConstants.MAX_CLIENTS) {
        session.authenticated = true
        if (session.sendJson(welcomeJson())) {
          eventSink(
            RemoteConstants.EVENT_CLIENT_CONNECTED,
            mapOf(RemoteConstants.FIELD_ID to session.id, RemoteConstants.FIELD_NAME to session.name)
          )
          Log.i(RemoteConstants.LOG_TAG, "客户端认证成功：${session.name}（${session.id}）")
          return null
        }
        // welcome 写失败（对端已关 / stop 并发关 socket）：回退置位，不发 CONNECTED
        session.authenticated = false
        Log.w(RemoteConstants.LOG_TAG, "客户端 ${session.id} welcome 写失败，取消认证")
        return "welcome 写失败"
      }
    }
    Log.w(RemoteConstants.LOG_TAG, "客户端 ${session.id} 拒绝接入：客户端已满（上限 ${RemoteConstants.MAX_CLIENTS}）")
    session.sendJson(errorJson(RemoteConstants.ERROR_FULL, "客户端数已达上限 ${RemoteConstants.MAX_CLIENTS}"))
    return "客户端已满"
  }

  /** 心跳节拍：认证客户端 15s 无数据判死，其余发 ping{t} */
  private fun heartbeatTick() {
    val now = System.currentTimeMillis()
    for (session in sessions.values) {
      // authenticated 经 sessions 锁读取（与 handleHello 置位 + welcome 同锁，审查同源皱褶修复）：
      // 只见「welcome 已发出」的认证态，ping 不会抢在 welcome 前上线；锁内仅读位不做 IO
      val authenticated = synchronized(sessions) { session.authenticated }
      if (!authenticated) {
        // 未认证连接由读 soTimeout 清理
        continue
      }
      if (now - session.lastReceivedAt > RemoteConstants.HEARTBEAT_TIMEOUT_MS) {
        Log.w(RemoteConstants.LOG_TAG, "客户端 ${session.name}（${session.id}）心跳超时")
        disconnect(session, "心跳超时")
        continue
      }
      if (!session.sendJson(pingJson(now))) {
        disconnect(session, "心跳写失败")
      }
    }
  }

  /** 断开会话（幂等）：移出表 + 关 socket；认证客户端补发断开事件 */
  private fun disconnect(session: ClientSession, reason: String) {
    val removed = synchronized(sessions) { sessions.remove(session.id) != null }
    session.close()
    if (removed && session.authenticated) {
      eventSink(
        RemoteConstants.EVENT_CLIENT_DISCONNECTED,
        mapOf(RemoteConstants.FIELD_ID to session.id, RemoteConstants.FIELD_REASON to reason)
      )
      Log.i(RemoteConstants.LOG_TAG, "客户端断开：${session.name}（${session.id}），原因=$reason")
      // 认证客户端离开可能使活跃门控由开转关（末个活跃客户端断开 → 截屏暂停，D13）
      notifyActiveGate()
    }
  }

  /** welcome 载荷（R1 口径：state 占位，编排器 Task 5 接管；fps 传爆发上限，name 取 Build.MODEL） */
  private fun welcomeJson(): String {
    val state = JSONObject()
      .put(RemoteConstants.FIELD_SCREEN, RemoteConstants.SCREEN_UNKNOWN)
      .put(
        RemoteConstants.FIELD_INPUT,
        JSONObject()
          .put(RemoteConstants.FIELD_ACTIVE, false)
          .put(RemoteConstants.FIELD_FIELD, JSONObject.NULL)
          .put(RemoteConstants.FIELD_SECURE, false)
      )
      .put(RemoteConstants.FIELD_PLAYBACK, JSONObject.NULL)
    return JSONObject()
      .put(RemoteConstants.FIELD_TYPE, RemoteConstants.MSG_WELCOME)
      .put(RemoteConstants.FIELD_TV_W, tvW)
      .put(RemoteConstants.FIELD_TV_H, tvH)
      .put(RemoteConstants.FIELD_FPS, RemoteConstants.CAPTURE_BURST_FPS)
      .put(RemoteConstants.FIELD_NAME, Build.MODEL)
      .put(RemoteConstants.FIELD_STATE, state)
      .toString()
  }

  /** error 载荷（AUTH/FULL/VERSION） */
  private fun errorJson(code: String, message: String): String {
    return JSONObject()
      .put(RemoteConstants.FIELD_TYPE, RemoteConstants.MSG_ERROR)
      .put(RemoteConstants.FIELD_CODE, code)
      .put(RemoteConstants.FIELD_MESSAGE, message)
      .toString()
  }

  /** ping 载荷 */
  private fun pingJson(t: Long): String {
    return JSONObject()
      .put(RemoteConstants.FIELD_TYPE, RemoteConstants.MSG_PING)
      .put(RemoteConstants.FIELD_T, t)
      .toString()
  }

  /** pong 载荷（回显对端 t） */
  private fun pongJson(t: Long): String {
    return JSONObject()
      .put(RemoteConstants.FIELD_TYPE, RemoteConstants.MSG_PONG)
      .put(RemoteConstants.FIELD_T, t)
      .toString()
  }

  /** bye 载荷 */
  private fun byeJson(reason: String): String {
    return JSONObject()
      .put(RemoteConstants.FIELD_TYPE, RemoteConstants.MSG_BYE)
      .put(RemoteConstants.FIELD_REASON, reason)
      .toString()
  }
}