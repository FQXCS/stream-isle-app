package expo.modules.remotehost

import android.util.Log
import java.io.BufferedInputStream
import java.io.BufferedOutputStream
import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.io.OutputStream
import java.net.Socket
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

/**
 * 单客户端会话状态（鉴权 / 活跃 / 心跳，遥控设计 §4.3 / §6.1）。
 * 读线程由 RemoteTcpServer 派生；本类持 socket 与状态位，sendFrame 线程安全
 * （欢迎 / 心跳 / 广播可能并发写同一输出流，写锁收口）。
 * @param socket accept 得到的客户端连接（soTimeout 已由服务端设置）
 */
class ClientSession(private val socket: Socket) {
  /** 客户端唯一标识（连接即生成，事件与 getClients/kickClient 用） */
  val id: String = UUID.randomUUID().toString()

  /** 设备名（hello.deviceName 回填；认证前空串） */
  @Volatile
  var name: String = ""

  /** 是否已认证（仅认证客户端计入 MAX_CLIENTS、收广播与心跳）；
   *  置位与 welcome/CONNECTED 发射同在 RemoteTcpServer 的 sessions 锁内（事件序不变量），
   *  心跳经同锁读取；volatile 保跨线程可见性 */
  @Volatile
  var authenticated: Boolean = false

  /** 手机镜像视图是否活跃（active 消息维护；Task 3 截屏门控前置，D13） */
  @Volatile
  var active: Boolean = false

  /** 最近收到对端任意数据的时刻（毫秒；心跳超时判据，读线程每帧刷新） */
  @Volatile
  var lastReceivedAt: Long = System.currentTimeMillis()

  /** 缓冲输入流（读线程独占） */
  val input: InputStream = BufferedInputStream(socket.getInputStream())

  /** 缓冲输出流（写锁保护） */
  private val output: OutputStream = BufferedOutputStream(socket.getOutputStream())

  /** 输出流写锁 */
  private val writeLock = Any()

  /** 关闭幂等标记 */
  private val closed = AtomicBoolean(false)

  /** 是否已关闭 */
  fun isClosed(): Boolean = closed.get()

  /** 发送 JSON 消息帧（0x01）；返回 false 表示写失败（调用方决定是否断开） */
  fun sendJson(json: String): Boolean {
    return sendFrame(RemoteConstants.FRAME_TYPE_JSON, json.toByteArray(Charsets.UTF_8))
  }

  /** 发送一帧（写锁内编码写出）；已关闭或写失败返回 false */
  fun sendFrame(type: Int, payload: ByteArray): Boolean {
    if (closed.get()) {
      return false
    }
    return try {
      synchronized(writeLock) {
        FrameCodec.writeFrame(output, type, payload)
      }
      true
    } catch (e: IOException) {
      Log.w(RemoteConstants.LOG_TAG, "客户端 $id 写帧失败：${e.message}")
      false
    }
  }

  /**
   * 发送一帧（载荷为复用编码缓冲，writeTo 直写零拷贝）；已关闭或写失败返回 false。
   * 截屏 JPEG 专用口径：缓冲由截屏线程独占复用，fanout 串行写完所有客户端后才 reset，无并发读。
   * @param type 帧类型
   * @param payload 复用的 JPEG 编码缓冲（size() 即载荷长度）
   */
  fun sendFrame(type: Int, payload: ByteArrayOutputStream): Boolean {
    if (closed.get()) {
      return false
    }
    return try {
      synchronized(writeLock) {
        FrameCodec.writeHeader(output, type, payload.size())
        payload.writeTo(output)
        output.flush()
      }
      true
    } catch (e: IOException) {
      Log.w(RemoteConstants.LOG_TAG, "客户端 $id 写帧失败：${e.message}")
      false
    }
  }

  /** 关闭连接（幂等）；阻塞中的读线程经 socket 关闭异常退出 */
  fun close() {
    if (closed.compareAndSet(false, true)) {
      try {
        socket.close()
      } catch (e: IOException) {
        Log.w(RemoteConstants.LOG_TAG, "客户端 $id 关闭 socket 异常：${e.message}")
      }
    }
  }
}