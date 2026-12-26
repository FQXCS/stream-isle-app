/**
 * Expo 应用配置（M1 文档 §4.1：其余字段用默认，仅此处列出的关键项显式声明）。
 * 应用名 / 图标 / 包名均为占位（设计文档 §14.3 开放问题，M6 打包前评审定稿）。
 */
import type { ConfigPlugin } from '@expo/config-plugins';
import { withAndroidManifest } from '@expo/config-plugins';

// CJS .js 插件（expo 配置加载器只转译 app.config.ts 入口本身，require 的模块须为 js）。
// TV-m0 工程平移：plugins/ 留仓库根共享，import 路径指回上级目录
import withStreamIsleNetwork from '../plugins/withStreamIsleNetwork.js';
import withPdfAssets from '../plugins/withPdfAssets.js';
import withAliyunMaven from '../plugins/withAliyunMaven.js';
import withMedia3Version from '../plugins/withMedia3Version.js';
import withReleaseSigning from '../plugins/withReleaseSigning.js';
import withGradleJvmArgs from '../plugins/withGradleJvmArgs.js';

/**
 * 为 AndroidManifest 的 <application> 补 android:usesCleartextTraffic="true"。
 * M1 文档 §4.1 原本依赖 android.usesCleartextTraffic 配置字段，但 SDK 58 工具链已无任何
 * 内置插件应用该字段（manifest 模板也不含对应占位符），明文 http 服务器将连不上（§7 风险 3），
 * 故以本地 plugin 由 app.config.ts 驱动——重新 prebuild 自动恢复（§4.11 同款要求）。
 */
const withCleartextTraffic: ConfigPlugin = (config) =>
  withAndroidManifest(config, (cfg) => {
    const application = cfg.modResults.manifest.application?.[0];
    if (application?.$) {
      application.$['android:usesCleartextTraffic'] = 'true';
    }
    return cfg;
  });

/**
 * M2：MainActivity 方向落 fullSensor（播放页运行时锁横屏的前提）。
 * SDK 58 prebuild 对 android.screenOrientation: "all" 不再映射 fullSensor（重放后落
 * portrait，M5 第 1 步实测），故以 manifest plugin 显式保证——重新 prebuild 自动恢复。
 */
const withFullSensorOrientation: ConfigPlugin = (config) =>
  withAndroidManifest(config, (cfg) => {
    const application = cfg.modResults.manifest.application?.[0];
    const activity = application?.activity?.[0];
    if (activity?.$) {
      activity.$['android:screenOrientation'] = 'fullSensor';
    }
    return cfg;
  });

export default {
  expo: {
    // 应用名（启动器显示名）
    name: "Stream Isle",
    slug: "stream-isle-mobile",
    // 认证头 Version 字段取值来源：expo-constants nativeApplicationVersion
    version: "1.3.1",
    orientation: "portrait", // 播放页横屏由 Player 页运行时锁定（M2）
    icon: "./assets/icon.png",
    userInterfaceStyle: "automatic", // 亮色默认由 settingsStore.themeMode 决定；系统方案跟随时需 automatic
    // 说明：M1 文档 §4.1 要求 newArchEnabled: false（RN 0.76 时代第三方原生模块兼容性优先），
    // 但本工程按文档「SDK 52+ 以 npx expo install 配套为准」落在 SDK 58 / RN 0.88，
    // RN 0.80+ 已移除旧架构（旧架构开关不再存在），该字段已无意义，故不写。
    // 第三方原生模块当前版本均已支持新架构（音频引擎已由 track-player v4 迁至 @rntp/player v5，
    // v4 官方标注不支持新架构且无修复计划，v5 为新架构重写版）。
    android: {
      package: "com.streamisle.mobile", // 包名随应用名一并在 M1 §8.2 评审确认
      // 发版递增（覆盖安装依赖单调递增；与 app version 同步在发版前手动 bump）
      versionCode: 13,
      // minSdkVersion: 26 的实际生效见 plugins 内 expo-build-properties（SDK 58 该配置字段
      // 不进 gradle 体系，裸配置经构建日志验证落的是版本目录默认 24）
      usesCleartextTraffic: true, // 字段保留作意图声明；SDK 58 实际生效靠上方 withCleartextTraffic 插件
      // M2：播放页需运行时锁横屏（expo-screen-orientation），manifest activity 须为 fullSensor
      // （expo "all" 的映射值）；竖屏浏览基准由各页面行为保证
      screenOrientation: "all",
      permissions: [
        "INTERNET",
        "ACCESS_NETWORK_STATE",
        // M5（M5 文档 §4.9）：Android 13+ 通知栏/锁屏媒体控制可见性
        "POST_NOTIFICATIONS",
        // M5（M5 文档 §4.14）：电池优化白名单引导直达弹窗
        "REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
        // 应用内更新：拉起系统安装器安装下载的 APK（Android 8+ 受「安装未知应用」管控，首次由系统引导授权）
        "REQUEST_INSTALL_PACKAGES",
      ],
      adaptiveIcon: {
        backgroundColor: "#FFFFFF",
        foregroundImage: "./assets/android-icon-foreground.png",
        backgroundImage: "./assets/android-icon-background.png",
        monochromeImage: "./assets/android-icon-monochrome.png",
      },
      predictiveBackGestureEnabled: false,
    },
    web: {
      favicon: "./assets/favicon.png",
    },
    plugins: [
      withCleartextTraffic, // 明文 http 支持（见函数注释）
      withFullSensorOrientation, // M2 播放页运行时锁横屏前提（见函数注释）
      // M1 classic module（TLS 白名单/probe）装配：拷 Kotlin 源 + MainApplication 幂等补丁
      // （prebuild 整目录重建 android/，手写源必须由 plugin 驱动恢复，M5 里程碑重放实测）
      withStreamIsleNetwork,
      // M7 PDF 阅读器静态资产（pdf.js + reader.html）拷入 android assets（同款恢复机制）
      withPdfAssets,
      // 国内 Maven 镜像（阿里云优先、Central 兜底）：prebuild 重建 android/ 后自动恢复
      withAliyunMaven,
      // M8 音画同步延时：media3 1.12.0-beta01 覆盖（timeOffsetUs 外挂字幕偏移；稳定版回切待办见 docs/todo/media3-稳定版回切.md）
      withMedia3Version,
      // Release 正式签名：注入 release signingConfig 读 CI keystore 环境变量，
      // 构建期回退 debug（本地无 keystore 不影响调试），避免发出 debug 证书签名的分发包
      withReleaseSigning,
      // R3 遥控模块合入后 :app:mergeExtDexDebug 在模板默认 2048m 堆下 OOM（CI 实测），
      // prebuild 重建 android/ 会覆盖手改的 gradle.properties，故由 plugin 抬高 daemon 堆
      withGradleJvmArgs,
      // minSdk 显式落 26（设计文档文档属性表 Android 8+ / M1 §4.1）：SDK 58 版本目录默认 24，
      // 必须经 expo-build-properties 写 gradle.properties 的 android.minSdkVersion=26
      ["expo-build-properties", { android: { minSdkVersion: 26 } }],
      ["react-native-video", { enableAndroidPictureInPicture: true }], // 播放页画中画（manifest supportsPictureInPicture）
      // M2：横屏锁定（Android 生效靠上方 screenOrientation: "all" → fullSensor；本 plugin 配置 iOS Info.plist）
      "expo-screen-orientation",
      // 开屏（原生层，Android 全版本只有「纯色底 + 屏幕正中徽标」）：生成 Theme.App.SplashScreen
      //（core-splashscreen）、各密度徽标与亮/暗底色，并在 MainActivity 注册 SplashScreenManager。
      // 配置只能以数组形式传参：SDK 58 工具链对字符串形式的插件传入 undefined，而本插件入口遇空参
      // 直接原样返回（不读顶层 splash 字段），实测写 "expo-splash-screen" 不生效。
      // 底色与主题 token 的 bg 同值（src/constant/theme.ts LIGHT_TOKENS.bg / DARK_TOKENS.bg，暗色经
      // values-night 跟随系统），JS 首帧按同色同位接管并播放入场动效（src/component/BootSplash.tsx）；
      // imageWidth 须与 src/constant/splash.ts 的 SPLASH_LOGO_SIZE 同步（本文件无法 import src/）。
      [
        "expo-splash-screen",
        {
          image: "./assets/splash-icon.png",
          imageWidth: 168,
          backgroundColor: "#F5F7F8",
          dark: { backgroundColor: "#0A1418" },
        },
      ],
      // M5：保存到系统相册的写权限声明（M5 文档 §4.9/§4.14）
      ["expo-media-library", { savePhotosPermission: "保存照片到相册" }],
      // 镜像遥控 R1：扫码配对相机（仅 CAMERA；recordAudioAndroid:false 关掉插件默认注入的
      // RECORD_AUDIO——本任务仅 QR 扫码不需麦克风，避免多余敏感权限；遥控设计 §9）
      ["expo-camera", { recordAudioAndroid: false }],
      // M6：离线下载 SQLite（下载快照 + 离线进度队列表，M6 文档 §3.3/§4.4.1）
      "expo-sqlite",
      // 注意：M1 文档 §4.1 的 plugins 清单含 "react-native-track-player"（自动注入前台 Service），
      // 但 track-player v4 / @rntp/player v5 包内均不存在 Expo config plugin（无 app.plugin.js），
      // prebuild 无法解析该条目，故不写。
      // M5 落地核实（M5 §4.9）+ v5 迁移复核：@rntp/player 库自带 AndroidManifest 已声明
      // TrackPlayerPlaybackService（foregroundServiceType="mediaPlayback"，Media3 MediaLibraryService）
      // + FOREGROUND_SERVICE(_MEDIA_PLAYBACK)/WAKE_LOCK 权限，gradle manifest merger 构建期合入
      // app 清单，无需本地 plugin 重复声明（见 docs/decision/实施决策记录.md M5 决策）。
    ],
  },
} as const;
