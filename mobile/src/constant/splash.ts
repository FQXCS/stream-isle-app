/**
 * 开屏常量（「入岛」方案；原生层由 app.config.ts 的 expo-splash-screen 插件生成）。
 * 原生静态帧在 Android 全版本只有「纯色底 + 屏幕正中徽标」，JS 首帧须与其同色同位接管，
 * 否则原生帧淡出时徽标会跳动：SPLASH_LOGO_SIZE 与插件配置的 imageWidth 同值，底色即主题 token 的 bg。
 */

/** 徽标边长（dp）。须与 app.config.ts 中 expo-splash-screen 的 imageWidth 同步（该文件无法 import src/） */
export const SPLASH_LOGO_SIZE = 168;

/** 字标字号 */
export const SPLASH_WORDMARK_FONT_SIZE = 22;

/** 字标字距 */
export const SPLASH_WORDMARK_LETTER_SPACING = 0.2;

/** 徽标底边到字标的间距 */
export const SPLASH_WORDMARK_GAP = 26;

/** 徽标底边到水纹组顶部的间距 */
export const SPLASH_WAVES_GAP = 128;

/** 水纹组 viewBox 宽度（坐标单位）：横向铺满屏宽 */
export const SPLASH_WAVES_VIEWBOX_WIDTH = 390;

/** 水纹组高度（dp，同时是 viewBox 高度） */
export const SPLASH_WAVES_HEIGHT = 150;

/** 入场动效位移（dp）：徽标上浮 / 字标上浮 */
export const SPLASH_LOGO_LIFT = 18;
export const SPLASH_WORDMARK_LIFT = 10;

/** 开屏层 elevation：须压在导航栈卡片（react-native-screens 带 elevation）之上 */
export const SPLASH_LAYER_ELEVATION = 8;

/** 单道水纹的矢量与描边参数（坐标系见 SPLASH_WAVES_VIEWBOX_WIDTH / SPLASH_WAVES_HEIGHT） */
export interface SplashWaveDefinition {
  /** 路径数据（两段三次贝塞尔，x 两端略出血以免圆头露在屏边） */
  d: string;
  /** 描边色（与应用图标内的水纹同色） */
  color: string;
  /** 描边宽度 */
  strokeWidth: number;
  /**
   * 路径长度：真实长度的数值积分值向上取整。描边生长动画以它为虚线周期与初始偏移——
   * 周期不小于真实长度，生长完成前末端的圆头才会完全收起
   */
  length: number;
}

/** 三道水纹（自上而下：蓝 / 青 / 靛），两端由渐变淡出 */
export const SPLASH_WAVE_LIST: readonly SplashWaveDefinition[] = [
  { d: 'M -10 44 C 70 24, 150 64, 195 44 S 320 24, 400 44', color: '#0EA5E9', strokeWidth: 7, length: 415 },
  { d: 'M -10 84 C 70 66, 150 104, 195 84 S 320 66, 400 84', color: '#67E8F9', strokeWidth: 5, length: 414 },
  { d: 'M -10 120 C 70 104, 150 138, 195 120 S 320 104, 400 120', color: '#A5B4FC', strokeWidth: 4, length: 414 },
];

/** 水纹两端的不透明度过渡点（0～1）：此前 / 此后透明度线性淡出到 0 */
export const SPLASH_WAVE_FADE_STOP = 0.2;

/**
 * 动效时间轴（毫秒）。入场以隐藏原生帧并开始淡出的时刻为 t=0；
 * 原生淡出期间 JS 帧必须保持静止——原生徽标仍在放大淡出，提前上浮会与 JS 徽标错位成重影。
 */
export const SPLASH_TIMING = {
  /** 原生开屏淡出时长：经 SplashScreen.setOptions 设定（默认 400ms，压短以收紧衔接） */
  nativeFadeOut: 300,
  /** 徽标上浮：起始延迟 / 时长（延迟留出原生淡出加系统交接的余量） */
  logoLiftDelay: 550,
  logoLiftDuration: 500,
  /** 字标淡入上浮：起始延迟 / 时长 */
  wordmarkDelay: 700,
  wordmarkDuration: 450,
  /** 水纹生长：首道起始延迟 / 相邻错开 / 单道时长 */
  waveDelay: 850,
  waveStagger: 80,
  waveDuration: 420,
  /** 开屏层淡出时长（引导就绪且入场完成后） */
  fadeOut: 300,
} as const;

/** 入场动效总时长：最后结束的一段动画（末道水纹）的完成时刻 */
export const SPLASH_ENTER_DURATION =
  SPLASH_TIMING.waveDelay + (SPLASH_WAVE_LIST.length - 1) * SPLASH_TIMING.waveStagger + SPLASH_TIMING.waveDuration;
