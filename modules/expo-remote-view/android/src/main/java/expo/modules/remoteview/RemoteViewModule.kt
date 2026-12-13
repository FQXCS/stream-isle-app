package expo.modules.remoteview

import android.content.res.Resources
import android.util.Log
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * 镜像遥控手机端原生模块入口（遥控设计 §6.2 / plan §4.4 契约）。
 * connect/disconnect/sendCommand/isConnected/getConnection 五方法 + onConnected/onDisconnected 两事件；
 * MirrorView 注册为原生视图（requireNativeViewManager('ExpoRemoteView')）。
 * 客户端单例持有（OnCreate 建、OnDestroy 断），连接生命周期独立于视图挂载（D13）；
 * 前台检测选型：Module DSL OnActivityEntersForeground/Background（RN host onResume/onPause 驱动，
 * 单 Activity 应用等价 ProcessLifecycleOwner 语义，零额外依赖；报告注明）。
 */
class RemoteViewModule : Module() {
  /** TCP 客户端单例（视图经 registry 取同实例共享连接） */
  @Volatile
  var client: RemoteTcpClient? = null
    private set

  override fun definition() = ModuleDefinition {
    Name("ExpoRemoteView")

    Events(
      RemoteViewConstants.EVENT_CONNECTED,
      RemoteViewConstants.EVENT_DISCONNECTED,
      RemoteViewConstants.EVENT_STATE
    )

    OnCreate {
      client = RemoteTcpClient { name, payload -> sendEvent(name, payload) }
    }

    OnDestroy {
      // 销毁不发 bye（notifyPeer=false）：MODULE_DESTROY 同步派发线程不控（常见主线程），
      // 避主线程网络 IO；TV 侧 EOF 即移除客户端（审查 Important 修复）
      client?.disconnect("模块销毁", false)
      client?.shutdown()
      client = null
    }

    OnActivityEntersForeground {
      client?.setAppForeground(true)
    }

    OnActivityEntersBackground {
      client?.setAppForeground(false)
    }

    AsyncFunction("connect") { host: String, port: Int, token: String, deviceName: String, promise: Promise ->
      val instance = client
      if (instance == null) {
        promise.reject(CodedException("模块未就绪"))
        return@AsyncFunction
      }
      // hello.clientW/clientH 取手机窗口尺寸（主线程 decorView，latch 桥接照 host start 先例）
      var clientW = 0
      var clientH = 0
      val activity = appContext.activityProvider?.currentActivity
      if (activity != null) {
        val size = IntArray(2)
        val latch = CountDownLatch(1)
        activity.runOnUiThread {
          val decorView = activity.window.decorView
          size[0] = decorView.width
          size[1] = decorView.height
          latch.countDown()
        }
        // await 之后读（latch happens-before 保 UI 线程写入可见）
        latch.await(RemoteViewConstants.UI_WAIT_TIMEOUT_MS, TimeUnit.MILLISECONDS)
        clientW = size[0]
        clientH = size[1]
      }
      if (clientW <= 0 || clientH <= 0) {
        // 兜底：无 Activity / 未布局时取系统显示尺寸（hello 载荷仅信息性，TV 侧不消费）
        val metrics = Resources.getSystem().displayMetrics
        clientW = metrics.widthPixels
        clientH = metrics.heightPixels
      }
      instance.connect(host, port, token, deviceName, clientW, clientH, promise)
    }

    AsyncFunction("disconnect") { promise: Promise ->
      client?.disconnect("主动断开")
      promise.resolve(null)
    }

    AsyncFunction("sendCommand") { json: String, promise: Promise ->
      // 即发即忘（JS 契约 void）；未连接静默忽略，写失败原生断开收口
      client?.sendCommand(json)
      promise.resolve(null)
    }

    // 同步口径（JS 契约 boolean / 对象直返）：轻量 volatile 读，JS 线程执行无阻塞
    Function("isConnected") {
      client?.isConnected() ?: false
    }

    Function("getConnection") {
      client?.getConnection()
    }

    View(MirrorView::class) {
      OnViewDestroys { view: MirrorView ->
        view.release()
        Log.d(RemoteViewConstants.LOG_TAG, "镜像视图销毁，解码资源释放")
      }
    }
  }
}
