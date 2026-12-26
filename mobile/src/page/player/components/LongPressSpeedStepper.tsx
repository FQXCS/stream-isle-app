/**
 * 长按倍速步进器（设置抽屉视频页；样式对齐 SeekSensitivityStepper）：数值框（点按恢复默认档）+ −/+ 分段按钮。
 * 范围 LONG_PRESS_SPEED_MIN~LONG_PRESS_SPEED_MAX、步长 LONG_PRESS_SPEED_STEP；
 * 到边界后对应按钮置灰（clamp 收口在 settingsStore.setLongPressSpeed）。
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  DEFAULT_LONG_PRESS_SPEED,
  LONG_PRESS_SPEED_MAX,
  LONG_PRESS_SPEED_MIN,
  LONG_PRESS_SPEED_STEP,
} from '@/constant/playback';
import { COLORS, FONT_SIZE, SPACING } from '@/constant/theme';
import { useT } from '@/i18n';
import { formatPlaybackSpeed } from '@/util/format';

interface LongPressSpeedStepperProps {
  /** 当前长按倍速（倍率，长按期间临时生效） */
  value: number;
  onChange: (speed: number) => void;
  /** 无障碍语义名（如「长按倍速」） */
  label: string;
}

export function LongPressSpeedStepper({
  value,
  onChange,
  label,
}: LongPressSpeedStepperProps) {
  const tr = useT();
  // 数值框显示倍率标签（与控制层倍速按钮同口径，如 3.0X）
  const valueText = formatPlaybackSpeed(value);
  const step = LONG_PRESS_SPEED_STEP;
  // 到边界置灰：最低档不可再减、最高档不可再加
  const atMin = value <= LONG_PRESS_SPEED_MIN;
  const atMax = value >= LONG_PRESS_SPEED_MAX;

  return (
    <View style={styles.row}>
      {/* 点数值框恢复默认档 */}
      <Pressable
        style={styles.valueBox}
        onPress={() => onChange(DEFAULT_LONG_PRESS_SPEED)}
        accessibilityLabel={tr('player.longPressSpeedReset', { label, value: valueText })}
      >
        <Text style={styles.valueText}>{valueText}</Text>
      </Pressable>
      <View style={styles.stepGroup}>
        <Pressable
          style={[styles.stepButton, atMin && styles.stepButtonDisabled]}
          onPress={() => onChange(value - LONG_PRESS_SPEED_STEP)}
          disabled={atMin}
          accessibilityLabel={tr('player.longPressSpeedDecrease', { label, step })}
        >
          <Text style={styles.stepText}>−</Text>
        </Pressable>
        <View style={styles.stepDivider} />
        <Pressable
          style={[styles.stepButton, atMax && styles.stepButtonDisabled]}
          onPress={() => onChange(value + LONG_PRESS_SPEED_STEP)}
          disabled={atMax}
          accessibilityLabel={tr('player.longPressSpeedIncrease', { label, step })}
        >
          <Text style={styles.stepText}>+</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: SPACING.m },
  valueBox: {
    minWidth: 96,
    paddingVertical: SPACING.m,
    paddingHorizontal: SPACING.m,
    borderRadius: 6,
    backgroundColor: 'rgba(255,255,255,0.12)',
    alignItems: 'center',
  },
  valueText: { color: COLORS.textPrimary, fontSize: FONT_SIZE.title },
  stepGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 6,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  stepButton: { paddingVertical: SPACING.m, paddingHorizontal: SPACING.l },
  stepButtonDisabled: { opacity: 0.45 },
  stepText: { color: COLORS.textPrimary, fontSize: FONT_SIZE.title },
  stepDivider: { width: 1, height: FONT_SIZE.title, backgroundColor: 'rgba(255,255,255,0.18)' },
});
