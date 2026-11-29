package expo.modules.remoteview

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.util.Log
import android.util.TypedValue
import android.view.MotionEvent
import android.view.ViewConfiguration
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.views.ExpoView
import org.json.JSONObject
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.abs
import kotlin.math.hypot

/**
 * 镜像视图（遥控设计 §6.2 / plan §4.4）：0x02 JPEG 帧原生解码渲染 + 触摸手势分类直发 + 活跃态上报。
 * 帧路径：client.frameListener（读线程）→ 单槽丢旧保新 → 独立解码线程 BitmapFactory → 主线程换帧 invalidate
 * → onDraw 按内容区缩放绘制；全程不过 JS 桥（D1）。16:9 letterbox 居中，黑边不映射触摸（设计 §6.1）。
 * 【Fix 2 根因修复】内容区不缓存尺寸状态：draw/触摸均按当前 Yoga 布局 bounds（width/height）实时计算。
 * 旧实现 onSizeChanged 缓存内容区 + ImageView LayoutParams 驱动，setLayoutParams 触发的 requestLayout
 * 进入 Android measure 链后水平 LinearLayout 按子视图宽回测，旋转后宽度停留竖屏值（Task 7 实测 1078×606）；
 * 现无子视图 / 无 LayoutParams / 无 requestLayout，旋转重布局后绘制与触摸天然同步。
 * 手势：tap = 位移 < touchSlop 且 < 300ms（归一化坐标钳制 [0,1]，Task 4 deferred 口径：恒发有效值）；
 * swipe = 位移 ≥ 24dp 取主方向；非法触摸（NaN/越界/黑边起点）丢弃。
 * 活跃态：attach/detach → client.setViewAttached（App 前后台由 Module 事件维护），D13 截屏门控。
 */
class MirrorView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  /** 当前上屏帧（主线程独占换帧/回收/绘制） */
  private var bitmap: Bitmap? = null

  /** 缩放绘制画笔（双线性过滤，1280x720 → 内容区放大画质） */
  private val paint = Paint(Paint.FILTER_BITMAP_FLAG)

  /** 解码线程（独立于读线程与主线程，丢旧保新） */
  private val decodeThread = HandlerThread(RemoteViewConstants.DECODE_THREAD_NAME).apply { start() }

  /** 解码线程 Handler */
  private val decodeHandler = Handler(decodeThread.looper)

  /** 主线程 Handler（bitmap 上屏） */
  private val mainHandler = Handler(Looper.getMainLooper())

  /** 待解码帧单槽（新帧覆盖旧帧 = 丢旧保新，镜像语义无需保序） */
  private val pendingFrame = AtomicReference<ByteArray?>(null)

  /** 解码任务在途标记（CAS 保单解码循环） */
  private val decodeScheduled = AtomicBoolean(false)

  /** tap 位移阈值（系统 touchSlop，禁魔法数字） */
  private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop

  /** swipe 最小位移（24dp → px） */
  private val swipeMinPx = TypedValue.applyDimension(
    TypedValue.COMPLEX_UNIT_DIP,
    RemoteViewConstants.SWIPE_MIN_DISTANCE_DP.toFloat(),
    resources.displayMetrics
  )

  /** 当前跟踪指针 id（多指仅取首指） */
  private var activePointerId = RemoteViewConstants.INVALID_POINTER_ID

  /** DOWN 横坐标（px，tap 定位基准） */
  private var downX = 0f

  /** DOWN 纵坐标（px） */
  private var downY = 0f

  /** DOWN 时刻（eventTime 口径，tap 时长判定） */
  private var downTime = 0L

  /** DOWN 是否落在内容区（黑边起点手势整体丢弃） */
  private var downInside = false

  /** 上次日志 bounds 宽（旋转/重布局诊断日志去重，仅 bounds 变化时输出） */
  private var lastBoundsW = 0

  /** 上次日志 bounds 高 */
  private var lastBoundsH = 0

  init {
    // ViewGroup 默认跳过 onDraw，自绘须显式开启
    setWillNotDraw(false)
  }

  /**
   * 内容区（16:9 letterbox 居中）：按当前布局 bounds 实时计算，不缓存（旋转免疫，见类注）。
   * @return 内容区矩形；未布局（宽/高 ≤0）返回 null
   */
  private fun contentRect(): RectF? {
    val wf = width.toFloat()
    val hf = height.toFloat()
    if (wf <= 0 || hf <= 0) {
      return null
    }
    val ratio = RemoteViewConstants.ASPECT_WIDTH.toFloat() / RemoteViewConstants.ASPECT_HEIGHT
    // 宽超出比例 → 以高定宽（左右黑边）；否则以宽定高（上下黑边）
    val cw = if (wf / hf > ratio) hf * ratio else wf
    val ch = cw / ratio
    return RectF((wf - cw) / 2, (hf - ch) / 2, (wf + cw) / 2, (hf + ch) / 2)
  }

  /** 自绘：黑边底色 + 当前帧缩放至内容区（bounds 实时取值，旋转后首帧即正确） */
  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    canvas.drawColor(Color.BLACK)
    val rect = contentRect() ?: return
    // bounds 变化诊断日志（旋转重布局实证；不依赖 onSizeChanged/onLayout 回调时序）
    if (width != lastBoundsW || height != lastBoundsH) {
      lastBoundsW = width
      lastBoundsH = height
      Log.i(
        RemoteViewConstants.LOG_TAG,
        "MirrorView bounds 更新：${width}x${height}，内容区 ${rect.width().toInt()}x${rect.height().toInt()}（letterbox）"
      )
    }
    val bmp = bitmap ?: return
    canvas.drawBitmap(bmp, null, rect, paint)
  }

  /** 尺寸变化（含旋转）→ 重绘（内容区 draw 时实时重算，此处仅触发 invalidate） */
  override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
    super.onSizeChanged(w, h, oldw, oldh)
    invalidate()
  }

  /** 布局落地（RN Fabric 旋转重布局经 layout() 到达）→ 重绘兜底回调时序缺口 */
  override fun onLayout(changed: Boolean, l: Int, t: Int, r: Int, b: Int) {
    super.onLayout(changed, l, t, r, b)
    if (changed) {
      invalidate()
    }
  }

  /** 挂载：注册帧出口 + 活跃态置位（连接保持不受视图挂载影响，D13） */
  override fun onAttachedToWindow() {
    super.onAttachedToWindow()
    val client = client() ?: return
    client.frameListener = { bytes -> onJpegFrame(bytes) }
    client.setViewAttached(true)
  }

  /** 卸载：注销帧出口 + 活跃态清零 + 清在途帧（连接保持） */
  override fun onDetachedFromWindow() {
    val client = client()
    client?.frameListener = null
    client?.setViewAttached(false)
    pendingFrame.set(null)
    decodeHandler.removeCallbacksAndMessages(null)
    mainHandler.removeCallbacksAndMessages(null)
    super.onDetachedFromWindow()
  }

  /** 视图销毁（Module OnViewDestroys）：释放解码线程与 bitmap */
  fun release() {
    client()?.frameListener = null
    pendingFrame.set(null)
    decodeHandler.removeCallbacksAndMessages(null)
    mainHandler.removeCallbacksAndMessages(null)
    decodeThread.quitSafely()
    bitmap?.recycle()
    bitmap = null
  }

  /** 触摸分类入口：DOWN 记基准 / UP 分类直发 / CANCEL 复位；黑边与非法事件丢弃 */
  override fun onTouchEvent(event: MotionEvent): Boolean {
    when (event.actionMasked) {
      MotionEvent.ACTION_DOWN -> {
        activePointerId = event.getPointerId(0)
        downX = event.x
        downY = event.y
        downTime = event.eventTime
        // 内容区实时取值（与绘制同源，旋转后触摸映射同步）
        downInside = contentRect()?.contains(downX, downY) ?: false
      }
      MotionEvent.ACTION_UP -> {
        val index = event.findPointerIndex(activePointerId)
        if (index >= 0) {
          classifyAndSend(event.getX(index), event.getY(index), event.eventTime)
        }
        activePointerId = RemoteViewConstants.INVALID_POINTER_ID
      }
      MotionEvent.ACTION_CANCEL -> activePointerId = RemoteViewConstants.INVALID_POINTER_ID
      // MOVE / POINTER_DOWN / POINTER_UP：消费不处理（UP 时按首指位移分类）
    }
    return true
  }

  /**
   * UP 分类：tap（位移 < touchSlop 且 < 300ms）→ 归一化坐标钳制 [0,1]；
   * swipe（位移 ≥ 24dp）→ 主方向；其余（含超时小位移 / 中等位移）丢弃。
   * NaN / Infinite 坐标恒丢弃（Task 4 deferred：host 侧未守卫，客户端恒发有效值）。
   */
  private fun classifyAndSend(upX: Float, upY: Float, upTime: Long) {
    val rect = contentRect() ?: return
    if (!downInside) {
      return
    }
    val dx = upX - downX
    val dy = upY - downY
    if (dx.isNaN() || dy.isNaN() || dx.isInfinite() || dy.isInfinite()) {
      return
    }
    val distance = hypot(dx.toDouble(), dy.toDouble()).toFloat()
    val duration = upTime - downTime
    val client = client() ?: return
    if (distance < touchSlop && duration < RemoteViewConstants.TAP_MAX_DURATION_MS) {
      // 按内容区归一化（黑边不映射）；钳制兜底防浮点越界
      val nx = ((downX - rect.left) / rect.width()).coerceIn(RemoteViewConstants.NORM_MIN, RemoteViewConstants.NORM_MAX)
      val ny = ((downY - rect.top) / rect.height()).coerceIn(RemoteViewConstants.NORM_MIN, RemoteViewConstants.NORM_MAX)
      if (nx.isNaN() || ny.isNaN()) {
        return
      }
      client.sendCommand(tapJson(nx, ny))
    } else if (distance >= swipeMinPx) {
      // 主方向：水平/垂直位移较大者（相等取水平，确定性口径）
      val dir = if (abs(dx) >= abs(dy)) {
        if (dx > 0) RemoteViewConstants.SWIPE_DIR_RIGHT else RemoteViewConstants.SWIPE_DIR_LEFT
      } else {
        if (dy > 0) RemoteViewConstants.SWIPE_DIR_DOWN else RemoteViewConstants.SWIPE_DIR_UP
      }
      client.sendCommand(swipeJson(dir))
    }
  }

  /** JPEG 帧入口（读线程 invoke）：单槽覆盖 + CAS 调度解码 */
  private fun onJpegFrame(bytes: ByteArray) {
    pendingFrame.set(bytes)
    if (decodeScheduled.compareAndSet(false, true)) {
      decodeHandler.post { decodeLoop() }
    }
  }

  /** 解码循环（解码线程）：取槽解码 → 主线程换帧；槽空退出后重探防竞态漏帧 */
  private fun decodeLoop() {
    while (true) {
      val bytes = pendingFrame.getAndSet(null) ?: break
      val decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.size)
      if (decoded != null) {
        mainHandler.post {
          if (isAttachedToWindow) {
            // 主线程独占换帧：旧帧回收与绘制同线程，无竞态
            val old = bitmap
            bitmap = decoded
            old?.recycle()
            invalidate()
          } else {
            decoded.recycle()
          }
        }
      }
    }
    decodeScheduled.set(false)
    // 竞态兜底：清标志瞬间新帧可能已入槽但 CAS 失败（见标志 true 未调度）→ 再探一次
    if (pendingFrame.get() != null && decodeScheduled.compareAndSet(false, true)) {
      decodeHandler.post { decodeLoop() }
    }
  }

  /** 模块单例取客户端（视图与模块共享同一连接，registry 按类型查找） */
  private fun client(): RemoteTcpClient? = appContext.registry.getModule<RemoteViewModule>()?.client

  /** touch.tap 帧 JSON（归一化坐标） */
  private fun tapJson(x: Float, y: Float): String {
    return JSONObject()
      .put(RemoteViewConstants.FIELD_TYPE, RemoteViewConstants.MSG_TOUCH)
      .put(RemoteViewConstants.FIELD_KIND, RemoteViewConstants.TOUCH_KIND_TAP)
      .put(RemoteViewConstants.FIELD_X, x.toDouble())
      .put(RemoteViewConstants.FIELD_Y, y.toDouble())
      .toString()
  }

  /** touch.swipe 帧 JSON（主方向） */
  private fun swipeJson(dir: String): String {
    return JSONObject()
      .put(RemoteViewConstants.FIELD_TYPE, RemoteViewConstants.MSG_TOUCH)
      .put(RemoteViewConstants.FIELD_KIND, RemoteViewConstants.TOUCH_KIND_SWIPE)
      .put(RemoteViewConstants.FIELD_DIR, dir)
      .toString()
  }
}
