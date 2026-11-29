package expo.modules.remotehost

import android.app.Activity
import android.app.Application
import android.graphics.Bitmap
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import android.util.Log
import android.view.PixelCopy
import android.view.Window
import java.io.ByteArrayOutputStream

/**
 * 截屏调度管线（遥控设计 §6.1 / D13/D14）：PixelCopy 窗口捕获 → JPEG 编码 → fanout 认证客户端。
 *
 * 调度状态机（全部状态位仅在截屏 HandlerThread 读写，跨线程入口经 handler.post 收口）：
 * - 门控 gateOpen（D13）：活跃客户端 ≥1 才运行；由 RemoteTcpServer 活跃门控回调驱动开/关。
 *   开门立即截一帧 + 心跳节拍；关门取消待执行节拍（在途拷贝回调见 gateOpen=false 即停），连接保持。
 * - 爆发 burstUntil（D14）：poke() 置 now+500ms 窗口并立即截帧；窗口内节拍 10fps，过期衰减 2fps 心跳。
 * - 播放态 playbackActive（D11）：上限 2fps，poke 不触发爆发（播放态忽略 poke 调度，心跳已供帧）。
 * - 后台/源无效**真暂停**（零截屏尝试，不探针续跑，§6.1）：onActivityPaused 置 foreground=false 暂停
 *   （实测 AVD 后台 surface 保留不报 SOURCE_INVALID 且 Stopped 延迟秒级，故失前台即由生命周期驱动暂停）；
 *   ERROR_SOURCE_INVALID 亦置 sourceInvalid=true 暂停。onActivityResumed 重取 window + 解除暂停 + 门控开则恢复（无需重连）。
 *
 * 自 pacing：每帧 PixelCopy 回调（截屏线程）编码 + fanout 后才排下一节拍，单 bitmap 无并发拷贝。
 * Bitmap 与 JPEG 编码缓冲复用（不每帧分配）；PixelCopy 异常/错误码捕获重试不崩（冷启动窗口未就绪兜底）。
 * @param window 主线程取定的 TV 窗口引用（Module start 时 decorView 同批取得；前台恢复时重取，volatile 保可见）
 * @param application 注册 ActivityLifecycleCallbacks 用（前台恢复重取 window + 恢复循环）
 * @param frameSink JPEG 编码缓冲出口（Module 接 RemoteTcpServer.broadcastFrame 0x02 fanout）
 */
class PixelCopyCapture(
  @Volatile
  private var window: Window,
  private val application: Application,
  private val frameSink: (ByteArrayOutputStream) -> Unit
) {
  /** 运行标记（start/stop 在 modulesQueue 串行写，截屏线程读；volatile 保可见） */
  @Volatile
  private var running = false

  /** 截屏线程 Handler（stop 释放后置 null；跨线程入口经此 post，null 即无操作） */
  @Volatile
  private var handler: Handler? = null

  /** 截屏 HandlerThread（daemon，不阻进程退出） */
  private var thread: HandlerThread? = null

  /** 复用截屏 bitmap（1280×720 ARGB_8888，start 建、stop 回收；仅截屏线程使用） */
  private lateinit var bitmap: Bitmap

  /** 复用 JPEG 编码缓冲（reset 保留内部数组，writeTo 直写零拷贝；仅截屏线程使用） */
  private val jpegBuffer = ByteArrayOutputStream()

  /** 活跃门控（D13）：true 才截屏 */
  private var gateOpen = false

  /** 播放态（D11）：true 时帧率上限 2fps */
  private var playbackActive = false

  /** 源无效（PixelCopy ERROR_SOURCE_INVALID）：true 时真暂停待前台恢复 */
  private var sourceInvalid = false

  /** 前台态（Activity 交互可见）：onActivityPaused 置 false 真暂停（后台零截屏尝试），onActivityResumed 置 true 恢复。
   *  实测 AVD 后台窗口 surface 保留、PixelCopy 不报 SOURCE_INVALID，故后台暂停须由生命周期驱动而非仅靠错误码 */
  private var foreground = true

  /** 爆发窗口截止时刻（uptimeMillis；poke 续期，过期衰减心跳） */
  private var burstUntil = 0L

  /** 上一帧截屏发起时刻（uptimeMillis）：节拍以此为基准限速，poke 不叠加额外帧（爆发严格≤10fps） */
  private var lastCaptureAt = 0L

  /** 在途 PixelCopy 标记：防单 bitmap 并发拷贝；stop 释放须等其落地 */
  private var copyInFlight = false

  /** 截屏节拍任务（复用 Runnable，removeCallbacks 取消待执行节拍用） */
  private val captureTick = Runnable { tick() }

  /** PixelCopy 完成回调（object 表达式非 inner class；回调经 request 传入的截屏 handler 落在截屏线程） */
  private val copyListener = object : PixelCopy.OnPixelCopyFinishedListener {
    override fun onPixelCopyFinished(copyResult: Int) {
      // 无论运行/门控与否先复位在途标记（stop 释放等此落地）
      copyInFlight = false
      if (!running || !gateOpen || !foreground) {
        return
      }
      when (copyResult) {
        PixelCopy.SUCCESS -> {
          sourceInvalid = false
          encodeAndFanout()
        }
        PixelCopy.ERROR_SOURCE_INVALID -> {
          // 窗口不可见/后台：真暂停循环（零截屏尝试，不探针续跑），待前台恢复回调重启（§6.1 明文）
          sourceInvalid = true
          Log.w(RemoteConstants.LOG_TAG, "PixelCopy 源无效（窗口不可见/后台），截屏循环暂停待前台恢复")
          return
        }
        PixelCopy.ERROR_SOURCE_NO_DATA, PixelCopy.ERROR_TIMEOUT,
        PixelCopy.ERROR_UNKNOWN, PixelCopy.ERROR_DESTINATION_INVALID -> {
          // 公开错误码仅 6 值（REMOTE-S2 javap 核实）；瞬时失败一帧重试
          Log.w(RemoteConstants.LOG_TAG, "PixelCopy 失败（错误码=$copyResult），下一帧重试")
        }
      }
      scheduleNext()
    }
  }

  /** 生命周期回调（object 表达式非 inner class；系统在主线程调用）：后台真暂停 / 前台重取 window + 恢复循环 */
  private val lifecycleCallbacks = object : Application.ActivityLifecycleCallbacks {
    override fun onActivityResumed(activity: Activity) {
      // 主线程重取 window 引用（顺带修复 Activity 重建致旧窗口失效边缘，concern②）
      window = activity.window
      handler?.post {
        if (!running) {
          return@post
        }
        // 前台恢复：解除后台/源无效暂停，门控开则立即截帧恢复循环（无需重连，D13 门控仍开）
        foreground = true
        sourceInvalid = false
        if (gateOpen) {
          lastCaptureAt = 0L
          Log.i(RemoteConstants.LOG_TAG, "前台恢复，重取窗口引用，截屏循环恢复")
          scheduleNext()
        }
      }
    }

    override fun onActivityPaused(activity: Activity) {
      // 失前台（HOME/切走，Paused 早于 Stopped 触发）：真暂停循环，取消待执行节拍 → 零截屏尝试
      // （§6.1，不依赖 PixelCopy 错误码；实测 AVD 后台 surface 保留不报 SOURCE_INVALID，且 Stopped 延迟~秒级）
      handler?.post {
        foreground = false
        handler?.removeCallbacks(captureTick)
        Log.i(RemoteConstants.LOG_TAG, "退后台，截屏循环暂停（零截屏尝试）")
      }
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
    override fun onActivityStarted(activity: Activity) {}
    override fun onActivityStopped(activity: Activity) {}
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
    override fun onActivityDestroyed(activity: Activity) {}
  }

  /** 启动管线：建复用 bitmap + 截屏线程 + 注册前台恢复回调；门控初始关闭，待首个活跃客户端开门（D13） */
  fun start() {
    if (running) {
      return
    }
    // bitmap 先于线程 start 建立，Thread.start happens-before 保截屏线程可见
    bitmap = Bitmap.createBitmap(
      RemoteConstants.CAPTURE_WIDTH,
      RemoteConstants.CAPTURE_HEIGHT,
      Bitmap.Config.ARGB_8888
    )
    val captureThread = HandlerThread(RemoteConstants.CAPTURE_THREAD_NAME).apply {
      isDaemon = true
      start()
    }
    thread = captureThread
    handler = Handler(captureThread.looper)
    application.registerActivityLifecycleCallbacks(lifecycleCallbacks)
    running = true
    Log.i(
      RemoteConstants.LOG_TAG,
      "截屏管线就绪（${RemoteConstants.CAPTURE_WIDTH}x${RemoteConstants.CAPTURE_HEIGHT} " +
        "q${RemoteConstants.JPEG_QUALITY}，待活跃客户端启动）"
    )
  }

  /** 停止管线（幂等）：注销前台回调 + 取消待执行节拍，post 释放任务等在途拷贝落地后回收 bitmap、quit 线程 */
  fun stop() {
    if (!running) {
      return
    }
    running = false
    application.unregisterActivityLifecycleCallbacks(lifecycleCallbacks)
    handler?.removeCallbacks(captureTick)
    handler?.post { drainAndRelease() }
  }

  /** D14 爆发触发：续期爆发窗口并按爆发节拍重排（限速基准上一帧，不叠加额外帧）；播放态忽略（D11） */
  fun poke() {
    handler?.post {
      if (!running || !gateOpen || playbackActive) {
        return@post
      }
      burstUntil = SystemClock.uptimeMillis() + RemoteConstants.BURST_WINDOW_MS
      if (!copyInFlight) {
        // 心跳态上一帧已久 → 延迟≤0 立即截帧；爆发态按上一帧+100ms 限速重排，不超 10fps
        scheduleNext()
      }
    }
  }

  /** D11 播放态通知：置位并清爆发窗口，按 2fps 上限重排节拍 */
  fun setPlaybackActive(active: Boolean) {
    handler?.post {
      if (!running) {
        return@post
      }
      playbackActive = active
      if (active) {
        burstUntil = 0L
      }
      if (gateOpen && !copyInFlight) {
        scheduleNext()
      }
    }
  }

  /** D13 活跃门控变化：开门立即截帧 + 心跳节拍；关门暂停循环（连接保持） */
  fun onActiveGateChanged(open: Boolean) {
    handler?.post {
      if (!running || open == gateOpen) {
        return@post
      }
      gateOpen = open
      if (open) {
        burstUntil = 0L
        lastCaptureAt = 0L
        scheduleNext()
      } else {
        handler?.removeCallbacks(captureTick)
      }
    }
  }

  /** 截屏节拍：发起 PixelCopy（窗口未就绪抛异常捕获重试，冷启动立即连接不崩） */
  private fun tick() {
    val captureHandler = handler ?: return
    if (!running || !gateOpen || !foreground || copyInFlight) {
      return
    }
    lastCaptureAt = SystemClock.uptimeMillis()
    copyInFlight = true
    try {
      PixelCopy.request(window, bitmap, copyListener, captureHandler)
    } catch (e: Exception) {
      // DecorView 为 null 抛 IllegalArgumentException（非错误码）等：捕获重试不崩（Review Focus 3）
      copyInFlight = false
      Log.w(RemoteConstants.LOG_TAG, "PixelCopy 请求异常（窗口未就绪？），下一帧重试：${e.message}")
      scheduleNext()
    }
  }

  /** JPEG 编码 + fanout（复用缓冲 reset 保留内部数组；超 1MB 上限跳帧防对端协议断开） */
  private fun encodeAndFanout() {
    jpegBuffer.reset()
    if (!bitmap.compress(Bitmap.CompressFormat.JPEG, RemoteConstants.JPEG_QUALITY, jpegBuffer)) {
      Log.w(RemoteConstants.LOG_TAG, "JPEG 编码失败，跳过本帧")
      return
    }
    if (jpegBuffer.size() > RemoteConstants.MAX_FRAME_BYTES) {
      Log.w(RemoteConstants.LOG_TAG, "截屏帧超上限（${jpegBuffer.size()} 字节），跳过本帧")
      return
    }
    frameSink(jpegBuffer)
  }

  /** 当前生效帧间隔：播放态 / 爆发 / 心跳三档（D11/D14；源无效为真暂停态，不排节拍故无探针档） */
  private fun currentInterval(): Long = when {
    playbackActive -> RemoteConstants.CAPTURE_PLAYBACK_INTERVAL_MS
    SystemClock.uptimeMillis() < burstUntil -> RemoteConstants.CAPTURE_BURST_INTERVAL_MS
    else -> RemoteConstants.CAPTURE_HEARTBEAT_INTERVAL_MS
  }

  /**
   * 排下一节拍：以上一帧发起时刻为基准限速（delay = lastCaptureAt + interval - now，下限 0）。
   * 自 pacing（回调后才排）+ poke 重排共用，保爆发态相邻帧≥100ms（严格≤10fps），心跳态 poke 立即截帧。
   */
  private fun scheduleNext() {
    val captureHandler = handler ?: return
    if (!running || !gateOpen || !foreground) {
      return
    }
    val delay = (lastCaptureAt + currentInterval() - SystemClock.uptimeMillis()).coerceAtLeast(0L)
    captureHandler.removeCallbacks(captureTick)
    captureHandler.postDelayed(captureTick, delay)
  }

  /** stop 释放（截屏线程）：在途拷贝未落地则重探等待，落地后回收 bitmap、quit 线程（防回收竞态） */
  private fun drainAndRelease() {
    if (copyInFlight) {
      handler?.postDelayed({ drainAndRelease() }, RemoteConstants.CAPTURE_SHUTDOWN_POLL_MS)
      return
    }
    gateOpen = false
    bitmap.recycle()
    thread?.quitSafely()
    thread = null
    handler = null
    Log.i(RemoteConstants.LOG_TAG, "截屏管线已释放")
  }
}