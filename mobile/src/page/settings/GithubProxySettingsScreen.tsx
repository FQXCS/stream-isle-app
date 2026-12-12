/**
 * GitHub 加速设置二级页（设置 → 关于 → GitHub 加速进入，应用内更新设计 §7.6）：
 * 启用开关 + 代理站单选（自动 / 内置站点 / 自定义）+ 延迟参考，形态对齐 Ghost-Downloader
 * 的「GitHub 加速」设置组。站点在页内单选（RadioOptionSheet 不可滚动，23 个选项会溢出）；
 * 选「自定义」时出现地址输入框，失焦提交并校验。延迟进入页面不自动测量，点刷新才测。
 * 写入即调 settingsStore action（persist 生效）；开关关闭时不渲染站点列表。
 */
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';

import { AppIcon } from '@/component/AppIcon';
import { showToast } from '@/component/Toast';
import { useTheme } from '@/component/useTheme';
import {
  GITHUB_PROXY_AUTO_KEY,
  GITHUB_PROXY_CUSTOM_KEY,
  GITHUB_PROXY_SITE_LIST,
} from '@/constant/appUpdate';
import { CARD_RADIUS, FONT_SIZE, SPACING, type ThemeTokens } from '@/constant/theme';
import { useT } from '@/i18n';
import { githubProxyService, type GithubSiteLatency } from '@/service/GithubProxyService';
import { useSettingsStore } from '@/store/settingsStore';
import { hostOf, isValidProxySite, normalizeProxySite } from '@/util/githubProxy';

/** 开关行（标签 + 说明 + Switch，与播放设置分组的开关行同款） */
function SettingSwitchRow(props: {
  label: string;
  description: string;
  value: boolean;
  onValueChange: (value: boolean) => void;
}) {
  const t = useTheme();
  const styles = createStyles(t);
  return (
    <View style={styles.switchRow}>
      <View style={styles.rowTextWrap}>
        <Text style={styles.rowLabel}>{props.label}</Text>
        <Text style={styles.rowDescription}>{props.description}</Text>
      </View>
      <Switch value={props.value} onValueChange={props.onValueChange} />
    </View>
  );
}

/** 代理站单选行：名称 + 可选说明 + 选中态圆形对勾（视觉照 RadioOptionSheet） */
function ProxySiteRow(props: {
  label: string;
  description?: string;
  selected: boolean;
  last: boolean;
  onSelect: () => void;
}) {
  const t = useTheme();
  const styles = createStyles(t);
  return (
    <Pressable
      style={({ pressed }) => [
        styles.optionRow,
        !props.last && styles.optionDivider,
        pressed && styles.pressed,
      ]}
      onPress={props.onSelect}
      accessibilityRole="radio"
      accessibilityState={{ selected: props.selected }}
    >
      <View style={styles.rowTextWrap}>
        <Text style={[styles.optionText, props.selected && styles.optionTextActive]}>
          {props.label}
        </Text>
        {props.description !== undefined && (
          <Text style={styles.optionDesc}>{props.description}</Text>
        )}
      </View>
      {props.selected && (
        <View style={styles.checkCircle}>
          <AppIcon name="check" size={12} color={t.accent} />
        </View>
      )}
    </Pressable>
  );
}

/** 自定义代理站地址输入框：本地草稿，失焦提交；非法地址回退已存值并提示 */
function CustomSiteInput() {
  const t = useTheme();
  const tr = useT();
  const styles = createStyles(t);
  const savedSite = useSettingsStore((state) => state.githubProxyCustomSite);
  const setGithubProxyCustomSite = useSettingsStore(
    (state) => state.actions.setGithubProxyCustomSite
  );
  // 外部值变化由父级 key 重挂载重置草稿，无需 effect 同步
  const [text, setText] = useState(savedSite);

  const commit = () => {
    const normalized = normalizeProxySite(text);
    if (!isValidProxySite(normalized)) {
      setText(savedSite);
      showToast(tr('githubProxy.customInvalid'), 'error');
      return;
    }
    setText(normalized);
    if (normalized !== savedSite) {
      setGithubProxyCustomSite(normalized);
    }
  };

  return (
    <View style={styles.inputBox}>
      <TextInput
        style={styles.input}
        value={text}
        onChangeText={setText}
        onEndEditing={commit}
        onBlur={commit}
        placeholder={tr('githubProxy.customPlaceholder')}
        placeholderTextColor={t.textTertiary}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="url"
        selectTextOnFocus
        accessibilityLabel={tr('githubProxy.custom')}
      />
    </View>
  );
}

export function GithubProxySettingsScreen() {
  const t = useTheme();
  const tr = useT();
  const styles = createStyles(t);
  const enabled = useSettingsStore((state) => state.githubProxyEnabled);
  const site = useSettingsStore((state) => state.githubProxySite);
  const customSite = useSettingsStore((state) => state.githubProxyCustomSite);
  const { setGithubProxyEnabled, setGithubProxySite } = useSettingsStore((state) => state.actions);
  const [measuring, setMeasuring] = useState(false);
  const [latencyList, setLatencyList] = useState<GithubSiteLatency[]>([]);

  /** 站点行下方的延迟标签；未测量或不在本次测量结果内返回 undefined */
  const latencyTextOf = (target: string): string | undefined => {
    const latency = latencyList.find((item) => item.site === target);
    if (latency === undefined) {
      return undefined;
    }
    if (latency.state === 'ok') {
      return tr('githubProxy.latencyMs', { ms: latency.latencyMs ?? 0 });
    }
    return tr(
      latency.state === 'timeout' ? 'githubProxy.latencyTimeout' : 'githubProxy.latencyUnavailable'
    );
  };

  /** 刷新延迟：各站点分批并发探测固定目标，结果仅供选择参考 */
  const handleRefreshLatency = () => {
    if (measuring) {
      return;
    }
    console.log('[更新] 开始测量代理站延迟');
    setMeasuring(true);
    void githubProxyService
      .measureLatencyList({ enabled, site, customSite })
      .then((resultList) => {
        console.log(
          `[更新] 延迟测量完成：${resultList.filter((item) => item.state === 'ok').length}/${resultList.length} 可用`
        );
        setLatencyList(resultList);
      })
      .finally(() => setMeasuring(false));
  };

  const optionList = [
    { key: GITHUB_PROXY_AUTO_KEY, label: tr('githubProxy.auto'), description: tr('githubProxy.autoDesc') },
    ...GITHUB_PROXY_SITE_LIST.map((item) => ({
      key: item,
      label: hostOf(item),
      description: latencyTextOf(item),
    })),
    {
      key: GITHUB_PROXY_CUSTOM_KEY,
      label: tr('githubProxy.custom'),
      description: customSite === '' ? undefined : customSite,
    },
  ];

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.content}>
      <View style={styles.card}>
        <SettingSwitchRow
          label={tr('githubProxy.enable')}
          description={tr('githubProxy.enableDesc')}
          value={enabled}
          onValueChange={setGithubProxyEnabled}
        />
      </View>
      {enabled && (
        <View style={styles.card}>
          <View style={styles.sectionHeader}>
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowLabel}>{tr('githubProxy.site')}</Text>
              <Text style={styles.rowDescription}>{tr('githubProxy.siteDesc')}</Text>
            </View>
            <Pressable
              style={styles.refreshButton}
              onPress={handleRefreshLatency}
              disabled={measuring}
              accessibilityRole="button"
              accessibilityLabel={tr('githubProxy.refreshLatency')}
            >
              {measuring ? (
                <ActivityIndicator size="small" color={t.accent} />
              ) : (
                <AppIcon name="refresh" size={20} color={t.accent} />
              )}
            </Pressable>
          </View>
          {optionList.map((option, index) => (
            <ProxySiteRow
              key={option.key}
              label={option.label}
              description={option.description}
              selected={site === option.key}
              last={index === optionList.length - 1 && site !== GITHUB_PROXY_CUSTOM_KEY}
              onSelect={() => setGithubProxySite(option.key)}
            />
          ))}
          {site === GITHUB_PROXY_CUSTOM_KEY && <CustomSiteInput key={customSite} />}
        </View>
      )}
    </ScrollView>
  );
}

const createStyles = (t: ThemeTokens) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: t.bg },
    content: { padding: SPACING.l, gap: SPACING.m },
    card: {
      backgroundColor: t.surface,
      borderRadius: CARD_RADIUS,
      paddingHorizontal: SPACING.l,
      paddingVertical: SPACING.s,
    },
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.m,
      minHeight: 52,
      paddingVertical: SPACING.s + 2,
    },
    rowTextWrap: { flex: 1, gap: 2 },
    rowLabel: { color: t.textPrimary, fontSize: FONT_SIZE.title - 1, fontWeight: '500' },
    rowDescription: { color: t.textTertiary, fontSize: FONT_SIZE.caption, lineHeight: 16 },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: SPACING.m,
      minHeight: 52,
      paddingVertical: SPACING.s + 2,
    },
    refreshButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: t.accentSoft,
    },
    optionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 54,
    },
    optionDivider: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: t.separator,
    },
    pressed: { opacity: 0.6 },
    optionText: { color: t.textPrimary, fontSize: FONT_SIZE.body },
    optionTextActive: { color: t.accent, fontWeight: '600' },
    optionDesc: { color: t.textTertiary, fontSize: FONT_SIZE.caption, lineHeight: 16 },
    checkCircle: {
      width: 22,
      height: 22,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: t.accentSoft,
    },
    inputBox: {
      borderWidth: 1,
      borderColor: t.separator,
      borderRadius: CARD_RADIUS,
      backgroundColor: t.surfaceSunken,
      paddingHorizontal: SPACING.m,
      marginVertical: SPACING.s,
    },
    input: {
      color: t.textPrimary,
      fontSize: FONT_SIZE.body,
      paddingVertical: SPACING.s + 2,
    },
  });
