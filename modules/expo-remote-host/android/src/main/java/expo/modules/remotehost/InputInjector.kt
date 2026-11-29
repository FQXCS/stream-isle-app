package expo.modules.remotehost

import android.app.Activity
import android.app.Application
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import android.util.Log
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.View

/**
 * 触摸/按键注入器（遥控设计 §6.1 / D4/D5）：手机镜像遥控的 TV 侧输入执行器。
 * - tap：归一化坐标 × decorView 像素宽高 → MotionEvent DOWN/UP 成对 → decorView.dispatchTouchEvent（TvPressable onPress 直达）。
 * - swipe：dir → KEYCODE_DPAD_UP/DOWN/LEFT/RIGHT → KeyEvent DOWN/UP → decorView.dispatchKeyEvent，
 *   并补齐原生焦点搜索（见下 REMOTE-S5 口径）。
 * - back：KEYCODE_BACK DOWN/UP → dispatchKeyEvent（与物理遥控返回同路径 BackHandler）。
 * 注入自身窗口不需要 INJECT_EVENTS 权限（D4，该权限仅约束注入他应用）。
 * 全部注入经主线程 Handler 串行收口：多客户端读线程并发 post，主线程依次执行，
 * last-write-wins 天然不崩（Review Focus 4）。坐标基准 = decorView 实时像素尺寸（与 welcome tvW/tvH 同源）。
 *
 * decorView 引用随 Activity 生命周期刷新（R1-BUG1）：TV Activity 重建（back 退出后重开，服务进程存活）
 * 时旧 decorView 已 detach，注入会静默派发到死视图；onActivityResumed 重取引用（照 PixelCopyCapture
 * 前台恢复重取 window 同构口径），注入任务均在主线程执行，读到最新引用无需额外同步。
 * REMOTE-S5 焦点导航口径：直达 decorView.dispatchKeyEvent 跳过 ViewRootImpl.processKeyEvent 的
 * performFocusNavigation（DPAD 焦点移动实际由 ViewRootImpl 在 ACTION_DOWN 未消费时经 focusSearch+requestFocus 完成，
 * 非 decorView 自身）。故 swipe 在 DOWN 未消费时用公开焦点搜索 API（findFocus/focusSearch/requestFocus）补齐焦点移动，
 * 与 adb input 经 InputDispatcher 的原生路径等效；onHWKeyEvent（TvKeyLayer seek）仍由 dispatchKeyEvent 传播触达。
 * @param application 注册 ActivityLifecycleCallbacks 用（Activity 重建恢复时重取 decorView）
 * @param decorView 初始注入目标视图（start 时主线程取 activity.window.decorView；生命周期回调刷新）
 */
class InputInjector(
  private val application: Application,
  @Volatile private var decorView: View
) {
  /** 主线程 Handler：注入串行收口（读线程并发 post，主线程依次执行） */
  private val mainHandler = Handler(Looper.getMainLooper())

  /** 生命周期回调（object 表达式非 inner class；系统在主线程调用）：Activity 重建恢复时重取 decorView */
  private val lifecycleCallbacks = object : Application.ActivityLifecycleCallbacks {
    override fun onActivityResumed(activity: Activity) {
      // 主线程重取：Resumed 时新窗口已就绪；注入任务经 mainHandler 落主线程，读到最新引用（volatile 保可见）
      decorView = activity.window.decorView
      Log.i(RemoteConstants.LOG_TAG, "注入器重取 decorView（Activity 恢复）")
    }

    override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}
    override fun onActivityStarted(activity: Activity) {}
    override fun onActivityPaused(activity: Activity) {}
    override fun onActivityStopped(activity: Activity) {}
    override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}
    override fun onActivityDestroyed(activity: Activity) {}
  }

  init {
    // 构造即注册（Module start 建、stop 经 release 注销）；与 PixelCopyCapture 各自持回调互不影响
    application.registerActivityLifecycleCallbacks(lifecycleCallbacks)
  }

  /** 注销生命周期回调（Module stop 时调用，防服务停止后残留引用） */
  fun release() {
    application.unregisterActivityLifecycleCallbacks(lifecycleCallbacks)
  }

  /**
   * 点按注入：归一化坐标 (x,y)∈[0,1] × decorView 宽高 → MotionEvent DOWN/UP 成对 dispatchTouchEvent。
   * @param x 归一化横坐标（越界钳制到 [0,1]）
   * @param y 归一化纵坐标（越界钳制到 [0,1]）
   */
  fun tap(x: Float, y: Float) {
    val nx = x.coerceIn(0f, 1f)
    val ny = y.coerceIn(0f, 1f)
    mainHandler.post {
      // 任务执行时读最新 decorView（Activity 重建后生命周期回调已刷新引用）
      val current = decorView
      val width = current.width
      val height = current.height
      if (width <= 0 || height <= 0) {
        Log.w(RemoteConstants.LOG_TAG, "tap 注入跳过：decorView 尺寸非法 ${width}x$height")
        return@post
      }
      val xPx = nx * width
      val yPx = ny * height
      val downTime = SystemClock.uptimeMillis()
      // metaState=0（无修饰键）；DOWN/UP 同 downTime 成对，UP 取当前时刻
      val down = MotionEvent.obtain(downTime, downTime, MotionEvent.ACTION_DOWN, xPx, yPx, 0)
      val up = MotionEvent.obtain(downTime, SystemClock.uptimeMillis(), MotionEvent.ACTION_UP, xPx, yPx, 0)
      try {
        current.dispatchTouchEvent(down)
        current.dispatchTouchEvent(up)
      } finally {
        down.recycle()
        up.recycle()
      }
      Log.i(RemoteConstants.LOG_TAG, "tap 注入：归一化($nx,$ny) → 像素($xPx,$yPx)")
    }
  }

  /**
   * 滑动注入：dir → D-pad 方向键 KeyEvent DOWN/UP → dispatchKeyEvent + 原生焦点搜索补齐（REMOTE-S5）。
   * @param dir 方向（up/down/left/right，RemoteConstants.SWIPE_DIR_*）；未知方向忽略并告警
   */
  fun swipe(dir: String) {
    val keyCode = when (dir) {
      RemoteConstants.SWIPE_DIR_UP -> KeyEvent.KEYCODE_DPAD_UP
      RemoteConstants.SWIPE_DIR_DOWN -> KeyEvent.KEYCODE_DPAD_DOWN
      RemoteConstants.SWIPE_DIR_LEFT -> KeyEvent.KEYCODE_DPAD_LEFT
      RemoteConstants.SWIPE_DIR_RIGHT -> KeyEvent.KEYCODE_DPAD_RIGHT
      else -> {
        Log.w(RemoteConstants.LOG_TAG, "swipe 注入忽略：未知方向 $dir")
        return
      }
    }
    mainHandler.post { dispatchKey(keyCode, focusDirectionOf(keyCode), "swipe($dir)") }
  }

  /** 返回注入：KEYCODE_BACK DOWN/UP → dispatchKeyEvent（与物理遥控返回同路径 BackHandler 层级，无焦点导航） */
  fun back() {
    mainHandler.post { dispatchKey(KeyEvent.KEYCODE_BACK, null, "back") }
  }

  /**
   * 主线程派发一对 KeyEvent（DOWN/UP 同 downTime 成对）。
   * DOWN 经 decorView.dispatchKeyEvent 传播（触达 fork ReactRootView.onHWKeyEvent 与子视图消费）；
   * 若为方向键且 DOWN 未被消费，补齐 ViewRootImpl.performFocusNavigation 的焦点移动（REMOTE-S5）；
   * UP 触发 onHWKeyEvent（TvKeyLayer 松手提交）与聚焦项 click。
   * @param keyCode Android 键码
   * @param focusDirection 焦点搜索方向（View.FOCUS_*；null 表示非导航键，如 back）
   * @param label 日志标识（swipe/back）
   */
  private fun dispatchKey(keyCode: Int, focusDirection: Int?, label: String) {
    val downTime = SystemClock.uptimeMillis()
    // repeat=0（非长按连发）；DOWN/UP 同 downTime 成对
    val down = KeyEvent(downTime, downTime, KeyEvent.ACTION_DOWN, keyCode, 0)
    val up = KeyEvent(downTime, SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, keyCode, 0)
    val handled = decorView.dispatchKeyEvent(down)
    // 焦点导航仅在 ACTION_DOWN 未消费时发生（ViewRootImpl.processKeyEvent 口径）；直达注入须自行补齐
    if (focusDirection != null && !handled) {
      val focused = decorView.findFocus()
      val next = focused?.focusSearch(focusDirection)
      if (next != null && next !== focused) {
        next.requestFocus(focusDirection)
      }
    }
    decorView.dispatchKeyEvent(up)
    Log.i(RemoteConstants.LOG_TAG, "key 注入：$label（keyCode=$keyCode）")
  }

  /** D-pad 方向键 → 焦点搜索方向（View.FOCUS_*；非方向键返回 null） */
  private fun focusDirectionOf(keyCode: Int): Int? {
    return when (keyCode) {
      KeyEvent.KEYCODE_DPAD_UP -> View.FOCUS_UP
      KeyEvent.KEYCODE_DPAD_DOWN -> View.FOCUS_DOWN
      KeyEvent.KEYCODE_DPAD_LEFT -> View.FOCUS_LEFT
      KeyEvent.KEYCODE_DPAD_RIGHT -> View.FOCUS_RIGHT
      else -> null
    }
  }
}
