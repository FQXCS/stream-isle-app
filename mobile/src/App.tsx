/**
 * App 根组件（M1 文档 §4.10 启动时序 + M6 增量）：
 * gesture-handler wrap → MMKV/tokenVault 就绪 → zustand persist rehydrate
 * → syncTlsBypassHosts 同步原生白名单 → DownloadService.rehydrate（下载快照恢复，M6 §4.4.2）
 * → OfflineProgressService.installFlushTriggers（离线补报触发器，M6 §4.5）
 * → NavigationContainer 按 gate 条件决定首栈。
 * 主题（M6 §4.6.1）：根背景与 StatusBar 图标色随主题 token；媒体沉浸页由各自页面固定深色。
 * 开屏（「入岛」方案）：BootSplash 覆盖层贯穿引导期——原生静态帧 → JS 帧同色同位接管 → 入场动效 →
 * 引导就绪且入场结束后淡出；引导期不挂导航（gate 依赖 accountStore rehydrate）。
 */
import { StatusBar } from 'expo-status-bar';
import { useCallback, useEffect, useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { StyleSheet, useColorScheme } from 'react-native';

import { BootSplash } from '@/component/BootSplash';
import { RootNavigator } from '@/page/navigation/RootNavigator';
import { useResolvedScheme, useTheme } from '@/component/useTheme';
import { syncTlsBypassHosts } from '@/infra/tlsBypass';
import { downloadService } from '@/service/DownloadService';
import { offlineProgressService } from '@/service/OfflineProgressService';
import { warmupActiveToken } from '@/service/AuthService';
import { useAccountStore } from '@/store/accountStore';
import { useSettingsStore } from '@/store/settingsStore';

/** 等待 zustand persist rehydrate 完成（同步存储下通常已即时完成） */
async function waitPersistHydrated(): Promise<void> {
  const persist = useAccountStore.persist;
  if (persist.hasHydrated()) {
    return;
  }
  await new Promise<void>((resolve) => {
    const unsub = persist.onFinishHydration(() => {
      unsub();
      resolve();
    });
  });
}

export default function App() {
  const [bootstrapped, setBootstrapped] = useState(false);
  const [splashDone, setSplashDone] = useState(false);
  const t = useTheme();
  const scheme = useResolvedScheme();
  const systemScheme = useColorScheme();
  // 开屏阶段（原生帧 + BootSplash）底色跟系统方案（见 BootSplash 注释），状态栏图标色须同步跟系统，
  // 否则系统深色 + 应用默认亮色时开屏期间图标会与底色反相；淡出结束回到 App 主题方案
  const splashScheme = systemScheme === 'dark' ? 'dark' : 'light';
  const statusScheme = splashDone ? scheme : splashScheme;

  // BootSplash 以引用稳定的回调通知淡出结束
  const handleSplashDone = useCallback(() => setSplashDone(true), []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      // 1) MMKV/tokenVault 就绪：等待 accountStore rehydrate（gate 依赖）
      await waitPersistHydrated();
      // 2) 同步原生证书白名单（persist 恢复后回填同步一次，M4 §4.6 生效时机）
      syncTlsBypassHosts(useSettingsStore.getState().allowInsecureTls);
      // 3) 预热活跃账号 Token 进内存（getActiveAdapter 同步组装认证头的前提）
      await warmupActiveToken();
      if (cancelled) {
        return;
      }
      setBootstrapped(true);
      // 4) M6：下载快照恢复（downloading → paused 降级 + 恢复 queued 调度，M6 §4.4.2）；
      //    失败不阻断启动（下载页聚焦刷新会再试）
      void downloadService.rehydrate().catch(() => {
        // 静默
      });
      // 5) M6：离线补报触发器（netinfo 恢复在线/回前台/定时兜底；M6 §4.5）+
      //    冷启动立即一轮（覆盖进程被杀期间积压，在线才有实际动作）
      offlineProgressService.installFlushTriggers();
      void offlineProgressService.flush();
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <GestureHandlerRootView style={[styles.flex, { backgroundColor: t.bg }]}>
      {/* 图标色随方案：深色底用 light 图标、浅色底用 dark 图标（M6 §4.6.1）；开屏期间跟系统方案 */}
      <StatusBar style={statusScheme === 'light' ? 'dark' : 'light'} />
      {/* MiniPlayer/Toast 等组件依赖 useSafeAreaInsets，必须在导航器外层提供 Provider */}
      <SafeAreaProvider>
        {bootstrapped ? <RootNavigator /> : null}
      </SafeAreaProvider>
      {/* 开屏层必须始终是最后一个子节点：首次渲染即挂载，淡出结束前不得换挂载位置 */}
      {!splashDone && <BootSplash ready={bootstrapped} onDone={handleSplashDone} />}
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
});
