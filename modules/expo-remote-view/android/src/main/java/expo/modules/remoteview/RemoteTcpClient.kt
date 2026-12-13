package expo.modules.remoteview

import android.util.Log
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.net.SocketTimeoutException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 遥控 TCP 客户端（遥控设计 §6.2 / plan §4.4）：connect + hello 鉴权 + 心跳 + 读循环路由。
 * 模块单例持有（RemoteViewModule 建一次），连接生命周期独立于 MirrorView 挂载（D13）；
 * touch/active 帧经 sendCommand/sendJson 原生直发不过 JS 桥（D1）；0x02 JPEG 帧经 frameListener
 * 交视图解码线程（视图未挂载时丢帧，连接保持）。
 * 幂等口径（实施定）：已连接同目标 → 直接 resolve 现状 welcome；不同目标 → 先断再起；连接进行中 → reject。
 * 断开统一收口 disconnectInternal（closed CAS 幂等）：任何终态发一次 onDisconnected{reason}，
 * 在途 connect Promise 未决则 reject（error AUTH/FULL/VERSION 同口径，brief 契约）。
 * 退后台例外（D13 实施定）：Android 14+ 缓存态销毁后台 app 的 TCP socket（InetDiagMessage 实测），
 * 「退后台保持连接」字面口径 OS 层不成立（前台服务保活非目标）；故退后台期间断连静默（不发事件）
 * 并置 pendingReconnect，回前台以留存参数自动重连——镜像恢复语义与 D13 意图一致。
 * @param eventSink 原生事件出口（Module.sendEvent 桥接），事件名 to 载荷
 */
class RemoteTcpClient(private val eventSink: (String, Map<String, Any?>) -> Unit) {
  /** 状态 transitions 锁（connect/disconnect/清理原子收口，照 host sessions 锁先例） */
  private val stateLock = Any()

  /** 当前尝试的关闭标记（读线程 volatile 检查；CAS 保断开事件单次） */
  private val closed = AtomicBoolean(true)

  /** 连接进行中（connect 并发守卫） */
  private val connecting = AtomicBoolean(false)

  /** 是否已认证（welcome 后置位；isConnected 口径） */
  @Volatile
  private var connected = false

  /** 当前 socket（未连接为 null） */
  @Volatile
  private var socket: Socket? = null

  /** 缓冲输入流（读线程独占） */
  @Volatile
  private var input: InputStream? = null

  /** 缓冲输出流（写锁保护） */
  @Volatile
  private var output: OutputStream? = null

  /** 输出流写锁（hello/心跳/touch/active/bye 可能并发写） */
  private val writeLock = Any()

  /** 心跳调度器（welcome 后启动，断开释放） */
  private var heartbeatExecutor: ScheduledExecutorService? = null

  /** 单线程写调度器：全部上行帧串行写出（触摸/活跃态来自主线程，禁主线程网络 IO，
   *  NetworkOnMainThreadException 实测修复）；bye 例外同步直写 + RuntimeException 守卫保清理完整 */
  private val writeExecutor: ExecutorService =
    Executors.newSingleThreadExecutor { runnable ->
      Thread(runnable, RemoteViewConstants.WRITE_THREAD_NAME).apply { isDaemon = true }
    }

  /** 在途 connect Promise（welcome resolve / 终态 reject 后置 null） */
  private var pendingPromise: Promise? = null

  /** 当前目标 host（getConnection 载荷） */
  @Volatile
  private var host: String = ""

  /** 当前目标端口 */
  @Volatile
  private var port: Int = 0

  /** welcome 四字段载荷（同目标幂等 connect 直接 resolve） */
  private var welcomePayload: Map<String, Any>? = null

  /** TV 设备名（welcome.name；getConnection 载荷） */
  @Volatile
  private var tvName: String = ""

  /** JPEG 帧出口（MirrorView attach 注册 / detach 注销；读线程 invoke，视图转解码线程） */
  @Volatile
  var frameListener: ((ByteArray) -> Unit)? = null

  /** 镜像视图是否挂载（attach/detach 维护） */
  @Volatile
  private var viewAttached = false

  /** App 是否前台（Module 前后台事件维护；初始 true，catalyst 创建即发前台事件） */
  @Volatile
  private var appForeground = true

  /** 最近上报的活跃态（变化才发 active 帧；断开重置 null 保重连首发） */
  @Volatile
  private var lastActiveSent: Boolean? = null

  /** 连接世代（写任务投递时携带，执行时比对；防断开前在途旧帧写入重连后的新 socket） */
  @Volatile
  private var generation = 0

  /** 最近一次 connect 参数（退后台断连后回前台自动重连用，D13 意图保持） */
  private var lastHost: String = ""
  private var lastPort: Int = 0
  private var lastToken: String = ""
  private var lastDeviceName: String = ""
  private var lastClientW: Int = 0
  private var lastClientH: Int = 0

  /** 退后台期间断连标记（Android 14+ 缓存态销毁后台 socket 实测；回前台静默重连，不发 onDisconnected） */
  @Volatile
  private var pendingReconnect = false

  /** 是否已认证连接 */
  fun isConnected(): Boolean = connected

  /** 当前连接目标（未连接返回 null） */
  fun getConnection(): Map<String, Any>? {
    if (!connected) {
      return null
    }
    return mapOf(
      RemoteViewConstants.FIELD_HOST to host,
      RemoteViewConstants.FIELD_PORT to port,
      RemoteViewConstants.FIELD_NAME to tvName
    )
  }

  /**
   * 发起连接（幂等口径见类注）。校验失败 / 连接进行中 reject；成功 welcome 后 resolve 四字段载荷。
   * @param host TV 地址（AVD 方子 10.0.2.2，REMOTE-S4）
   * @param port TCP 端口
   * @param token 配对凭证
   * @param deviceName 手机设备名（空串兜底 DEFAULT_DEVICE_NAME）
   * @param clientW 手机窗口宽（px，hello 载荷）
   * @param clientH 手机窗口高（px）
   * @param promise connect Promise
   */
  fun connect(host: String, port: Int, token: String, deviceName: String, clientW: Int, clientH: Int, promise: Promise) {
    if (host.isBlank()) {
      promise.reject(CodedException("host 不能为空"))
      return
    }
    if (port < RemoteViewConstants.PORT_MIN || port > RemoteViewConstants.PORT_MAX) {
      promise.reject(CodedException("端口越界：$port"))
      return
    }
    if (token.isEmpty()) {
      promise.reject(CodedException("token 不能为空"))
      return
    }
    synchronized(stateLock) {
      if (connected) {
        if (this.host == host && this.port == port) {
          // 幂等命中：同目标已连接，直接返回现状
          Log.i(RemoteViewConstants.LOG_TAG, "connect 幂等命中：已连接 $host:$port")
          promise.resolve(welcomePayload)
          return
        }
        // 不同目标：先断再起（onDisconnected 先于新 onConnected，事件序自然）
        disconnectInternal("切换连接目标", true)
      }
      if (!connecting.compareAndSet(false, true)) {
        promise.reject(CodedException("连接进行中"))
        return
      }
      // 新尝试重置终态标记与载荷（旧尝试清理已在锁内完成，无竞态）
      closed.set(false)
      generation++
      welcomePayload = null
      lastActiveSent = null
      pendingPromise = promise
      this.host = host
      this.port = port
      // 留存参数供退后台断连后回前台重连（D13）
      lastHost = host
      lastPort = port
      lastToken = token
      lastDeviceName = deviceName
      lastClientW = clientW
      lastClientH = clientH
    }
    Thread({ connectLoop(host, port, token, deviceName, clientW, clientH) }, RemoteViewConstants.CONNECT_THREAD_NAME).apply {
      isDaemon = true
      start()
    }
  }

  /**
   * 主动断开：发 bye 后关闭，发 onDisconnected。
   * @param reason 断开原因（onDisconnected / bye 载荷）
   * @param notifyPeer 是否向对端发 bye；**模块销毁路径传 false**（MODULE_DESTROY 经
   * AppContext.onDestroy 同步派发，调用线程不控（常见主线程），销毁无需 bye，TV 侧 EOF 即移除）
   */
  fun disconnect(reason: String, notifyPeer: Boolean = true) {
    synchronized(stateLock) {
      disconnectInternal(reason, notifyPeer)
    }
  }

  /**
   * 指令上行（JS sendCommand 与视图 touch 帧共用口径）：即发即忘；
   * 未连接静默忽略，写失败经写线程断开收口。
   * @param json 完整消息 JSON 串（含 type 字段）
   */
  fun sendCommand(json: String) {
    if (!connected) {
      Log.d(RemoteViewConstants.LOG_TAG, "指令忽略（未连接）：$json")
      return
    }
    sendJson(json)
  }

  /** 释放写线程（模块 OnDestroy；daemon 线程兜底进程退出） */
  fun shutdown() {
    writeExecutor.shutdownNow()
  }

  /** 视图挂载态变化（attach/detach）→ 重算活跃态上报 */
  fun setViewAttached(attached: Boolean) {
    viewAttached = attached
    refreshActive()
  }

  /** App 前后台变化（Module 生命周期事件）→ 重算活跃态上报；回前台触发退后台断连的静默重连（D13） */
  fun setAppForeground(foreground: Boolean) {
    appForeground = foreground
    refreshActive()
    if (foreground && pendingReconnect && !connected && connecting.compareAndSet(false, true)) {
      pendingReconnect = false
      synchronized(stateLock) {
        closed.set(false)
        generation++
        lastActiveSent = null
        pendingPromise = null
        host = lastHost
        port = lastPort
      }
      Log.i(RemoteViewConstants.LOG_TAG, "回前台自动重连：$lastHost:$lastPort（退后台期间连接被系统回收）")
      Thread({ connectLoop(lastHost, lastPort, lastToken, lastDeviceName, lastClientW, lastClientH) }, RemoteViewConstants.CONNECT_THREAD_NAME).apply {
        isDaemon = true
        start()
      }
    }
  }

  /** 活跃态重算（D13）：已连接且 (挂载 && 前台) 变化才发 active 帧；welcome 后首发同口径 */
  private fun refreshActive() {
    if (!connected) {
      return
    }
    val active = viewAttached && appForeground
    if (lastActiveSent == active) {
      return
    }
    lastActiveSent = active
    sendJson(activeJson(active))
  }

  /** 连接线程：TCP connect + hello + 读循环复用单线程；任何退出路径经 disconnectInternal 收口 */
  private fun connectLoop(host: String, port: Int, token: String, deviceName: String, clientW: Int, clientH: Int) {
    var reason = "对端关闭"
    try {
      val s = Socket()
      s.connect(InetSocketAddress(host, port), RemoteViewConstants.CONNECT_TIMEOUT_MS)
      // 读超时 = 心跳超时：TV 进程被杀 / 网络中断 15s 无数据判死（设计 §7.2）
      s.soTimeout = RemoteViewConstants.HEARTBEAT_TIMEOUT_MS.toInt()
      // 小 JSON 帧立即发出，不等 Nagle 合并
      s.tcpNoDelay = true
      socket = s
      input = BufferedInputStream(s.getInputStream())
      output = BufferedOutputStream(s.getOutputStream())
      // hello 同步写（connect 线程后台，须确知成功后才进读循环等 welcome）
      if (!writeJsonSync(helloJson(token, deviceName, clientW, clientH))) {
        reason = "hello 写失败"
        return
      }
      reason = readLoop()
    } catch (e: SocketTimeoutException) {
      reason = if (connected) "心跳超时" else "鉴权超时"
      Log.w(RemoteViewConstants.LOG_TAG, "连接 $host:$port $reason")
    } catch (e: IOException) {
      // 含 connect 拒绝 / 帧长度越界（防 OOM）
      reason = e.message ?: "连接异常"
      Log.w(RemoteViewConstants.LOG_TAG, "连接 $host:$port 断开：$reason")
    } catch (e: Exception) {
      reason = "处理异常：${e.message}"
      Log.e(RemoteViewConstants.LOG_TAG, "连接 $host:$port $reason", e)
    } finally {
      synchronized(stateLock) {
        disconnectInternal(reason, false)
      }
    }
  }

  /** 读循环：0x02 → frameListener（视图解码）；0x01 → 路由；其余非法断开 */
  private fun readLoop(): String {
    val stream = input ?: return "输入流缺失"
    while (!closed.get()) {
      val frame = FrameCodec.readFrame(stream) ?: return "对端关闭"
      when (frame.first) {
        RemoteViewConstants.FRAME_TYPE_JPEG -> frameListener?.invoke(frame.second)
        RemoteViewConstants.FRAME_TYPE_JSON -> {
          val routed = routeMessage(String(frame.second, Charsets.UTF_8))
          if (routed != null) {
            return routed
          }
        }
        else -> return "非法帧类型：${frame.first}"
      }
    }
    return "主动断开"
  }

  /**
   * 路由一条 JSON 消息。
   * @return 断开原因（null 表示保持连接）
   */
  private fun routeMessage(json: String): String? {
    val msg = try {
      JSONObject(json)
    } catch (e: JSONException) {
      Log.w(RemoteViewConstants.LOG_TAG, "JSON 解析失败：${e.message}")
      return "JSON 解析失败"
    }
    return when (msg.optString(RemoteViewConstants.FIELD_TYPE)) {
      RemoteViewConstants.MSG_WELCOME -> handleWelcome(msg)
      RemoteViewConstants.MSG_PING -> handlePing(msg)
      // pong 无需应答：对端存活即可
      RemoteViewConstants.MSG_PONG -> null
      // state 快照（R2）：转发 JS（键盘接力/播控面板消费）；无 state 字段时保持连接忽略
      RemoteViewConstants.MSG_STATE -> {
        val state = msg.optJSONObject(RemoteViewConstants.FIELD_STATE)
        if (state != null) {
          eventSink(RemoteViewConstants.EVENT_STATE, mapOf(RemoteViewConstants.FIELD_STATE to jsonToMap(state)))
        }
        null
      }
      RemoteViewConstants.MSG_ERROR ->
        "${msg.optString(RemoteViewConstants.FIELD_CODE)}：${msg.optString(RemoteViewConstants.FIELD_MESSAGE)}"
      RemoteViewConstants.MSG_BYE -> "对端 bye：${msg.optString(RemoteViewConstants.FIELD_REASON)}"
      else -> {
        Log.w(RemoteViewConstants.LOG_TAG, "未知消息类型：${msg.optString(RemoteViewConstants.FIELD_TYPE)}")
        "未知消息类型：${msg.optString(RemoteViewConstants.FIELD_TYPE)}"
      }
    }
  }

  /** welcome：置位 + resolve Promise + onConnected（含 state）+ 起心跳 + 活跃态首发 */
  private fun handleWelcome(msg: JSONObject): String? {
    if (connected) {
      return "重复 welcome"
    }
    val payload = mapOf(
      RemoteViewConstants.FIELD_TV_W to msg.optInt(RemoteViewConstants.FIELD_TV_W),
      RemoteViewConstants.FIELD_TV_H to msg.optInt(RemoteViewConstants.FIELD_TV_H),
      RemoteViewConstants.FIELD_FPS to msg.optInt(RemoteViewConstants.FIELD_FPS),
      RemoteViewConstants.FIELD_NAME to msg.optString(RemoteViewConstants.FIELD_NAME)
    )
    val state = msg.optJSONObject(RemoteViewConstants.FIELD_STATE)
    synchronized(stateLock) {
      connected = true
      connecting.set(false)
      welcomePayload = payload
      tvName = msg.optString(RemoteViewConstants.FIELD_NAME)
      pendingPromise?.resolve(payload)
      pendingPromise = null
    }
    eventSink(
      RemoteViewConstants.EVENT_CONNECTED,
      payload + mapOf(RemoteViewConstants.FIELD_STATE to (state?.let { jsonToMap(it) } ?: emptyMap<String, Any?>()))
    )
    startHeartbeat()
    Log.i(RemoteViewConstants.LOG_TAG, "连接认证成功：$tvName（${host}:${port}，${payload[RemoteViewConstants.FIELD_TV_W]}x${payload[RemoteViewConstants.FIELD_TV_H]}）")
    // 活跃态首发：视图已挂载且前台 → active:true 启动 TV 截屏门控（D13）
    refreshActive()
    return null
  }

  /** ping → pong 回显 t（写失败经写线程断开收口） */
  private fun handlePing(msg: JSONObject): String? {
    sendJson(pongJson(msg.optLong(RemoteViewConstants.FIELD_T)))
    return null
  }

  /** 心跳节拍：5s 发 ping{t}（与 TV 侧对称）；读 soTimeout 15s 判死对端 */
  private fun startHeartbeat() {
    heartbeatExecutor = Executors.newSingleThreadScheduledExecutor { runnable ->
      Thread(runnable, RemoteViewConstants.HEARTBEAT_THREAD_NAME).apply { isDaemon = true }
    }.also {
      it.scheduleAtFixedRate(
        {
          if (connected && !closed.get()) {
            sendJson(pingJson(System.currentTimeMillis()))
          }
        },
        RemoteViewConstants.HEARTBEAT_INTERVAL_MS,
        RemoteViewConstants.HEARTBEAT_INTERVAL_MS,
        TimeUnit.MILLISECONDS
      )
    }
  }

  /**
   * 断开统一收口（幂等，调用方持 stateLock）：关 socket + 关心跳 + 清载荷 +
   * reject 在途 Promise + 发 onDisconnected（任何终态单次）。
   * @param reason 断开原因（onDisconnected 载荷）
   * @param notifyPeer 是否向对端补发 bye（主动断开路径；对端已关 / 协议错误 / 模块销毁路径不发）
   */
  private fun disconnectInternal(reason: String, notifyPeer: Boolean) {
    if (!closed.compareAndSet(false, true)) {
      return
    }
    connecting.set(false)
    val wasConnected = connected
    connected = false
    if (notifyPeer && wasConnected) {
      // bye 同步直写（closed 已置位须绕过其检查），确保 close 前 flush 送达；异步写会因 closed 置位被丢弃。
      // RuntimeException 守卫（审查 Important 修复）：调用线程不控时（如 MODULE_DESTROY 同步派发主线程）
      // 网络 IO 抛 NetworkOnMainThreadException 属 RuntimeException，不被 writeFrameUnchecked 的
      // catch(IOException) 捕获——吞掉保后续清理（socket 关/心跳停/Promise reject/事件）完整不中断
      try {
        writeFrameUnchecked(byeJson(reason))
      } catch (e: RuntimeException) {
        Log.w(RemoteViewConstants.LOG_TAG, "bye 写异常（调用线程网络 IO 受限），跳过继续清理：${e.message}")
      }
    }
    try {
      socket?.close()
    } catch (e: IOException) {
      Log.w(RemoteViewConstants.LOG_TAG, "关闭 socket 异常：${e.message}")
    }
    socket = null
    input = null
    output = null
    heartbeatExecutor?.shutdownNow()
    heartbeatExecutor = null
    welcomePayload = null
    lastActiveSent = null
    pendingPromise?.reject(CodedException(reason))
    pendingPromise = null
    if (wasConnected && !appForeground) {
      // 退后台期间断连（Android 14+ 缓存态销毁后台 socket 实测）：静默 + 回前台重连，
      // 不发 onDisconnected（避免正式页回前台误触断开 UX，D13 意图保持）
      pendingReconnect = true
      Log.i(RemoteViewConstants.LOG_TAG, "退后台期间连接断开：$host:$port，原因=$reason（回前台自动重连）")
    } else {
      eventSink(RemoteViewConstants.EVENT_DISCONNECTED, mapOf(RemoteViewConstants.FIELD_REASON to reason))
      Log.i(RemoteViewConstants.LOG_TAG, "连接断开：$host:$port，原因=$reason")
    }
  }

  /**
   * 发送 JSON 消息帧（0x01）：投递写线程串行写出（主线程调用安全，禁主线程网络 IO）；
   * 写失败经写线程断开收口（closed CAS 幂等，已关闭路径 disconnectInternal 无操作）。
   */
  private fun sendJson(json: String) {
    val gen = generation
    try {
      writeExecutor.execute {
        // 世代不符 = 投递后已断开/重连：旧帧丢弃，防污染新连接
        if (gen != generation) {
          return@execute
        }
        if (!writeJsonSync(json)) {
          synchronized(stateLock) {
            disconnectInternal("写帧失败", false)
          }
        }
      }
    } catch (e: RejectedExecutionException) {
      // 模块已销毁（shutdown 后在途调用）：静默丢弃
      Log.d(RemoteViewConstants.LOG_TAG, "写线程已释放，帧丢弃")
    }
  }

  /** 同步写一帧（写锁内编码写出）；已关闭或写失败返回 false。调用方须后台线程 */
  private fun writeJsonSync(json: String): Boolean {
    if (closed.get()) {
      return false
    }
    return writeFrameUnchecked(json)
  }

  /** 写锁内编码写出（不检查 closed，供 bye 收尾）；写失败返回 false。调用方须后台线程 */
  private fun writeFrameUnchecked(json: String): Boolean {
    val stream = output ?: return false
    return try {
      synchronized(writeLock) {
        FrameCodec.writeFrame(stream, RemoteViewConstants.FRAME_TYPE_JSON, json.toByteArray(Charsets.UTF_8))
      }
      true
    } catch (e: IOException) {
      Log.w(RemoteViewConstants.LOG_TAG, "写帧失败：${e.message}")
      false
    }
  }

  /** hello 载荷（v/token/deviceName/clientW/clientH） */
  private fun helloJson(token: String, deviceName: String, clientW: Int, clientH: Int): String {
    return JSONObject()
      .put(RemoteViewConstants.FIELD_TYPE, RemoteViewConstants.MSG_HELLO)
      .put(RemoteViewConstants.FIELD_V, RemoteViewConstants.REMOTE_PROTOCOL_VERSION)
      .put(RemoteViewConstants.FIELD_TOKEN, token)
      .put(
        RemoteViewConstants.FIELD_DEVICE_NAME,
        deviceName.ifEmpty { RemoteViewConstants.DEFAULT_DEVICE_NAME }
      )
      .put(RemoteViewConstants.FIELD_CLIENT_W, clientW)
      .put(RemoteViewConstants.FIELD_CLIENT_H, clientH)
      .toString()
  }

  /** active 载荷（D13 截屏门控） */
  private fun activeJson(active: Boolean): String {
    return JSONObject()
      .put(RemoteViewConstants.FIELD_TYPE, RemoteViewConstants.MSG_ACTIVE)
      .put(RemoteViewConstants.FIELD_ACTIVE, active)
      .toString()
  }

  /** ping 载荷 */
  private fun pingJson(t: Long): String {
    return JSONObject()
      .put(RemoteViewConstants.FIELD_TYPE, RemoteViewConstants.MSG_PING)
      .put(RemoteViewConstants.FIELD_T, t)
      .toString()
  }

  /** pong 载荷（回显对端 t） */
  private fun pongJson(t: Long): String {
    return JSONObject()
      .put(RemoteViewConstants.FIELD_TYPE, RemoteViewConstants.MSG_PONG)
      .put(RemoteViewConstants.FIELD_T, t)
      .toString()
  }

  /** bye 载荷 */
  private fun byeJson(reason: String): String {
    return JSONObject()
      .put(RemoteViewConstants.FIELD_TYPE, RemoteViewConstants.MSG_BYE)
      .put(RemoteViewConstants.FIELD_REASON, reason)
      .toString()
  }

  /** JSONObject → Map（事件载荷嵌套对象转换，expo 桥不识别 JSONObject） */
  private fun jsonToMap(obj: JSONObject): Map<String, Any?> {
    val map = mutableMapOf<String, Any?>()
    for (key in obj.keys()) {
      map[key] = when (val value = obj.get(key)) {
        JSONObject.NULL -> null
        is JSONObject -> jsonToMap(value)
        is JSONArray -> jsonArrayToList(value)
        else -> value
      }
    }
    return map
  }

  /** JSONArray → List（jsonToMap 嵌套数组分支） */
  private fun jsonArrayToList(array: JSONArray): List<Any?> {
    val list = mutableListOf<Any?>()
    for (i in 0 until array.length()) {
      list.add(
        when (val value = array.get(i)) {
          JSONObject.NULL -> null
          is JSONObject -> jsonToMap(value)
          is JSONArray -> jsonArrayToList(value)
          else -> value
        }
      )
    }
    return list
  }
}
