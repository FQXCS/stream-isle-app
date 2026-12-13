/**
 * 手机镜像页播控面板（R2，开发文档 §4.7 / 遥控设计 §8.2）：
 * TV 播放态（state.playback 非空）自动显示；指令经 play 消息上行（toggle/seek/seekBy/back），
 * 位置显示与 TV 进度 1s 同步（编排器节流口径）；拖动复用播放页 SeekBar（松手提交）。
 * 可收起（收起态留小胶囊展开），TV 播放结束/退出播放页 → 上层自动卸载。
 */
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppIcon } from '@/component/AppIcon';
import { COLORS, FONT_SIZE, SPACING } from '@/constant/theme';
import { useT } from '@/i18n';
import { SeekBar } from '@/page/player/components/SeekBar';

import type { RemoteViewState } from '../../../../modules/expo-remote-view';

/** 播放快照（state.playback 非空形态） */
type PlaybackSnapshot = NonNullable<RemoteViewState['playback']>;

interface PlaybackPanelProps {
  playback: PlaybackSnapshot;
  /** 播放/暂停切换 */
  onToggle(): void;
  /** 相对步进（毫秒，±10s） */
  onSeekBy(deltaMs: number): void;
  /** 绝对位置提交（SeekBar 松手） */
  onSeek(positionMs: number): void;
  /** TV 播放页返回（BACK 同逻辑） */
  onBack(): void;
}

/** ±10s 步进（遥控设计 §8.2 口径，与 TV 键层 TV_SEEK_STEP_MS 一致） */
const SEEK_STEP_MS = 10_000;

/** 时长格式化：mm:ss（≥1h 为 h:mm:ss） */
function formatTime(ms: number): string {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const seconds = totalSeconds % 60;
  const minutes = Math.floor(totalSeconds / 60) % 60;
  const hours = Math.floor(totalSeconds / 3600);
  const pad = (value: number): string => String(value).padStart(2, '0');
  return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}

export function PlaybackPanel({ playback, onToggle, onSeekBy, onSeek, onBack }: PlaybackPanelProps) {
  const tr = useT();
  const insets = useSafeAreaInsets();
  /** 收起态（默认展开；父层以 key=itemId 挂载：切换播放条目即重挂复位） */
  const [collapsed, setCollapsed] = useState(false);
  /** 拖动预览位置（null=未拖动，显示实时位置） */
  const [dragPreviewMs, setDragPreviewMs] = useState<number | null>(null);

  const displayPositionMs = dragPreviewMs ?? playback.positionMs;
  const isPlaying = playback.status === 'playing';

  if (collapsed) {
    return (
      <Pressable
        style={[styles.collapsedPill, { bottom: insets.bottom + SPACING.m }]}
        onPress={() => setCollapsed(false)}
        accessibilityRole="button"
        accessibilityLabel={tr('remote.panelExpand')}
      >
        <AppIcon name="chevronUp" size={16} color={COLORS.textPrimary} />
        <Text style={styles.collapsedText} numberOfLines={1}>
          {playback.name}
        </Text>
      </Pressable>
    );
  }

  return (
    <View style={[styles.panel, { paddingBottom: insets.bottom + SPACING.s }]}>
      {/* 标题行：剧名/集名 + 收起 */}
      <View style={styles.titleRow}>
        <Text style={styles.title} numberOfLines={1}>
          {playback.name}
        </Text>
        <Pressable
          style={styles.iconButton}
          onPress={() => setCollapsed(true)}
          accessibilityRole="button"
          accessibilityLabel={tr('remote.panelCollapse')}
        >
          <AppIcon name="chevronDown" size={20} color={COLORS.textPrimary} />
        </Pressable>
      </View>
      {/* 进度：SeekBar 拖动预览 → 松手提交 seek（与播放页同交互口径） */}
      <View style={styles.seekRow}>
        <Text style={styles.time}>{formatTime(displayPositionMs)}</Text>
        <View style={styles.seekBarWrap}>
          <SeekBar
            positionMs={displayPositionMs}
            bufferedMs={displayPositionMs}
            durationMs={playback.durationMs}
            onPreview={setDragPreviewMs}
            onSeek={(ms) => {
              setDragPreviewMs(null);
              onSeek(ms);
            }}
          />
        </View>
        <Text style={styles.time}>{formatTime(playback.durationMs)}</Text>
      </View>
      {/* 按钮行：TV 返回 / -10s / 播放暂停 / +10s */}
      <View style={styles.controlsRow}>
        <Pressable
          style={styles.iconButton}
          onPress={onBack}
          accessibilityRole="button"
          accessibilityLabel={tr('remote.panelBack')}
        >
          <AppIcon name="back" size={20} color={COLORS.textPrimary} />
        </Pressable>
        <Pressable
          style={styles.stepButton}
          onPress={() => onSeekBy(-SEEK_STEP_MS)}
          accessibilityRole="button"
          accessibilityLabel={tr('remote.seekBack10')}
        >
          <Text style={styles.stepText}>-10s</Text>
        </Pressable>
        <Pressable
          style={styles.playButton}
          onPress={onToggle}
          accessibilityRole="button"
          accessibilityLabel={tr('remote.playPause')}
        >
          <AppIcon name={isPlaying ? 'pause' : 'play'} size={22} color={COLORS.textPrimary} />
        </Pressable>
        <Pressable
          style={styles.stepButton}
          onPress={() => onSeekBy(SEEK_STEP_MS)}
          accessibilityRole="button"
          accessibilityLabel={tr('remote.seekForward10')}
        >
          <Text style={styles.stepText}>+10s</Text>
        </Pressable>
        {/* 占位保持按钮行视觉对称 */}
        <View style={styles.iconButton} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: SPACING.m,
    paddingTop: SPACING.s,
    gap: SPACING.xs,
    backgroundColor: 'rgba(0,0,0,0.75)',
  },
  titleRow: { flexDirection: 'row', alignItems: 'center' },
  title: { flex: 1, color: COLORS.textPrimary, fontSize: FONT_SIZE.body, fontWeight: '600' },
  seekRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.s },
  seekBarWrap: { flex: 1 },
  time: { color: 'rgba(255,255,255,0.75)', fontSize: FONT_SIZE.caption, fontVariant: ['tabular-nums'] },
  controlsRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  iconButton: { padding: SPACING.s, minWidth: 44, alignItems: 'center' },
  stepButton: { padding: SPACING.s, minWidth: 60, alignItems: 'center' },
  stepText: { color: COLORS.textPrimary, fontSize: FONT_SIZE.body, fontWeight: '600' },
  playButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.16)',
  },
  collapsedPill: {
    position: 'absolute',
    right: SPACING.m,
    maxWidth: '60%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    paddingHorizontal: SPACING.m,
    paddingVertical: SPACING.s,
    borderRadius: 20,
    backgroundColor: 'rgba(0,0,0,0.75)',
  },
  collapsedText: { color: COLORS.textPrimary, fontSize: FONT_SIZE.caption, flexShrink: 1 },
});
