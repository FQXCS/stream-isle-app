package expo.modules.remotehost

import android.app.Application
import android.util.Log
import android.view.View
import android.view.Window
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * 遥控被控端原生模块入口（遥控设计 §6.1 / plan §4.3 契约）。
 * start/stop 管理 TCP 服务与截屏管线生命周期；broadcast/poke/setPlaybackActive 供 JS 编排器调用（Task 5 接线）；
 * 三事件 onClientConnected/onClientDisconnected/onCommand 由服务端经 sendEvent 发出。
 * 截屏循环（Task 3）已接线 PixelCopyCapture（D13/D14）；触摸/按键注入（Task 4）已接线 InputInjector（D4/D5）。
 */
class RemoteHostModule : Module() {
  /** TCP 服务实例（未启动为 null；AsyncFunction 均在 modulesQueue 串行，volatile 保跨线程可见） */
  @Volatile
  private var server: RemoteTcpServer? = null

  /** 截屏管线实例（随 start 建、stop 释放；与 server 同生命周期） */
  @Volatile
  private var capture: PixelCopyCapture? = null

  /** 注入器实例（随 start 建、stop 注销生命周期回调；Module 持引用以便 release） */
  @Volatile
  private var injector: InputInjector? = null

  override fun definition() = ModuleDefinition {
    Name("ExpoRemoteHost")

    Events(
      RemoteConstants.EVENT_CLIENT_CONNECTED,
      RemoteConstants.EVENT_CLIENT_DISCONNECTED,
      RemoteConstants.EVENT_COMMAND
    )

    AsyncFunction("start") { port: Int, token: String, promise: Promise ->
      try {
        if (token.isEmpty()) {
          promise.reject(CodedException("token 不能为空"))
          return@AsyncFunction
        }
        val existing = server
        // 幂等口径：同端口同 token 已在运行 → 无操作；参数不同 → 先停再起
        if (existing != null && existing.isRunningFor(port, token)) {
          Log.i(RemoteConstants.LOG_TAG, "start 幂等命中：服务已在运行（端口=$port）")
          promise.resolve(null)
          return@AsyncFunction
        }
        capture?.stop()
        capture = null
        existing?.stop()
        // 旧注入器注销生命周期回调（参数不同重建时防残留引用）
        injector?.release()
        injector = null
        val activity = appContext.activityProvider?.currentActivity
        if (activity == null) {
          promise.reject(CodedException("无当前 Activity"))
          return@AsyncFunction
        }
        // tvW/tvH 与 window/decorView 引用须主线程取；AsyncFunction 跑后台 modulesQueue，latch 桥接等待
        val size = IntArray(2)
        var window: Window? = null
        var decor: View? = null
        val latch = CountDownLatch(1)
        activity.runOnUiThread {
          val decorView = activity.window.decorView
          size[0] = decorView.width
          size[1] = decorView.height
          window = activity.window
          decor = decorView
          latch.countDown()
        }
        // window/decor 须在 await 之后读（latch 建立 happens-before，保 UI 线程写入可见；先读会竞态见 null）
        val awaited = latch.await(RemoteConstants.UI_WAIT_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        val win = window
        val decorView = decor
        if (!awaited || size[0] <= 0 || size[1] <= 0 || win == null || decorView == null) {
          promise.reject(CodedException("获取 TV 窗口尺寸失败"))
          return@AsyncFunction
        }
        // application 供截屏/注入器注册 ActivityLifecycleCallbacks（前台恢复重取引用 / R1-BUG1 重建刷新）
        val application = appContext.applicationContext as Application
        // 注入器（Task 4）：decorView 直达 dispatchTouchEvent/dispatchKeyEvent，与 welcome tvW/tvH 同源；
        // application 供生命周期回调（Activity 重建恢复时重取 decorView，R1-BUG1）
        val newInjector = InputInjector(application, decorView)
        val newServer = RemoteTcpServer({ name, payload -> sendEvent(name, payload) }, size[0], size[1], newInjector)
        // 截屏管线：frameSink 接 server 0x02 fanout；活跃门控回调接 capture（D13），start 前注入不漏事件
        val newCapture = PixelCopyCapture(win, application) { jpeg ->
          newServer.broadcastFrame(RemoteConstants.FRAME_TYPE_JPEG, jpeg)
        }
        newServer.activeGateListener = { hasActive -> newCapture.onActiveGateChanged(hasActive) }
        newCapture.start()
        newServer.start(port, token)
        server = newServer
        capture = newCapture
        injector = newInjector
        promise.resolve(null)
      } catch (e: Exception) {
        promise.reject(CodedException(e.message ?: "遥控服务启动失败"))
      }
    }

    AsyncFunction("stop") { promise: Promise ->
      capture?.stop()
      capture = null
      server?.stop()
      server = null
      injector?.release()
      injector = null
      promise.resolve(null)
    }

    AsyncFunction("broadcast") { json: String, promise: Promise ->
      server?.broadcast(json)
      promise.resolve(null)
    }

    AsyncFunction("poke") { promise: Promise ->
      // D14 爆发触发：接线截屏管线（立即截帧 + 500ms 爆发窗口衰减）
      capture?.poke()
      promise.resolve(null)
    }

    AsyncFunction("setPlaybackActive") { active: Boolean, promise: Promise ->
      // D11 播放态帧率上限：接线截屏管线（降 2fps 上限）
      capture?.setPlaybackActive(active)
      promise.resolve(null)
    }

    AsyncFunction("kickClient") { clientId: String, promise: Promise ->
      // 幂等：不在线无操作
      server?.kick(clientId)
      promise.resolve(null)
    }

    AsyncFunction("getClients") { promise: Promise ->
      promise.resolve(server?.clients() ?: emptyList<Map<String, String>>())
    }
  }
}