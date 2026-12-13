/**
 * 存储空间二级页（设置 → 下载与历史 → 存储空间）：仿微信存储空间布局，
 * 顶部展示缓存总量与占手机存储比例，四类缓存（图片 / 图书阅读 / 更新安装包 / 临时文件）
 * 逐类清理（点按即清 + Toast，缓存可再生故不做二次确认）；
 * 底部单独展示离线下载占用并提供管理入口（用户内容，不计入缓存清理）。
 */
import { useCallback, useEffect, useState } from 'react';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { showCenterToast, showToast } from '@/component/Toast';
import { useTheme } from '@/component/useTheme';
import { ROUTES } from '@/constant/navigation';
import { CARD_RADIUS, CARD_SHADOW, FONT_SIZE, SPACING, type ThemeTokens } from '@/constant/theme';
import { useT } from '@/i18n';
import type { MessageKey } from '@/i18n';
import type { RootStackParamList } from '@/page/navigation/types';
import { cacheService, type CacheCategoryId, type CacheUsage } from '@/service/CacheService';
import { downloadService } from '@/service/DownloadService';
import { useDownloadStore } from '@/store/downloadStore';
import { useUpdateStore } from '@/store/updateStore';
import { formatBytes } from '@/util/formatBytes';

/** 分类展示配置（顺序即页面顺序；首类按钮用主色实底） */
interface CategoryUi {
  id: CacheCategoryId;
  labelKey: MessageKey;
  descKey: MessageKey;
  bytesKey: 'imageBytes' | 'readerBytes' | 'updateBytes' | 'tempBytes';
}

/** 四类缓存：只清理 cacheDirectory 下的可再生数据 */
const CATEGORY_LIST: readonly CategoryUi[] = [
  {
    id: 'image',
    labelKey: 'storage.imageCache',
    descKey: 'storage.imageCacheDesc',
    bytesKey: 'imageBytes',
  },
  {
    id: 'reader',
    labelKey: 'storage.readerCache',
    descKey: 'storage.readerCacheDesc',
    bytesKey: 'readerBytes',
  },
  {
    id: 'update',
    labelKey: 'storage.updateCache',
    descKey: 'storage.updateCacheDesc',
    bytesKey: 'updateBytes',
  },
  {
    id: 'temp',
    labelKey: 'storage.tempFiles',
    descKey: 'storage.tempFilesDesc',
    bytesKey: 'tempBytes',
  },
];

/** 占手机存储百分比文案：<0.1% 显示 0，<1% 保留一位小数（容量未知返回 null） */
function percentTextOf(usage: CacheUsage): string | null {
  if (usage.phoneTotalBytes === null || usage.phoneTotalBytes <= 0) {
    return null;
  }
  const percent = (usage.totalBytes / usage.phoneTotalBytes) * 100;
  if (percent < 0.1) {
    return '0';
  }
  return percent < 1 ? percent.toFixed(1) : String(Math.round(percent));
}

export function StorageSpaceScreen() {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const t = useTheme();
  const tr = useT();
  const styles = createStyles(t);
  const [usage, setUsage] = useState<CacheUsage | null>(null);
  const [clearing, setClearing] = useState<CacheCategoryId | null>(null);
  // 更新安装包下载中不可清理（按钮置灰并显示「下载中」）
  const updatePhase = useUpdateStore((state) => state.phase);
  const updateBusy = updatePhase === 'probing' || updatePhase === 'downloading';
  // 离线下载占用：downloadStore 是 SQLite 内存投影（仅当前活跃服务器），挂载时刷新一次
  const downloadsBytes = useDownloadStore((state) => state.totalCompletedBytes);

  const loadUsage = useCallback(async () => {
    const next = await cacheService.measure();
    setUsage(next);
  }, []);

  useEffect(() => {
    let active = true;
    cacheService
      .measure()
      .then((next) => {
        if (active) {
          setUsage(next);
        }
      })
      .catch((err) => {
        console.log('[缓存] 统计失败:', err instanceof Error ? err.message : String(err));
      });
    void downloadService.refreshFromDb().catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  /** 清理单类：点按即清，完成后重新统计并提示清理量 */
  const handleClear = useCallback(
    async (category: CategoryUi) => {
      if (clearing !== null || usage === null) {
        return;
      }
      const clearedBytes = usage[category.bytesKey];
      setClearing(category.id);
      try {
        await cacheService.clear(category.id);
        showCenterToast(tr('storage.cleared', { size: formatBytes(clearedBytes) }));
        await loadUsage();
      } catch (err) {
        console.log('[缓存] 清理失败:', err instanceof Error ? err.message : String(err));
        showToast(tr('storage.clearFailed'), 'error');
      } finally {
        setClearing(null);
      }
    },
    [clearing, loadUsage, tr, usage]
  );

  const percentText = usage === null ? null : percentTextOf(usage);

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      {/* 顶部：缓存总量 + 占手机存储比例（容量读取失败时隐藏比例） */}
      <View style={styles.headerBlock}>
        <Text style={styles.totalText}>
          {usage === null ? tr('storage.measuring') : formatBytes(usage.totalBytes)}
        </Text>
        {percentText !== null && (
          <Text style={styles.percentText}>{tr('storage.totalOfPhone', { percent: percentText })}</Text>
        )}
      </View>

      {CATEGORY_LIST.map((category, index) => {
        const bytes = usage === null ? null : usage[category.bytesKey];
        const busy = category.id === 'update' && updateBusy;
        const disabled = usage === null || clearing !== null || busy || bytes === 0;
        const buttonLabel =
          clearing === category.id
            ? tr('storage.clearing')
            : busy
              ? tr('storage.updateDownloading')
              : tr('storage.clear');
        return (
          <View key={category.id} style={styles.card}>
            <View style={styles.cardHeader}>
              <View style={styles.cardTextBlock}>
                <Text style={styles.categoryLabel}>{tr(category.labelKey)}</Text>
                <Text style={styles.categoryBytes}>
                  {bytes === null ? tr('storage.measuring') : formatBytes(bytes)}
                </Text>
              </View>
              <Pressable
                disabled={disabled}
                onPress={() => void handleClear(category)}
                style={[
                  styles.clearButton,
                  index === 0 ? styles.clearButtonPrimary : styles.clearButtonSecondary,
                  disabled && styles.clearButtonDisabled,
                ]}
                accessibilityRole="button"
                accessibilityLabel={`${tr('storage.clear')}${tr(category.labelKey)}`}
                accessibilityState={{ disabled }}
              >
                <Text
                  style={[
                    styles.clearButtonText,
                    index === 0 ? styles.clearButtonTextPrimary : styles.clearButtonTextSecondary,
                    disabled && styles.clearButtonTextDisabled,
                  ]}
                >
                  {buttonLabel}
                </Text>
              </Pressable>
            </View>
            <Text style={styles.categoryDesc}>{tr(category.descKey)}</Text>
          </View>
        );
      })}

      {/* 离线下载（用户内容）：不计入缓存，管理入口跳下载页 */}
      <View style={styles.downloadsBlock}>
        <View style={styles.downloadsHeader}>
          <Text style={styles.downloadsTitle}>
            {tr('storage.downloadsUsage', { size: formatBytes(downloadsBytes) })}
          </Text>
          <Pressable
            onPress={() => navigation.navigate(ROUTES.DOWNLOADS)}
            style={styles.manageButton}
            accessibilityRole="button"
            accessibilityLabel={tr('storage.manage')}
          >
            <Text style={styles.manageText}>{tr('storage.manage')}</Text>
          </Pressable>
        </View>
        <Text style={styles.downloadsDesc}>{tr('storage.downloadsUsageDesc')}</Text>
      </View>

      <Text style={styles.hint}>{tr('storage.hint')}</Text>
    </ScrollView>
  );
}

const createStyles = (t: ThemeTokens) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: t.bg },
    content: { padding: SPACING.l, gap: SPACING.m },
    headerBlock: { paddingHorizontal: SPACING.xs, gap: SPACING.xs },
    totalText: {
      color: t.textPrimary,
      fontSize: FONT_SIZE.hero,
      fontWeight: '700',
      letterSpacing: -0.5,
    },
    percentText: { color: t.textSecondary, fontSize: FONT_SIZE.body },
    card: {
      backgroundColor: t.surface,
      borderRadius: CARD_RADIUS,
      paddingHorizontal: SPACING.l,
      paddingVertical: SPACING.l,
      gap: SPACING.s,
      ...CARD_SHADOW,
    },
    cardHeader: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      justifyContent: 'space-between',
      gap: SPACING.m,
    },
    cardTextBlock: { flex: 1, gap: 2 },
    categoryLabel: { color: t.textSecondary, fontSize: FONT_SIZE.body },
    categoryBytes: {
      color: t.textPrimary,
      fontSize: FONT_SIZE.display,
      fontWeight: '700',
      letterSpacing: -0.3,
    },
    clearButton: {
      borderRadius: 10,
      paddingHorizontal: SPACING.l,
      paddingVertical: SPACING.s,
      marginTop: SPACING.xs,
    },
    clearButtonPrimary: { backgroundColor: t.accent },
    clearButtonSecondary: { backgroundColor: t.surfaceSunken },
    clearButtonDisabled: { opacity: 0.4 },
    clearButtonText: { fontSize: FONT_SIZE.body, fontWeight: '600' },
    clearButtonTextPrimary: { color: t.accentOn },
    clearButtonTextSecondary: { color: t.textPrimary },
    clearButtonTextDisabled: { color: t.textTertiary },
    categoryDesc: { color: t.textTertiary, fontSize: FONT_SIZE.body - 1, lineHeight: 20 },
    downloadsBlock: {
      paddingHorizontal: SPACING.xs,
      paddingVertical: SPACING.s,
      gap: SPACING.xs,
    },
    downloadsHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: SPACING.m,
    },
    downloadsTitle: { flex: 1, color: t.textPrimary, fontSize: FONT_SIZE.body },
    manageButton: { paddingHorizontal: SPACING.s, paddingVertical: SPACING.xs },
    manageText: { color: t.accent, fontSize: FONT_SIZE.body, fontWeight: '600' },
    downloadsDesc: { color: t.textTertiary, fontSize: FONT_SIZE.caption + 1, lineHeight: 18 },
    hint: {
      color: t.textTertiary,
      fontSize: FONT_SIZE.caption,
      textAlign: 'center',
      marginTop: SPACING.s,
    },
  });
