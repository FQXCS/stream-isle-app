/**
 * 镜像遥控镜像页（遥控设计 §8.2 / plan §4.6 R1）：进页锁横屏 / 出页解锁（照 PlayerScreen 先例）
 * + 原生 MirrorView 铺满 + 顶栏覆盖层。
 * 连接已由 RemoteScreen 建立，本页仅消费（视图 detach → active:false，连接保持，出页不 disconnect）。
 * onDisconnected（真断开）→ Alert + goBack；后台静默断连由原生回前台自动重连，本页不做 UX（REMOTE-S6）。
 * R2 覆盖层：TV 输入框聚焦 → 键盘 sheet（真键盘打字回传）；TV 播放中 → 播控面板（play 指令上行）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Alert, StyleSheet, View } from 'react-native';
import * as ScreenOrientation from 'expo-screen-orientation';

import type { InputField } from '@/constant/remote';
import { COLORS } from '@/constant/theme';
import { ROUTES } from '@/constant/navigation';
import { useT } from '@/i18n';
import type { RootStackParamList } from '@/page/navigation/types';
import { KeyboardSheet } from '@/page/remote/KeyboardSheet';
import { MirrorTopBar } from '@/page/remote/MirrorTopBar';
import { PlaybackPanel } from '@/page/remote/PlaybackPanel';
import RemoteView, {
  MirrorView,
  REMOTE_EVENT_DISCONNECTED,
  REMOTE_EVENT_STATE,
  disconnect,
  getLastState,
  sendCommand,
  type RemoteDisconnectedEvent,
  type RemoteStateEvent,
  type RemoteViewState,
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
  // TV 状态快照（R2）：初值取模块最近快照（连接瞬间的推送可能早于本页挂载）
  const [tvState, setTvState] = useState<RemoteViewState | null>(() => getLastState());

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

  // 状态推送订阅（R2）：键盘 sheet / 播控面板显隐依据；断开清空
  useEffect(() => {
    const stateSub = RemoteView.addListener<RemoteStateEvent>(REMOTE_EVENT_STATE, (event) => {
      setTvState(event.state);
    });
    return () => stateSub.remove();
  }, []);

  // 真断开 → Alert + goBack（后台静默断连不发本事件，REMOTE-S6；主动断开经 intentionalRef 抑制）
  useEffect(() => {
    const sub = RemoteView.addListener<RemoteDisconnectedEvent>(REMOTE_EVENT_DISCONNECTED, (payload) => {
      setTvState(null);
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

  // 键盘 sheet / 播控面板数据（TV 状态驱动；inactive/无播放时不下发）
  const activeField = tvState?.input.active ? (tvState.input.field as InputField | null) : null;
  const playback = tvState?.playback ?? null;

  return (
    <View style={[styles.page, { backgroundColor: COLORS.bg }]}>
      {/* 原生镜像：解码渲染 + 手势分类直发 + 活跃态上报（帧不过 JS 桥） */}
      <MirrorView style={styles.mirror} />
      <MirrorTopBar name={name} onBack={handleBack} onDisconnect={handleDisconnect} />
      {activeField !== null && (
        <KeyboardSheet
          key={activeField}
          field={activeField}
          secure={tvState?.input.secure ?? false}
          onText={(value) => {
            sendCommand(JSON.stringify({ type: 'text', field: activeField, value }));
          }}
          onSubmit={() => {
            sendCommand(JSON.stringify({ type: 'submit', field: activeField }));
          }}
        />
      )}
      {playback !== null && (
        <PlaybackPanel
          key={playback.itemId}
          playback={playback}
          onToggle={() => sendCommand(JSON.stringify({ type: 'play', action: 'toggle' }))}
          onSeekBy={(deltaMs) =>
            sendCommand(JSON.stringify({ type: 'play', action: 'seekBy', deltaMs }))
          }
          onSeek={(positionMs) =>
            sendCommand(JSON.stringify({ type: 'play', action: 'seek', positionMs }))
          }
          onBack={() => sendCommand(JSON.stringify({ type: 'play', action: 'back' }))}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  mirror: { flex: 1 },
});