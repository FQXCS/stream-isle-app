/**
 * 镜像遥控镜像页（遥控设计 §8.2 / plan §4.6 R1）：
 * 进页锁横屏 / 出页解锁（照 PlayerScreen 先例）+ 原生 MirrorView 铺满 + 顶栏覆盖层。
 * 连接已由 RemoteScreen 建立，本页仅消费（视图 detach → active:false，连接保持，出页不 disconnect）。
 * onDisconnected（真断开）→ Alert + goBack；后台静默断连由原生回前台自动重连，本页不做 UX（REMOTE-S6）。
 * 键盘 sheet / 播控面板 R2 补（本任务不做）。
 */
import { useCallback, useEffect, useRef } from 'react';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Alert, StyleSheet, View } from 'react-native';
import * as ScreenOrientation from 'expo-screen-orientation';

import { COLORS } from '@/constant/theme';
import { ROUTES } from '@/constant/navigation';
import { useT } from '@/i18n';
import type { RootStackParamList } from '@/page/navigation/types';
import { MirrorTopBar } from '@/page/remote/MirrorTopBar';
import RemoteView, {
  MirrorView,
  REMOTE_EVENT_DISCONNECTED,
  disconnect,
  sendCommand,
  type RemoteDisconnectedEvent,
} from '../../../../modules/expo-remote-view';

export function MirrorScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<{
    key: string;
    name: string;
    params: RootStackParamList[typeof ROUTES.REMOTE_MIRROR];
  }>();
  const tr = useT();
  const { name } = route.params;
  // 主动断开标记：disconnect() 也会发 onDisconnected，抑制其 Alert（避免与 goBack 重复 UX）
  const intentionalRef = useRef(false);

  // 进页锁横屏、出页恢复（照 PlayerScreen:182 先例）
  useFocusEffect(
    useCallback(() => {
      void (async () => {
        try {
          await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE);
        } catch {
          // 锁横屏失败（个别 ROM）不阻断镜像
        }
      })();
      return () => {
        void ScreenOrientation.unlockAsync().catch(() => {
          // 恢复失败静默
        });
      };
    }, [])
  );

  // 真断开 → Alert + goBack（后台静默断连不发本事件，REMOTE-S6；主动断开经 intentionalRef 抑制）
  useEffect(() => {
    const sub = RemoteView.addListener<RemoteDisconnectedEvent>(REMOTE_EVENT_DISCONNECTED, (payload) => {
      if (intentionalRef.current) {
        return;
      }
      Alert.alert(
        tr('remote.disconnectedTitle'),
        tr('remote.disconnectedDesc', { reason: payload.reason }),
        [{ text: tr('common.ok'), onPress: () => navigation.goBack() }]
      );
    });
    return () => sub.remove();
  }, [navigation, tr]);

  // 顶栏返回：向 TV 发 key.back（即发即忘，非手机导航返回）
  const handleBack = useCallback(() => {
    sendCommand(JSON.stringify({ type: 'key', code: 'back' }));
  }, []);

  // 顶栏断开：主动断连 + 回配对页（连接不再保持）
  const handleDisconnect = useCallback(() => {
    intentionalRef.current = true;
    disconnect();
    navigation.goBack();
  }, [navigation]);

  return (
    <View style={[styles.page, { backgroundColor: COLORS.bg }]}>
      {/* 原生镜像：解码渲染 + 手势分类直发 + 活跃态上报（帧不过 JS 桥） */}
      <MirrorView style={styles.mirror} />
      <MirrorTopBar name={name} onBack={handleBack} onDisconnect={handleDisconnect} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  mirror: { flex: 1 },
});