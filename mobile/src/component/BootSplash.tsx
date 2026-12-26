/**
 * 开屏覆盖层（「入岛」方案，尺寸与时间轴常量见 @/constant/splash）。
 * 链路：原生静态帧（纯色底 + 屏幕正中徽标）→ 徽标图加载完成后隐藏原生帧并以该时刻为 t=0 →
 * JS 帧同色同位接管 → 入场动效（徽标上浮、字标淡入、三道水纹自左向右生长）→
 * 引导就绪且入场完成后整层淡出，露出下方导航。
 * 本层由根组件挂载一次并保持到淡出结束：中途换挂载位置会丢失动画状态。
 */
import { useCallback, useEffect, useState } from 'react';
import * as SplashScreen from 'expo-splash-screen';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedProps,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { StyleSheet, useColorScheme } from 'react-native';
import Svg, { Defs, LinearGradient, Path, Stop, type PathProps } from 'react-native-svg';

import {
  SPLASH_ENTER_DURATION,
  SPLASH_LAYER_ELEVATION,
  SPLASH_LOGO_LIFT,
  SPLASH_LOGO_SIZE,
  SPLASH_TIMING,
  SPLASH_WAVE_FADE_STOP,
  SPLASH_WAVE_LIST,
  SPLASH_WAVES_GAP,
  SPLASH_WAVES_HEIGHT,
  SPLASH_WAVES_VIEWBOX_WIDTH,
  SPLASH_WORDMARK_FONT_SIZE,
  SPLASH_WORDMARK_GAP,
  SPLASH_WORDMARK_LETTER_SPACING,
  SPLASH_WORDMARK_LIFT,
  type SplashWaveDefinition,
} from '@/constant/splash';
import { resolveTokens, type ThemeTokens } from '@/constant/theme';

/** 开屏徽标：与原生静态帧同源（app.config.ts 的 expo-splash-screen image 指向同一文件） */
const LOGO_SOURCE = require('../../assets/splash-icon.png');

// 原生开屏须等 JS 首帧绘制完才隐藏：在任何 RN 视图渲染前阻止其自动隐藏
// （失败则退回自动隐藏，仅少一段「帧对齐」保障）
void SplashScreen.preventAutoHideAsync().catch(() => {});
// 原生帧淡出时长压短至 SPLASH_TIMING.nativeFadeOut（默认 400ms），收紧与 JS 入场动效的衔接
SplashScreen.setOptions({ duration: SPLASH_TIMING.nativeFadeOut, fade: true });

/** 徽标图加载异常时的兜底等待：超时也放行，避免原生帧一直停留 */
const START_TIMEOUT_MS = 1500;

/** 入场缓动（快出慢收，对应 cubic-bezier(.22, 1, .36, 1)） */
const ENTER_EASING = Easing.bezier(0.22, 1, 0.36, 1);

/** 可动画的 Path：水纹的描边生长靠 animatedProps 驱动 strokeDashoffset */
const AnimatedPath = Animated.createAnimatedComponent(Path);

interface BootSplashWaveProps {
  wave: SplashWaveDefinition;
  /** 自上而下的序号，决定生长的错开延迟 */
  index: number;
  /** 入场是否已开始（t=0） */
  started: boolean;
  /** 系统是否要求减少动态效果 */
  reduceMotion: boolean;
}

/** 单道水纹：以虚线偏移做自左向右的描边生长 */
function BootSplashWave({ wave, index, started, reduceMotion }: BootSplashWaveProps) {
  // 初值即「整条收起」；减少动态效果时直接是生长完成态
  const offset = useSharedValue(reduceMotion ? 0 : wave.length);

  useEffect(() => {
    if (!started || reduceMotion) {
      return;
    }
    offset.value = withDelay(
      SPLASH_TIMING.waveDelay + index * SPLASH_TIMING.waveStagger,
      withTiming(0, { duration: SPLASH_TIMING.waveDuration, easing: ENTER_EASING })
    );
  }, [index, offset, reduceMotion, started]);

  // useAnimatedProps 须写在给 sharedValue 赋值的 effect 之后（同 Toast.tsx）：
  // 先被 worklet 捕获再赋值会被 react-hooks/immutability 判为修改不可变值
  const animatedProps = useAnimatedProps<PathProps>(() => ({
    strokeDashoffset: offset.value,
  }));

  const gradientId = `bootSplashWave${index}`;

  return (
    <>
      <Defs>
        {/* 两端淡出，避免描边在屏边被硬切 */}
        <LinearGradient id={gradientId} x1="0" y1="0" x2="1" y2="0">
          <Stop offset="0" stopColor={wave.color} stopOpacity="0" />
          <Stop offset={SPLASH_WAVE_FADE_STOP} stopColor={wave.color} stopOpacity="1" />
          <Stop offset={1 - SPLASH_WAVE_FADE_STOP} stopColor={wave.color} stopOpacity="1" />
          <Stop offset="1" stopColor={wave.color} stopOpacity="0" />
        </LinearGradient>
      </Defs>
      <AnimatedPath
        d={wave.d}
        stroke={`url(#${gradientId})`}
        strokeWidth={wave.strokeWidth}
        strokeDasharray={`${wave.length} ${wave.length}`}
        animatedProps={animatedProps}
        fill="none"
        strokeLinecap="round"
      />
    </>
  );
}

interface BootSplashProps {
  /** 引导是否就绪：就绪且入场完成后开始淡出 */
  ready: boolean;
  /** 淡出结束回调（根组件据此卸载本层；引用须稳定） */
  onDone: () => void;
}

export function BootSplash({ ready, onDone }: BootSplashProps) {
  // 开屏帧跟系统方案（与原生静态帧同源：原生底色由 values-night 按系统 uiMode 取值），
  // 不读 App 内主题设置——原生层只能跟系统，而应用默认亮色；JS 帧若用 App 主题，
  // 系统深色 + 应用亮色会在交接瞬间由深翻浅。跟系统后两帧一致，与应用内主题不同时
  // 由整层淡出（300ms 交叉淡变）交还给应用主题的首页。
  const systemScheme = useColorScheme();
  const t = resolveTokens('system', systemScheme === 'light' ? 'light' : 'dark');
  const styles = createStyles(t);
  // 开屏只在启动时播一次，读取启动时刻的系统设置即可
  const reduceMotion = useReducedMotion();
  /** 徽标图已就绪、原生帧已开始淡出（入场动效的 t=0） */
  const [started, setStarted] = useState(false);
  /** 入场动效已结束 */
  const [entered, setEntered] = useState(false);

  // 减少动态效果：入场各元素直接取终态
  const logoY = useSharedValue(reduceMotion ? -SPLASH_LOGO_LIFT : 0);
  const wordmarkOpacity = useSharedValue(reduceMotion ? 1 : 0);
  const wordmarkY = useSharedValue(reduceMotion ? 0 : SPLASH_WORDMARK_LIFT);
  const layerOpacity = useSharedValue(1);

  /** 徽标图就绪后隐藏原生帧并开始入场计时（重复调用无副作用） */
  const start = useCallback(() => {
    setStarted(true);
    void SplashScreen.hideAsync().catch(() => {});
  }, []);

  // 兜底：徽标图迟迟不触发 onLoad 时也放行
  useEffect(() => {
    if (started) {
      return;
    }
    const timer = setTimeout(start, START_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [start, started]);

  useEffect(() => {
    if (!started || reduceMotion) {
      return;
    }
    const lift = { duration: SPLASH_TIMING.logoLiftDuration, easing: ENTER_EASING };
    const fade = { duration: SPLASH_TIMING.wordmarkDuration, easing: ENTER_EASING };
    logoY.value = withDelay(SPLASH_TIMING.logoLiftDelay, withTiming(-SPLASH_LOGO_LIFT, lift));
    wordmarkOpacity.value = withDelay(SPLASH_TIMING.wordmarkDelay, withTiming(1, fade));
    wordmarkY.value = withDelay(SPLASH_TIMING.wordmarkDelay, withTiming(0, fade));
  }, [logoY, reduceMotion, started, wordmarkOpacity, wordmarkY]);

  // 入场结束以时间轴总时长判定；减少动态效果时只需等原生帧淡出完
  useEffect(() => {
    if (!started) {
      return;
    }
    const enterDuration = reduceMotion ? SPLASH_TIMING.nativeFadeOut : SPLASH_ENTER_DURATION;
    const timer = setTimeout(() => setEntered(true), enterDuration);
    return () => clearTimeout(timer);
  }, [reduceMotion, started]);

  // 引导就绪且入场结束 → 整层淡出 → 通知根组件卸载
  useEffect(() => {
    if (!entered || !ready) {
      return;
    }
    layerOpacity.value = withTiming(
      0,
      { duration: SPLASH_TIMING.fadeOut, easing: Easing.in(Easing.quad) },
      (finished) => {
        if (finished) {
          runOnJS(onDone)();
        }
      }
    );
  }, [entered, layerOpacity, onDone, ready]);

  // useAnimatedStyle 须写在给 sharedValue 赋值的 effect 之后（同 Toast.tsx）：
  // 先被 worklet 捕获再赋值会被 react-hooks/immutability 判为修改不可变值
  const logoStyle = useAnimatedStyle(() => ({ transform: [{ translateY: logoY.value }] }));
  const wordmarkStyle = useAnimatedStyle(() => ({
    opacity: wordmarkOpacity.value,
    transform: [{ translateY: wordmarkY.value }],
  }));
  const layerStyle = useAnimatedStyle(() => ({ opacity: layerOpacity.value }));

  return (
    <Animated.View style={[styles.layer, layerStyle]}>
      <Animated.Image source={LOGO_SOURCE} style={[styles.logo, logoStyle]} resizeMode="contain" onLoad={start} />
      <Animated.Text style={[styles.wordmark, wordmarkStyle]}>Stream Isle</Animated.Text>
      <Svg
        style={styles.waves}
        viewBox={`0 0 ${SPLASH_WAVES_VIEWBOX_WIDTH} ${SPLASH_WAVES_HEIGHT}`}
        preserveAspectRatio="none"
      >
        {SPLASH_WAVE_LIST.map((wave, index) => (
          <BootSplashWave key={wave.color} wave={wave} index={index} started={started} reduceMotion={reduceMotion} />
        ))}
      </Svg>
    </Animated.View>
  );
}

const createStyles = (t: ThemeTokens) =>
  StyleSheet.create({
    layer: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: t.bg,
      elevation: SPLASH_LAYER_ELEVATION,
    },
    // 徽标几何中心钉在屏幕正中（与原生静态帧的图标同位）：负 margin 做居中，transform 留给动效
    logo: {
      position: 'absolute',
      left: '50%',
      top: '50%',
      width: SPLASH_LOGO_SIZE,
      height: SPLASH_LOGO_SIZE,
      marginLeft: -SPLASH_LOGO_SIZE / 2,
      marginTop: -SPLASH_LOGO_SIZE / 2,
    },
    wordmark: {
      position: 'absolute',
      left: 0,
      right: 0,
      top: '50%',
      marginTop: SPLASH_LOGO_SIZE / 2 + SPLASH_WORDMARK_GAP,
      textAlign: 'center',
      color: t.textPrimary,
      fontSize: SPLASH_WORDMARK_FONT_SIZE,
      fontWeight: '600',
      letterSpacing: SPLASH_WORDMARK_LETTER_SPACING,
    },
    waves: {
      position: 'absolute',
      left: 0,
      right: 0,
      top: '50%',
      marginTop: SPLASH_LOGO_SIZE / 2 + SPLASH_WAVES_GAP,
      height: SPLASH_WAVES_HEIGHT,
    },
  });
