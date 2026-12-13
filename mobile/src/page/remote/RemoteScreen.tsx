/**
 * 镜像遥控配对页（遥控设计 §8.2 / plan §4.6 R1）：
 * 「扫码配对」→ CameraView(qr) + useCameraPermissions 先授权；onBarcodeScanned 经 parseRemoteUri
 * 严格校验——非配对 QR（TV 登录页 Quick Connect 6 位数字码等）返回 null 忽略继续扫（Review Focus 2）；
 * 合法 → connect → 成功进镜像页，失败分类文案。失焦卸载 CameraView（同一时刻仅一个相机预览）。
 * __DEV__ 调试直连表单（IP + token，AVD 验证主路径：10.0.2.2 → 宿主机 forward → TV）。
 * isConnected() 为 true 时显示「返回镜像」入口（getConnection 取目标；连接保持，视图 detach 不断连）。
 * 记住设备列表 R3 补（本任务不做）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { CameraView, useCameraPermissions } from 'expo-camera';
import * as Device from 'expo-device';

import { AppIcon } from '@/component/AppIcon';
import { useTheme } from '@/component/useTheme';
import { CLIENT_NAME } from '@/constant/app';
import { ROUTES } from '@/constant/navigation';
import { REMOTE_PORT } from '@/constant/remote';
import { CARD_RADIUS, CARD_SHADOW, FONT_SIZE, SPACING } from '@/constant/theme';
import { useT } from '@/i18n';
import type { RootStackParamList } from '@/page/navigation/types';
import { useRemoteStore, tvIdOf, type RemoteDevice } from '@/store/remoteStore';
import {
  getRemoteDeviceToken,
  removeRemoteDeviceToken,
  saveRemoteDeviceToken,
} from '@/util/remoteDeviceToken';
import { classifyRemoteConnectError } from '@/util/remoteError';
import { parseRemoteUri } from '@/util/remoteUri';
import RemoteView, {
  REMOTE_EVENT_CONNECTED,
  REMOTE_EVENT_DISCONNECTED,
  connect,
  getConnection,
  isConnected,
  type RemoteConnection,
} from '../../../../modules/expo-remote-view';

/** 设备名（TV 配对页已连接设备列表展示；expo-device 可能为 null，回退机型名/客户端名） */
const DEVICE_NAME = Device.deviceName ?? Device.modelName ?? CLIENT_NAME;

/** __DEV__ 调试直连默认 host（手机 AVD slirp 别名 → 宿主机 loopback → adb forward → TV，REMOTE-S4） */
const DEV_HOST_DEFAULT = '10.0.2.2';

export function RemoteScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const t = useTheme();
  const tr = useT();
  /** 记住的 TV 设备（R3；MMKV persist，token 在 SecureStore） */
  const tvList = useRemoteStore((state) => state.tvList);
  const [permission, requestPermission] = useCameraPermissions();
  const [scanning, setScanning] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  // 连接目标快照（null=未连接）；惰性初始化读现状，避免 effect 内同步 setState
  const [connection, setConnection] = useState<RemoteConnection | null>(() =>
    isConnected() ? getConnection() : null
  );
  const [debugHost, setDebugHost] = useState(DEV_HOST_DEFAULT);
  const [debugToken, setDebugToken] = useState('');
  // connect 防重入（扫码回调可能连发；state 异步不足以守卫）
  const connectingRef = useRef(false);

  // 连接态随原生事件刷新（connect/disconnect 终态各发一次）
  useEffect(() => {
    const refresh = () => setConnection(isConnected() ? getConnection() : null);
    const subs = [
      RemoteView.addListener(REMOTE_EVENT_CONNECTED, refresh),
      RemoteView.addListener(REMOTE_EVENT_DISCONNECTED, refresh),
    ];
    return () => {
      subs.forEach((sub) => sub.remove());
    };
  }, []);

  // 失焦卸载 CameraView（同一时刻仅一个相机预览）
  useFocusEffect(
    useCallback(() => {
      return () => {
        setScanning(false);
      };
    }, [])
  );

  // 共用连接路径：connect → 成功进镜像页 / 失败分类文案（扫码与调试直连共用）；
  // 成功即记住设备（写 token + upsert 列表，R3 免扫码直连数据源）
  const doConnect = useCallback(
    (host: string, port: number, token: string) => {
      if (connectingRef.current) {
        return;
      }
      connectingRef.current = true;
      setConnecting(true);
      setErrorText(null);
      connect(host, port, token, DEVICE_NAME)
        .then(async (welcome) => {
          const tvId = tvIdOf(host, port);
          await saveRemoteDeviceToken(tvId, token);
          useRemoteStore.getState().actions.upsert({
            tvId,
            name: welcome.name,
            host,
            port,
            lastConnected: Date.now(),
          });
          setConnection(getConnection());
          navigation.navigate(ROUTES.REMOTE_MIRROR, { host, port, token, name: welcome.name });
        })
        .catch((error: Error) => {
          setErrorText(tr(classifyRemoteConnectError(error.message), { reason: error.message }));
          setConnection(getConnection());
        })
        .finally(() => {
          connectingRef.current = false;
          setConnecting(false);
        });
    },
    [navigation, tr]
  );

  // 记住设备一键直连（token 取自 SecureStore；缺失/失效 → 提示重扫）
  const handleConnectSaved = useCallback(
    (device: RemoteDevice) => {
      if (connectingRef.current) {
        return;
      }
      setErrorText(null);
      getRemoteDeviceToken(device.tvId)
        .then((token) => {
          if (token === null || token === '') {
            setErrorText(tr('remote.savedNeedRescan'));
            return;
          }
          useRemoteStore.getState().actions.touch(device.tvId);
          doConnect(device.host, device.port, token);
        })
        .catch(() => {
          setErrorText(tr('remote.savedNeedRescan'));
        });
    },
    [doConnect, tr]
  );

  // 删除记住的设备（token 与列表记录同步清理）
  const handleForget = useCallback((device: RemoteDevice) => {
    useRemoteStore.getState().actions.remove(device.tvId);
    void removeRemoteDeviceToken(device.tvId).catch(() => {
      // SecureStore 删除失败静默（记录已移除，token 泄漏面仅限本机存储）
    });
  }, []);

  // 扫码：严格解析，非配对 QR（QC 码等）忽略继续扫；合法 → 停预览 + 连接
  const handleBarcode = useCallback(
    (data: string) => {
      if (connectingRef.current) {
        return;
      }
      const parsed = parseRemoteUri(data);
      if (parsed === null) {
        return;
      }
      setScanning(false);
      doConnect(parsed.host, parsed.port, parsed.token);
    },
    [doConnect]
  );

  // 扫码按钮：先检查/请求相机权限再渲染预览；扫码中再按停止
  const handleScan = useCallback(async () => {
    setErrorText(null);
    if (scanning) {
      setScanning(false);
      return;
    }
    if (permission === null || !permission.granted) {
      const result = await requestPermission();
      if (!result.granted) {
        setErrorText(tr('remote.cameraDenied'));
        return;
      }
    }
    setScanning(true);
  }, [scanning, permission, requestPermission, tr]);

  // 返回镜像：连接保持，getConnection 取目标（无 token——原生静默重连，无需 JS 侧重连）
  const handleReturnMirror = useCallback(() => {
    const conn = getConnection();
    if (conn === null) {
      setConnection(null);
      return;
    }
    navigation.navigate(ROUTES.REMOTE_MIRROR, { host: conn.host, port: conn.port, name: conn.name });
  }, [navigation]);

  // __DEV__ 调试直连（端口固定 REMOTE_PORT；token 从 TV 配对页文字读取）
  const handleDebugConnect = useCallback(() => {
    doConnect(debugHost.trim(), REMOTE_PORT, debugToken.trim());
  }, [doConnect, debugHost, debugToken]);

  const debugReady = debugHost.trim() !== '' && debugToken.trim() !== '';
  const inputStyle = [
    styles.input,
    { backgroundColor: t.surfaceSunken, color: t.textPrimary, borderColor: t.separator },
  ];

  return (
    <ScrollView
      style={[styles.container, { backgroundColor: t.bg }]}
      contentContainerStyle={styles.content}
    >
      {/* 返回镜像入口：已连接时显示（连接保持，视图 detach 不断连） */}
      {connection !== null && (
        <Pressable
          style={[styles.card, styles.returnRow, { backgroundColor: t.surface }]}
          onPress={handleReturnMirror}
        >
          <AppIcon name="tv" size={22} color={t.accent} />
          <Text style={[styles.returnText, { color: t.textPrimary }]} numberOfLines={1}>
            {tr('remote.returnMirror')} · {connection.name}
          </Text>
          <AppIcon name="chevronRight" size={16} color={t.textTertiary} />
        </Pressable>
      )}
      {/* 扫码配对 */}
      <View style={[styles.card, { backgroundColor: t.surface }]}>
        <Pressable
          style={[styles.scanButton, { backgroundColor: t.accent }, connecting && styles.disabled]}
          onPress={() => {
            void handleScan();
          }}
          disabled={connecting}
        >
          <AppIcon name="qrCode" size={20} color={t.accentOn} />
          <Text style={[styles.scanButtonText, { color: t.accentOn }]}>{tr('remote.scanPair')}</Text>
        </Pressable>
        <Text style={[styles.hint, { color: t.textTertiary }]}>{tr('remote.scanHint')}</Text>
        {scanning && permission !== null && permission.granted && (
          <CameraView
            style={styles.camera}
            barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
            onBarcodeScanned={(result) => handleBarcode(result.data)}
          />
        )}
        {connecting && (
          <Text style={[styles.status, { color: t.textSecondary }]}>{tr('remote.connecting')}</Text>
        )}
        {errorText !== null && <Text style={[styles.error, { color: t.danger }]}>{errorText}</Text>}
      </View>
      {/* 记住的设备（R3）：一键直连（token 取自 SecureStore）；失效提示重扫；可删除 */}
      {tvList.length > 0 && (
        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <Text style={[styles.sectionTitle, { color: t.textTertiary }]}>
            {tr('remote.savedSection')}
          </Text>
          {tvList.map((device) => (
            <View key={device.tvId} style={styles.savedRow}>
              <Pressable
                style={styles.savedMain}
                onPress={() => handleConnectSaved(device)}
                disabled={connecting}
                accessibilityRole="button"
                accessibilityLabel={`${tr('remote.savedConnect')} ${device.name}`}
              >
                <AppIcon name="tv" size={22} color={t.accent} />
                <View style={styles.savedInfo}>
                  <Text style={[styles.savedName, { color: t.textPrimary }]} numberOfLines={1}>
                    {device.name}
                  </Text>
                  <Text style={[styles.savedAddr, { color: t.textTertiary }]}>
                    {device.host}:{device.port}
                  </Text>
                </View>
                <AppIcon name="chevronRight" size={16} color={t.textTertiary} />
              </Pressable>
              <Pressable
                style={styles.savedDelete}
                onPress={() => handleForget(device)}
                accessibilityRole="button"
                accessibilityLabel={`${tr('remote.savedForget')} ${device.name}`}
              >
                <AppIcon name="trash" size={18} color={t.textTertiary} />
              </Pressable>
            </View>
          ))}
        </View>
      )}
      {/* __DEV__ 调试直连（AVD 验证主路径；生产不显示） */}
      {__DEV__ && (
        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <Text style={[styles.sectionTitle, { color: t.textTertiary }]}>
            {tr('remote.debugSection')}
          </Text>
          <TextInput
            style={inputStyle}
            value={debugHost}
            onChangeText={setDebugHost}
            placeholder={tr('remote.debugHostPlaceholder')}
            placeholderTextColor={t.textTertiary}
            autoCapitalize="none"
          />
          <TextInput
            style={inputStyle}
            value={debugToken}
            onChangeText={setDebugToken}
            placeholder={tr('remote.debugTokenPlaceholder')}
            placeholderTextColor={t.textTertiary}
            autoCapitalize="none"
          />
          <Pressable
            style={[
              styles.debugButton,
              { backgroundColor: t.accent },
              (!debugReady || connecting) && styles.disabled,
            ]}
            onPress={handleDebugConnect}
            disabled={!debugReady || connecting}
          >
            <Text style={[styles.debugButtonText, { color: t.accentOn }]}>
              {tr('remote.debugConnect')}
            </Text>
          </Pressable>
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: SPACING.l, gap: SPACING.m },
  card: {
    borderRadius: CARD_RADIUS,
    padding: SPACING.l,
    gap: SPACING.m,
    ...CARD_SHADOW,
  },
  returnRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.m },
  returnText: { flex: 1, fontSize: FONT_SIZE.title - 1, fontWeight: '500' },
  scanButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.s,
    height: 48,
    borderRadius: CARD_RADIUS,
  },
  scanButtonText: { fontSize: FONT_SIZE.title, fontWeight: '600' },
  hint: { fontSize: FONT_SIZE.caption, lineHeight: 16 },
  camera: { width: '100%', aspectRatio: 1, borderRadius: CARD_RADIUS, overflow: 'hidden' },
  status: { fontSize: FONT_SIZE.body },
  error: { fontSize: FONT_SIZE.body, lineHeight: 20 },
  sectionTitle: { fontSize: FONT_SIZE.caption + 1, fontWeight: '600', letterSpacing: 0.3 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: SPACING.m,
    height: 44,
    fontSize: FONT_SIZE.body,
  },
  debugButton: { alignItems: 'center', justifyContent: 'center', height: 44, borderRadius: 12 },
  debugButtonText: { fontSize: FONT_SIZE.body, fontWeight: '600' },
  savedRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.s },
  savedMain: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: SPACING.m },
  savedInfo: { flex: 1, gap: 2 },
  savedName: { fontSize: FONT_SIZE.body, fontWeight: '600' },
  savedAddr: { fontSize: FONT_SIZE.caption },
  savedDelete: { padding: SPACING.s },
  disabled: { opacity: 0.5 },
});