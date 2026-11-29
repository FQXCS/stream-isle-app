/**
 * TV 手机遥控配对页（遥控设计 §7.1 / plan §4.5）：QR 配对凭证（buildRemoteUri 口径，size 280 照登录页）
 * + IP:端口文字 + 配对码文字（手机 __DEV__ 调试直连读取，plan §4.6）+ 已连接设备列表（单独踢除）
 * + 重置配对（regenerateToken → restartRemoteHost 吊销全断，二次确认 overlay 照设置页既有模式）。
 * 服务生命周期归 App.tsx（initRemoteHost）；本页 load/retry 经 initRemoteHost 幂等接管，
 * start 失败（端口被占等）→ 错误态文案（不自动换端口，QR 会失效）。焦点：TvPressable + 纵向自然搜索，
 * 重置确认 overlay 自身 tag 自环收口（TvLogoutConfirmOverlay 同款，trapFocus 实测不可靠不沿用）。
 */
import { useCallback, useEffect, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { BackHandler, ScrollView, StyleSheet, Text, View } from 'react-native';
import { getIpAddressAsync } from 'expo-network';
import QRCode from 'react-native-qrcode-svg';

import { AppIcon } from '@/component/AppIcon';
import { showToast } from '@/component/Toast';
import { REMOTE_PORT } from '@/constant/remote';
import { useT } from '@/i18n';
import { buildRemoteUri } from '@/util/remoteUri';

import RemoteHost, {
  getClients,
  kickClient,
  type RemoteClientDisconnected,
  type RemoteClientInfo,
} from '../../../../modules/expo-remote-host';
import { TvPressable } from '@tv/component/TvPressable';
import { TvScreenFrame } from '@tv/component/TvScreenFrame';
import { TvLoadingSkeleton } from '@tv/component/TvStateViews';
import { useTvTheme } from '@tv/component/useTvTheme';
import {
  REMOTE_EVENT_CLIENT_CONNECTED,
  REMOTE_EVENT_CLIENT_DISCONNECTED,
} from '@tv/constant/remote';
import { findNodeHandleTagOf } from '@tv/util/focusView';
import { initRemoteHost, restartRemoteHost } from '@tv/util/remoteHost';
import { getOrCreateToken, regenerateToken } from '@tv/util/remoteToken';

/** QR 尺寸（照登录页 Quick Connect 口径） */
const QR_SIZE = 280;

export function TvRemoteScreen() {
  const t = useTvTheme();
  const tr = useT();
  /** 配对 token（QR/配对码文字渲染前提） */
  const [token, setToken] = useState<string | null>(null);
  /** TV 当前活动接口 IPv4（expo-network） */
  const [ip, setIp] = useState<string | null>(null);
  /** 在线认证客户端列表（getClients + 事件订阅刷新） */
  const [clientList, setClientList] = useState<RemoteClientInfo[]>([]);
  /** 错误态文案（start 失败 / IP 获取失败；null 为正常） */
  const [error, setError] = useState<string | null>(null);
  /** 重置二次确认 overlay 显隐 */
  const [confirmVisible, setConfirmVisible] = useState(false);
  /** 重置进行中（防 D-pad 连按并发） */
  const [resetting, setResetting] = useState(false);
  // overlay 关闭后焦点归还重置按钮（照设置页 signOutFocusKey 机制：bump key 重挂 + hasTVPreferredFocus 领取）
  const [resetFocusKey, setResetFocusKey] = useState(0);
  const closeConfirm = useCallback(() => {
    setConfirmVisible(false);
    setResetFocusKey((key) => key + 1);
  }, []);

  /** 加载/重试：token → 幂等启动服务 → IP → 设备列表；任一失败落错误态 */
  const load = useCallback(async () => {
    setError(null);
    try {
      const nextToken = await getOrCreateToken();
      // 幂等接管/重试：已在运行同参 no-op；失败（端口被占等）抛错落错误态
      await initRemoteHost();
      const address = await getIpAddressAsync();
      if (address === null || address === '') {
        setError(tr('remote.ipFailed'));
        return;
      }
      setToken(nextToken);
      setIp(address);
      setClientList(await getClients());
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      setError(`${tr('remote.startFailed')}：${detail}`);
    }
  }, [tr]);

  // 进页聚焦加载（照 TvPersonScreen useFocusEffect 口径；避免 effect 内同步 setState 级联渲染）
  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load])
  );

  /** 设备列表刷新（连接/断开事件统一回源 getClients，权威口径） */
  const refreshClients = useCallback(async () => {
    setClientList(await getClients());
  }, []);

  // 客户端连接/断开事件订阅（卸载移除；事件名收敛 @tv/constant/remote）
  useEffect(() => {
    const connectedSub = RemoteHost.addListener<RemoteClientInfo>(
      REMOTE_EVENT_CLIENT_CONNECTED,
      () => void refreshClients()
    );
    const disconnectedSub = RemoteHost.addListener<RemoteClientDisconnected>(
      REMOTE_EVENT_CLIENT_DISCONNECTED,
      () => void refreshClients()
    );
    return () => {
      connectedSub.remove();
      disconnectedSub.remove();
    };
  }, [refreshClients]);

  // BACK 关重置确认 overlay（仅开启时注册；关闭态由 native stack 默认 BACK 回退）
  useEffect(() => {
    if (!confirmVisible) {
      return;
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      closeConfirm();
      return true;
    });
    return () => subscription.remove();
  }, [confirmVisible, closeConfirm]);

  /** 确认重置：regenerateToken → restartRemoteHost（stop 全断 → 新 token 重起）→ QR 更新 */
  const handleReset = async () => {
    if (resetting) {
      return;
    }
    setResetting(true);
    setConfirmVisible(false);
    try {
      const nextToken = await regenerateToken();
      await restartRemoteHost(nextToken);
      setToken(nextToken);
      setClientList(await getClients());
      showToast(tr('remote.resetDone'), 'info');
    } catch {
      showToast(tr('remote.startFailed'), 'error');
    } finally {
      setResetting(false);
    }
  };

  // 错误态：文案 + 重试（hasTVPreferredFocus 保证 D-pad 可达）
  if (error !== null) {
    return (
      <TvScreenFrame>
        <View style={styles.errorBox}>
          <AppIcon name="info" size={48} color={t.textTertiary} />
          <Text style={[styles.errorText, { color: t.textSecondary }]}>{error}</Text>
          <TvPressable
            focusKind="card"
            focusable
            hasTVPreferredFocus
            accessibilityRole="button"
            accessibilityLabel={tr('common.retry')}
            style={styles.retryButton}
            onPress={() => void load()}
          >
            <Text style={[styles.retryText, { color: t.textPrimary }]}>{tr('common.retry')}</Text>
          </TvPressable>
        </View>
      </TvScreenFrame>
    );
  }

  // 加载态（token/IP 未就绪）
  if (token === null || ip === null) {
    return (
      <TvScreenFrame>
        <TvLoadingSkeleton />
      </TvScreenFrame>
    );
  }

  const uri = buildRemoteUri({ host: ip, port: REMOTE_PORT, token });
  return (
    <TvScreenFrame>
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <Text style={[styles.title, { color: t.textPrimary }]}>{tr('remote.title')}</Text>
        <Text style={[styles.guide, { color: t.textSecondary }]}>{tr('remote.guide')}</Text>
        {/* 配对凭证区：QR + 地址/配对码文字（排障与扫码失败兜底，plan §4.6 调试直连读取） */}
        <View style={styles.pairRow}>
          <View style={[styles.qrPanel, { backgroundColor: t.surface }]}>
            <QRCode value={uri} size={QR_SIZE} color="#111111" backgroundColor="#FFFFFF" />
          </View>
          <View style={styles.pairInfo}>
            <Text style={[styles.infoLabel, { color: t.textSecondary }]}>{tr('remote.address')}</Text>
            <Text style={[styles.infoValue, { color: t.textPrimary }]}>
              {ip}:{REMOTE_PORT}
            </Text>
            <Text style={[styles.infoLabel, { color: t.textSecondary }]}>{tr('remote.tokenLabel')}</Text>
            <Text style={[styles.tokenValue, { color: t.textPrimary }]}>{token}</Text>
          </View>
        </View>
        {/* 已连接设备列表（单独踢除；踢除后经断开事件刷新） */}
        <Text style={[styles.sectionTitle, { color: t.textSecondary }]}>{tr('remote.deviceSection')}</Text>
        {clientList.length === 0 ? (
          <Text style={[styles.emptyText, { color: t.textTertiary }]}>{tr('remote.emptyDevices')}</Text>
        ) : (
          clientList.map((client) => (
            <View key={client.id} style={[styles.deviceRow, { backgroundColor: t.surface }]}>
              <AppIcon name="deviceMobile" size={20} color={t.textSecondary} />
              <Text style={[styles.deviceName, { color: t.textPrimary }]} numberOfLines={1}>
                {client.name}
              </Text>
              <TvPressable
                focusKind="row"
                focusable
                accessibilityRole="button"
                accessibilityLabel={`${tr('remote.kick')} ${client.name}`}
                style={styles.kickButton}
                onPress={() => void kickClient(client.id)}
              >
                <Text style={[styles.kickText, { color: t.danger }]}>{tr('remote.kick')}</Text>
              </TvPressable>
            </View>
          ))
        )}
        {/* 重置配对（吊销全部已配对手机；二次确认 overlay） */}
        <TvPressable
          key={`reset-${resetFocusKey}`}
          focusKind="row"
          focusable
          hasTVPreferredFocus={!confirmVisible}
          accessibilityRole="button"
          accessibilityLabel={tr('remote.reset')}
          style={styles.resetButton}
          onPress={() => setConfirmVisible(true)}
        >
          <AppIcon name="refresh" size={20} color={t.textSecondary} />
          <Text style={[styles.resetText, { color: t.textPrimary }]}>{tr('remote.reset')}</Text>
        </TvPressable>
      </ScrollView>
      {confirmVisible && (
        <TvResetConfirmOverlay onCancel={closeConfirm} onConfirm={() => void handleReset()} />
      )}
    </TvScreenFrame>
  );
}

/**
 * 重置二次确认 overlay（照 TvLogoutConfirmOverlay 模式）：居中面板，默认焦点落「取消」（安全侧）；
 * BACK 关闭由页面 BackHandler 收口。焦点收口用自身 tag 自环（trapFocus 实测不可靠，TV-m4-S4）：
 * 两按钮 UP/DOWN/外侧向自环留焦，左右互指显式闭环。
 */
function TvResetConfirmOverlay({ onCancel, onConfirm }: { onCancel(): void; onConfirm(): void }) {
  const t = useTvTheme();
  const tr = useT();
  const [cancelTag, setCancelTag] = useState<number | null>(null);
  const [confirmTag, setConfirmTag] = useState<number | null>(null);
  return (
    <View style={styles.overlayRoot} pointerEvents="box-none">
      <View style={styles.overlayBackdrop} pointerEvents="none" />
      <View style={[styles.overlayPanel, { backgroundColor: t.surface }]}>
        <Text style={[styles.overlayTitle, { color: t.textPrimary }]}>
          {tr('remote.resetConfirmTitle')}
        </Text>
        <Text style={[styles.overlayDesc, { color: t.textSecondary }]}>
          {tr('remote.resetConfirmDesc')}
        </Text>
        <View style={styles.overlayButtons}>
          <TvPressable
            focusKind="row"
            focusable
            hasTVPreferredFocus
            accessibilityRole="button"
            accessibilityLabel={tr('common.cancel')}
            style={styles.overlayButton}
            ref={(ref) => setCancelTag(findNodeHandleTagOf(ref))}
            nextFocusUp={cancelTag ?? undefined}
            nextFocusDown={cancelTag ?? undefined}
            nextFocusLeft={cancelTag ?? undefined}
            nextFocusRight={confirmTag ?? undefined}
            onPress={onCancel}
          >
            <Text style={[styles.overlayButtonText, { color: t.textPrimary }]}>
              {tr('common.cancel')}
            </Text>
          </TvPressable>
          <TvPressable
            focusKind="row"
            focusable
            accessibilityRole="button"
            accessibilityLabel={tr('remote.reset')}
            style={styles.overlayButton}
            ref={(ref) => setConfirmTag(findNodeHandleTagOf(ref))}
            nextFocusUp={confirmTag ?? undefined}
            nextFocusDown={confirmTag ?? undefined}
            nextFocusRight={confirmTag ?? undefined}
            nextFocusLeft={cancelTag ?? undefined}
            onPress={onConfirm}
          >
            <Text style={[styles.overlayButtonText, { color: t.danger }]}>{tr('remote.reset')}</Text>
          </TvPressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 32, gap: 12 },
  title: { fontSize: 30, fontWeight: '700' },
  guide: { fontSize: 17, lineHeight: 26 },
  pairRow: { flexDirection: 'row', gap: 32, alignItems: 'flex-start', marginTop: 8 },
  qrPanel: { padding: 20, borderRadius: 20 },
  pairInfo: { flex: 1, gap: 6, paddingTop: 8 },
  infoLabel: { fontSize: 16, marginTop: 8 },
  infoValue: { fontSize: 22, fontWeight: '600' },
  tokenValue: { fontSize: 18, letterSpacing: 1 },
  sectionTitle: { fontSize: 16, fontWeight: '700', paddingHorizontal: 16, marginTop: 16 },
  emptyText: { fontSize: 17, paddingHorizontal: 16, paddingVertical: 8 },
  deviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 14,
  },
  deviceName: { fontSize: 18, fontWeight: '600', flexShrink: 1 },
  kickButton: { marginLeft: 'auto', borderRadius: 12, paddingHorizontal: 20, paddingVertical: 10 },
  kickText: { fontSize: 16, fontWeight: '600' },
  resetButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 14,
    marginTop: 8,
  },
  resetText: { fontSize: 18, fontWeight: '600' },
  errorBox: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 16 },
  errorText: { fontSize: 18, lineHeight: 28, textAlign: 'center', maxWidth: 720 },
  retryButton: { borderRadius: 12, paddingHorizontal: 28, paddingVertical: 12 },
  retryText: { fontSize: 18, fontWeight: '600' },
  overlayRoot: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
  overlayBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.5)',
  },
  overlayPanel: { width: 480, borderRadius: 20, padding: 28, gap: 12 },
  overlayTitle: { fontSize: 22, fontWeight: '700' },
  overlayDesc: { fontSize: 16, lineHeight: 24 },
  overlayButtons: { flexDirection: 'row', justifyContent: 'flex-end', gap: 12, marginTop: 12 },
  overlayButton: { borderRadius: 12, paddingHorizontal: 28, paddingVertical: 12 },
  overlayButtonText: { fontSize: 18, fontWeight: '600' },
});