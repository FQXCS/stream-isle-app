/**
 * 播放设置抽屉（参考图口径）：右上「更多」打开右侧半透面板，顶三页签 视频/音频/字幕。
 * 视频页：屏幕宽高比五档 + 滑动灵敏度步进 + 长按倍速步进 + 转码分辨率（仅转码会话）+ 自动跳过片头片尾开关与秒数步进；
 * 音频页：音轨芯片单选；字幕页：主字幕芯片（含禁用与不可外挂置灰）。
 * 点面板外 scrim 关闭；选择芯片不关闭面板（连续调整）。
 */
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { DelayStepper } from '@/page/player/components/DelayStepper';
import { LongPressSpeedStepper } from '@/page/player/components/LongPressSpeedStepper';
import { SeekSensitivityStepper } from '@/page/player/components/SeekSensitivityStepper';
import { useImmersiveAccent } from '@/component/useTheme';
import type { AudioTrack, SubtitleTrack } from '@/adapter/model';
import type { ResolutionTierKey } from '@/constant/resolution';
import { VIDEO_ASPECT_LIST, type VideoAspectKey } from '@/constant/playback';
import { COLORS, FONT_SIZE, SPACING } from '@/constant/theme';
import { useT } from '@/i18n';
import { formatChannels } from '@/util/format';
import { availableResolutionTiers, normalizeResolutionTierForSource } from '@/util/resolution';

type DrawerTab = 'video' | 'audio' | 'subtitle';

interface PlayerSettingsDrawerProps {
  onClose: () => void;
  aspect: VideoAspectKey;
  onAspect: (aspect: VideoAspectKey) => void;
  /** 滑动灵敏度（秒，视频页横向拖动满屏宽对应的最大秒数） */
  seekSensitivitySeconds: number;
  onSeekSensitivity: (seconds: number) => void;
  /** 长按倍速（倍率，长按期间临时覆盖会话倍速，松手恢复） */
  longPressSpeed: number;
  onLongPressSpeed: (speed: number) => void;
  /** 转码分辨率区可见性（仅服务器转码会话） */
  showResolution: boolean;
  activeTier: ResolutionTierKey;
  sourceHeight?: number;
  cellularForced: boolean;
  onResolution: (tier: ResolutionTierKey) => void;
  audioTracks: AudioTrack[];
  activeAudioIndex: number | null;
  onAudioSelect: (track: AudioTrack) => void;
  subtitleTracks: SubtitleTrack[];
  activeSubtitleIndex: number | null;
  onSubtitleSelect: (track: SubtitleTrack | null) => void;
  /** 音频延迟毫秒数（M8 音画同步延时） */
  audioDelayMs: number;
  onAudioDelay: (ms: number) => void;
  /** 字幕延时毫秒数（M8 音画同步延时） */
  subtitleDelayMs: number;
  onSubtitleDelay: (ms: number) => void;
  /** 字幕延时不可用（烧录/本地内嵌/未开字幕） */
  subtitleDelayDisabled: boolean;
}

export function PlayerSettingsDrawer({
  onClose,
  aspect,
  onAspect,
  seekSensitivitySeconds,
  onSeekSensitivity,
  longPressSpeed,
  onLongPressSpeed,
  showResolution,
  activeTier,
  sourceHeight,
  cellularForced,
  onResolution,
  audioTracks,
  activeAudioIndex,
  onAudioSelect,
  subtitleTracks,
  activeSubtitleIndex,
  onSubtitleSelect,
  audioDelayMs,
  onAudioDelay,
  subtitleDelayMs,
  onSubtitleDelay,
  subtitleDelayDisabled,
}: PlayerSettingsDrawerProps) {
  const tr = useT();
  const { accent } = useImmersiveAccent();
  const [tab, setTab] = useState<DrawerTab>('video');
  const { width: screenWidth } = useWindowDimensions();
  const panelWidth = Math.min(640, Math.max(320, Math.round(screenWidth * 0.42)));
  // 安全区：抽屉贴右边缘，右侧（横屏时前置摄像头挖孔可能落在右边缘）与上下随 insets 内缩；
  // 左边缘在屏幕中部，不叠加 insets.left
  const insets = useSafeAreaInsets();

  const aspectLabel = (key: VideoAspectKey): string => {
    if (key === 'default') {
      return tr('player.aspectDefault');
    }
    if (key === 'stretch') {
      return tr('player.aspectStretch');
    }
    if (key === 'fill') {
      return tr('player.aspectFill');
    }
    return key;
  };

  const tierList = availableResolutionTiers(sourceHeight);
  const shownActiveTier = normalizeResolutionTierForSource(activeTier, sourceHeight);

  const tabList: { key: DrawerTab; label: string }[] = [
    { key: 'video', label: tr('player.tabVideo') },
    { key: 'audio', label: tr('player.audioMenu') },
    { key: 'subtitle', label: tr('player.subtitleMenu') },
  ];

  return (
    <View style={styles.root} pointerEvents="box-none">
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel={tr('player.collapse')} />
      <View style={[styles.panel, { width: panelWidth, paddingRight: insets.right }]}>
        <View style={[styles.tabs, { paddingTop: insets.top + SPACING.l }]}>
          {tabList.map((item) => (
            <Pressable
              key={item.key}
              style={styles.tab}
              onPress={() => setTab(item.key)}
              accessibilityLabel={item.label}
            >
              <Text style={[styles.tabText, tab === item.key && { color: accent }]}>{item.label}</Text>
            </Pressable>
          ))}
        </View>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + SPACING.xl }]}
        >
          {tab === 'video' && (
            <>
              <Text style={styles.label}>{tr('player.aspectTitle')}</Text>
              <View style={styles.optionRow}>
                {VIDEO_ASPECT_LIST.map((key) => (
                  <Pressable
                    key={key}
                    style={styles.option}
                    onPress={() => onAspect(key)}
                    accessibilityLabel={aspectLabel(key)}
                  >
                    <Text style={[styles.optionText, aspect === key && { color: accent }]}>
                      {aspectLabel(key)}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <View style={styles.divider} />
              <Text style={styles.label}>{tr('player.seekSensitivity')}</Text>
              <Text style={styles.hint}>{tr('player.seekSensitivityDesc')}</Text>
              <SeekSensitivityStepper
                valueSeconds={seekSensitivitySeconds}
                onChange={onSeekSensitivity}
                label={tr('player.seekSensitivity')}
              />
              <View style={styles.divider} />
              {/* 说明并入标题行（不单列提示行）：视频页内容需在一屏内可见，四行布局会把步进器顶出屏外 */}
              <Text style={styles.label}>{tr('player.longPressSpeedDesc')}</Text>
              <LongPressSpeedStepper
                value={longPressSpeed}
                onChange={onLongPressSpeed}
                label={tr('player.longPressSpeed')}
              />
              {showResolution && (
                <>
                  <View style={styles.divider} />
                  <Text style={styles.label}>{tr('player.resolutionMenu')}</Text>
                  {cellularForced ? <Text style={styles.notice}>{tr('player.cellularForced')}</Text> : null}
                  {/* 与宽高比同款横排文字选项（选中主题色），不用芯片块 */}
                  <View style={styles.optionRow}>
                    {tierList.map((tier) => {
                      const active = tier.key === shownActiveTier;
                      return (
                        <Pressable
                          key={tier.key}
                          style={styles.option}
                          onPress={() => onResolution(tier.key)}
                          accessibilityLabel={tr(tier.labelKey)}
                        >
                          <Text style={[styles.optionText, active && { color: accent }]}>
                            {tr(tier.labelKey)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </>
              )}
            </>
          )}
          {tab === 'audio' && (
            <>
              <Text style={styles.label}>{tr('player.audioMenu')}</Text>
              <View style={styles.chipColumn}>
                {audioTracks.map((track) => {
                  const active = track.streamIndex === activeAudioIndex;
                  const channelText = formatChannels(track.channels);
                  const title = track.title ?? tr('player.audioFallback', { index: track.streamIndex + 1 });
                  const suffix = [track.codec, channelText].filter(Boolean).join(', ');
                  return (
                    <Pressable
                      key={track.streamIndex}
                      style={[styles.chip, active && { backgroundColor: accent }]}
                      onPress={() => onAudioSelect(track)}
                      accessibilityLabel={title}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
                        {suffix.length > 0 ? `${title}, ${suffix}` : title}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <View style={styles.divider} />
              <Text style={styles.label}>{tr('player.audioDelay')}</Text>
              <DelayStepper
                valueMs={audioDelayMs}
                onChange={onAudioDelay}
                label={tr('player.audioDelay')}
              />
            </>
          )}
          {tab === 'subtitle' && (
            <>
              <Text style={styles.label}>{tr('player.primarySubtitle')}</Text>
              <View style={styles.chipColumn}>
                <Pressable
                  style={[styles.chip, activeSubtitleIndex === null && { backgroundColor: accent }]}
                  onPress={() => onSubtitleSelect(null)}
                  accessibilityLabel={tr('player.subtitleOff')}
                >
                  <Text
                    style={[
                      styles.chipText,
                      activeSubtitleIndex === null && styles.chipTextActive,
                    ]}
                  >
                    {tr('player.subtitleOff')}
                  </Text>
                </Pressable>
                {subtitleTracks.map((track) => {
                  const active = track.streamIndex === activeSubtitleIndex;
                  const unavailable = !track.burnIn && track.vttUrl === undefined;
                  const badgeList = [
                    track.isDefault ? tr('player.defaultBadge') : null,
                    track.isForced ? tr('player.forcedBadge') : null,
                    track.burnIn ? tr('player.transcodeBadge') : null,
                    unavailable ? tr('player.notEmbeddableBadge') : null,
                  ].filter(Boolean);
                  return (
                    <Pressable
                      key={track.streamIndex}
                      style={[
                        styles.chip,
                        active && { backgroundColor: accent },
                        unavailable && styles.chipDisabled,
                      ]}
                      disabled={unavailable}
                      onPress={() => onSubtitleSelect(track)}
                      accessibilityLabel={track.title ?? tr('player.subtitleFallback', { index: track.streamIndex + 1 })}
                    >
                      <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
                        {track.title ?? tr('player.subtitleFallback', { index: track.streamIndex + 1 })}
                        {badgeList.length > 0 ? ` · ${badgeList.join(' / ')}` : ''}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <View style={styles.divider} />
              <Text style={styles.label}>{tr('player.subtitleDelay')}</Text>
              {subtitleDelayDisabled ? (
                <Text style={styles.notice}>{tr('player.delayUnavailable')}</Text>
              ) : null}
              <DelayStepper
                valueMs={subtitleDelayMs}
                onChange={onSubtitleDelay}
                disabled={subtitleDelayDisabled}
                label={tr('player.subtitleDelay')}
              />
            </>
          )}
        </ScrollView>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  backdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  panel: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(18,18,18,0.88)',
  },
  tabs: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    paddingBottom: SPACING.m,
  },
  tab: { paddingHorizontal: SPACING.m, paddingVertical: SPACING.s },
  tabText: { color: COLORS.textPrimary, fontSize: FONT_SIZE.title, fontWeight: '600' },
  scroll: { flex: 1 },
  content: { paddingHorizontal: SPACING.l },
  label: { color: COLORS.textSecondary, fontSize: FONT_SIZE.body, marginBottom: SPACING.m },
  hint: { color: COLORS.textSecondary, fontSize: FONT_SIZE.body - 2, marginBottom: SPACING.m },
  optionRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: SPACING.l },
  option: { paddingVertical: SPACING.s },
  optionText: { color: COLORS.textPrimary, fontSize: FONT_SIZE.title },
  divider: { height: 1, backgroundColor: 'rgba(255,255,255,0.18)', marginVertical: SPACING.l },
  notice: { color: COLORS.warning, fontSize: FONT_SIZE.body - 2, marginBottom: SPACING.s },
  chipColumn: { gap: SPACING.s },
  chip: {
    paddingVertical: SPACING.m,
    paddingHorizontal: SPACING.m,
    borderRadius: 6,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
  },
  chipDisabled: { opacity: 0.45 },
  chipText: { color: COLORS.textPrimary, fontSize: FONT_SIZE.body },
  chipTextActive: { color: '#FFFFFF', fontWeight: '700' },
});