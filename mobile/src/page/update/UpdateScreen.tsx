/**
 * 软件更新页（设置 → 关于 → 版本号进入）：
 * 品牌头图 + 当前版本 + 检查状态 + 底部检查按钮；检测到新版本时展示 Release 说明，
 * 并支持应用内下载安装包（进度 / 取消 / 重试，线路经 GitHub 加速探测选择），
 * 下载完成后拉起系统安装器；Release 没有匹配资产时回退浏览器下载
 * （应用内更新设计 §7.6）。下载状态读 updateStore，离开页面下载不中断。
 */
import { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Image } from 'expo-image';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/component/useTheme';
import { showToast } from '@/component/Toast';
import { APP_VERSION, GITHUB_RELEASES_URL } from '@/constant/app';
import { CARD_RADIUS, CARD_SHADOW, FONT_SIZE, SPACING, type ThemeTokens } from '@/constant/theme';
import { useT, type MessageKey } from '@/i18n';
import { appUpdateService } from '@/service/AppUpdateService';
import {
  formatReleaseNotes,
  isNewerVersion,
  updateService,
  type AppReleaseInfo,
} from '@/service/UpdateService';
import { useUpdateStore, type UpdateFailReason } from '@/store/updateStore';
import { formatBytes } from '@/util/formatBytes';
import { hostOf } from '@/util/githubProxy';

/** 检查状态机：进入页面自动检查一次，按钮可重复触发 */
type CheckState =
  | { phase: 'checking' }
  | { phase: 'latest' }
  | { phase: 'available'; release: AppReleaseInfo }
  | { phase: 'failed' };

/** 下载失败原因 → 文案键 */
function failReasonKeyOf(reason: UpdateFailReason | null): MessageKey {
  switch (reason) {
    case 'no_route':
      return 'update.failedNoRoute';
    case 'no_space':
      return 'update.failedNoSpace';
    default:
      return 'update.failedDownload';
  }
}

/** 下载进度百分比（总大小未知时为 0，封顶 100） */
function percentOf(progressBytes: number, totalBytes: number): number {
  if (totalBytes <= 0) {
    return 0;
  }
  return Math.min(100, Math.floor((progressBytes / totalBytes) * 100));
}

export function UpdateScreen() {
  const t = useTheme();
  const tr = useT();
  const styles = createStyles(t);
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<CheckState>({ phase: 'checking' });
  /** 自增触发重新检查（初始进入 + 重试；检查中按钮禁用，不会并发） */
  const [requestId, setRequestId] = useState(0);
  const download = useUpdateStore();

  useEffect(() => {
    let active = true;
    updateService
      .fetchLatestRelease()
      .then((release) => {
        if (!active) {
          return;
        }
        setState(
          isNewerVersion(APP_VERSION, release.version)
            ? { phase: 'available', release }
            : { phase: 'latest' }
        );
      })
      .catch(() => {
        if (active) {
          setState({ phase: 'failed' });
        }
      });
    return () => {
      active = false;
    };
  }, [requestId]);

  const openUrl = useCallback((url: string) => {
    void Linking.openURL(url).catch(() => {
      // 无浏览器场景静默（与设置页外链口径一致）
    });
  }, []);

  const checking = state.phase === 'checking';
  const release = state.phase === 'available' ? state.release : null;
  const asset = release?.asset ?? null;
  // 下载状态只在其目标版本与当前展示的 Release 一致时采纳
  const downloadPhase =
    release !== null && download.version === release.version ? download.phase : 'idle';
  const downloading = downloadPhase === 'downloading';
  const probing = downloadPhase === 'probing';
  // 安装包为 null：Release 没有匹配资产，回退浏览器下载
  const inAppDownload = release !== null && asset !== null;
  const percent = percentOf(download.progressBytes, download.totalBytes || (asset?.sizeBytes ?? 0));

  const statusText = (() => {
    switch (state.phase) {
      case 'checking':
        return tr('update.statusChecking');
      case 'latest':
        return tr('update.statusLatest');
      case 'available':
        return tr('update.statusAvailable', { version: state.release.version });
      case 'failed':
        return tr('update.statusFailed');
    }
  })();

  const buttonLabel = (() => {
    if (inAppDownload) {
      switch (downloadPhase) {
        case 'probing':
          return tr('update.probing');
        case 'downloading':
          return tr('update.cancelDownload');
        case 'ready':
          return tr('update.install');
        case 'failed':
          return tr('common.retry');
        default:
          return tr('update.downloadUpdate');
      }
    }
    if (state.phase === 'available') {
      return tr('update.download');
    }
    return state.phase === 'failed'
      ? tr('common.retry')
      : checking
        ? tr('update.checking')
        : tr('update.check');
  })();

  /** 拉起系统安装器；安装包已被系统清理时提示重新下载 */
  const handleInstall = async () => {
    const outcome = await appUpdateService.install();
    if (outcome === 'package_missing') {
      showToast(tr('update.packageMissing'));
    } else if (outcome === 'installer_failed') {
      showToast(tr('update.installerFailed'), 'error');
    }
  };

  const handlePrimary = () => {
    if (inAppDownload) {
      if (downloadPhase === 'ready') {
        void handleInstall();
      } else if (downloadPhase === 'downloading') {
        void appUpdateService.cancel();
      } else if (downloadPhase !== 'probing') {
        // idle / failed：开始或重试下载（失败原因与线路由服务处理）
        void appUpdateService.start(release);
      }
      return;
    }
    if (state.phase === 'available') {
      openUrl(state.release.htmlUrl || GITHUB_RELEASES_URL);
      return;
    }
    if (!checking) {
      setState({ phase: 'checking' });
      setRequestId((id) => id + 1);
    }
  };

  /** 下载区文案（非下载中）：待安装 / 失败原因 / 安装包大小 */
  const downloadHint = (() => {
    if (downloadPhase === 'ready') {
      return { text: tr('update.readyHint'), style: styles.readyHint };
    }
    if (downloadPhase === 'failed') {
      return { text: tr(failReasonKeyOf(download.failReason)), style: styles.failedText };
    }
    if (asset !== null) {
      return {
        text: tr('update.assetSize', { size: formatBytes(asset.sizeBytes) }),
        style: null,
      };
    }
    return null;
  })();

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + SPACING.xl }]}
    >
      {/* 品牌头图：软色底 + 两个圆形高光，替代系统更新页的大幅品牌图 */}
      <View style={styles.hero}>
        <View style={styles.heroCircleLarge} />
        <View style={styles.heroCircleSmall} />
        <Image
          source={require('../../../assets/icon.png')}
          style={styles.heroIcon}
          contentFit="contain"
        />
        <Text style={styles.heroTitle}>Stream Isle</Text>
      </View>

      <View style={styles.versionBlock}>
        <Text style={styles.versionText}>{APP_VERSION}</Text>
        <Text
          style={[
            styles.statusText,
            (state.phase === 'latest' || state.phase === 'available') && styles.statusAccent,
            state.phase === 'failed' && styles.statusError,
          ]}
        >
          {statusText}
        </Text>
        {state.phase === 'failed' && (
          <Text style={styles.failedHint}>{tr('update.failedHint')}</Text>
        )}
      </View>

      {release !== null && (
        <View style={styles.releaseCard}>
          <Text style={styles.releaseSectionTitle}>{tr('update.releaseNotes')}</Text>
          <Text style={styles.releaseName}>{release.name}</Text>
          <Text style={styles.releaseNotes}>
            {release.notes !== ''
              ? formatReleaseNotes(release.notes)
              : tr('update.noNotes')}
          </Text>
        </View>
      )}

      {inAppDownload && (
        <View style={styles.releaseCard}>
          {downloading ? (
            <>
              <Text style={styles.downloadTitle}>
                {tr('update.downloading', { percent })}
              </Text>
              <View style={[styles.progressTrack, { backgroundColor: t.separator }]}>
                <View
                  style={[styles.progressFill, { width: `${percent}%`, backgroundColor: t.accent }]}
                />
              </View>
              <Text style={styles.downloadMeta}>
                {tr('update.progress', {
                  downloaded: formatBytes(download.progressBytes),
                  total: formatBytes(download.totalBytes || (asset?.sizeBytes ?? 0)),
                })}
              </Text>
              <Text style={styles.downloadMeta}>
                {tr('update.viaSite', {
                  site: download.siteUrl === null ? tr('update.direct') : hostOf(download.siteUrl),
                })}
              </Text>
              <Text style={styles.downloadMeta}>{tr('update.keepForeground')}</Text>
            </>
          ) : downloadHint !== null ? (
            <Text style={[styles.downloadMeta, downloadHint.style]}>{downloadHint.text}</Text>
          ) : null}
        </View>
      )}

      {state.phase === 'failed' && (
        <Pressable
          style={({ pressed }) => [styles.releasesLink, pressed && styles.pressed]}
          onPress={() => openUrl(GITHUB_RELEASES_URL)}
        >
          <Text style={styles.releasesLinkText}>{tr('update.openReleases')}</Text>
        </Pressable>
      )}

      <View style={styles.footer}>
        <Pressable
          style={({ pressed }) => [
            styles.primaryButton,
            pressed && styles.pressed,
            (checking || probing) && styles.buttonDisabled,
          ]}
          onPress={handlePrimary}
          disabled={checking || probing}
        >
          {(checking || probing) && <ActivityIndicator size="small" color={t.accentOn} />}
          <Text style={styles.primaryButtonText}>{buttonLabel}</Text>
        </Pressable>
        {/* 浏览器下载兜底：所有线路失败或想手动下载时仍可打开 Release 页 */}
        {inAppDownload && !downloading && !probing && (
          <Pressable
            style={({ pressed }) => [styles.releasesLink, pressed && styles.pressed]}
            onPress={() => openUrl(release.htmlUrl || GITHUB_RELEASES_URL)}
          >
            <Text style={styles.releasesLinkText}>{tr('update.openReleases')}</Text>
          </Pressable>
        )}
        <Text style={styles.sourceHint}>{tr('update.sourceHint')}</Text>
      </View>
    </ScrollView>
  );
}

const createStyles = (t: ThemeTokens) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: t.bg },
    content: {
      flexGrow: 1,
      padding: SPACING.l,
      gap: SPACING.m,
    },
    hero: {
      height: 280,
      borderRadius: CARD_RADIUS,
      backgroundColor: t.accentSoft,
      alignItems: 'center',
      justifyContent: 'center',
      gap: SPACING.s,
      overflow: 'hidden',
      ...CARD_SHADOW,
    },
    heroCircleLarge: {
      position: 'absolute',
      width: 300,
      height: 300,
      borderRadius: 150,
      backgroundColor: t.surface,
      opacity: 0.45,
      top: -120,
      right: -110,
    },
    heroCircleSmall: {
      position: 'absolute',
      width: 150,
      height: 150,
      borderRadius: 75,
      backgroundColor: t.surface,
      opacity: 0.65,
      bottom: -60,
      right: 18,
    },
    heroIcon: {
      width: 96,
      height: 96,
      borderRadius: 24,
    },
    heroTitle: {
      color: t.textPrimary,
      fontSize: 28,
      fontWeight: '700',
      letterSpacing: -0.5,
      marginTop: SPACING.s,
    },
    versionBlock: {
      alignItems: 'center',
      gap: SPACING.xs,
      marginTop: SPACING.l,
    },
    versionText: {
      color: t.textPrimary,
      fontSize: 30,
      fontWeight: '700',
      letterSpacing: -0.3,
    },
    statusText: {
      color: t.textSecondary,
      fontSize: FONT_SIZE.title - 1,
      fontWeight: '500',
    },
    statusAccent: { color: t.accent },
    statusError: { color: t.danger },
    failedHint: { color: t.textTertiary, fontSize: FONT_SIZE.body - 1 },
    releaseCard: {
      backgroundColor: t.surface,
      borderRadius: CARD_RADIUS,
      padding: SPACING.l,
      gap: SPACING.s,
      ...CARD_SHADOW,
    },
    releaseSectionTitle: {
      color: t.textTertiary,
      fontSize: FONT_SIZE.caption + 1,
      fontWeight: '600',
      letterSpacing: 0.3,
    },
    releaseName: {
      color: t.textPrimary,
      fontSize: FONT_SIZE.title - 1,
      fontWeight: '600',
    },
    releaseNotes: {
      color: t.textSecondary,
      fontSize: FONT_SIZE.body,
      lineHeight: 21,
    },
    downloadTitle: {
      color: t.textPrimary,
      fontSize: FONT_SIZE.title - 1,
      fontWeight: '600',
    },
    progressTrack: { height: 6, borderRadius: 3, overflow: 'hidden', marginVertical: SPACING.xs },
    progressFill: { height: '100%' },
    downloadMeta: { color: t.textSecondary, fontSize: FONT_SIZE.caption },
    readyHint: { color: t.accent, fontSize: FONT_SIZE.body, fontWeight: '500' },
    failedText: { color: t.danger, fontSize: FONT_SIZE.body },
    releasesLink: {
      alignSelf: 'center',
      paddingHorizontal: SPACING.m,
      paddingVertical: SPACING.s,
    },
    releasesLinkText: { color: t.accent, fontSize: FONT_SIZE.body, fontWeight: '500' },
    footer: {
      marginTop: 'auto',
      paddingTop: SPACING.xl,
      gap: SPACING.m,
      alignItems: 'center',
    },
    primaryButton: {
      alignSelf: 'stretch',
      minHeight: 50,
      borderRadius: 999,
      backgroundColor: t.accent,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: SPACING.s,
    },
    buttonDisabled: { opacity: 0.75 },
    primaryButtonText: { color: t.accentOn, fontSize: FONT_SIZE.title, fontWeight: '600' },
    sourceHint: { color: t.textTertiary, fontSize: FONT_SIZE.caption },
    pressed: { opacity: 0.7 },
  });
