/**
 * 滑动灵敏度步进器（设置抽屉视频页；样式对齐 DelayStepper）：数值框（点按恢复默认档）+ −/+ 分段按钮。
 * 范围 SEEK_SENSITIVITY_MIN_SECONDS~SEEK_SENSITIVITY_MAX_SECONDS、步长 SEEK_SENSITIVITY_STEP_SECONDS；
 * 到边界后对应按钮置灰（clamp 收口在 settingsStore.setSeekSensitivity）。
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';

import {
  DEFAULT_SEEK_SENSITIVITY_SECONDS,
  SEEK_SENSITIVITY_MAX_SECONDS,
  SEEK_SENSITIVITY_MIN_SECONDS,
  SEEK_SENSITIVITY_STEP_SECONDS,
} from '@/constant/playback';
import { COLORS, FONT_SIZE, SPACING } from '@/constant/theme';
import { useT } from '@/i18n';

interface SeekSensitivityStepperProps {
  /** 当前灵敏度（秒，满屏宽拖动对应的最大秒数） */
  valueSeconds: number;
  onChange: (seconds: number) => void;
  /** 无障碍语义名（如「滑动灵敏度」） */
  label: string;
}

export function SeekSensitivityStepper({
  valueSeconds,
  onChange,
  label,
}: SeekSensitivityStepperProps) {
  const tr = useT();
  // 档位序号：最低档为 1、按步长递增（数值框只显示档位，不显示秒数）
  const level = (valueSeconds - SEEK_SENSITIVITY_MIN_SECONDS) / SEEK_SENSITIVITY_STEP_SECONDS + 1;
  const valueText = tr('player.seekSensitivityValue', { value: level });
  const stepSeconds = SEEK_SENSITIVITY_STEP_SECONDS;
  // 到边界置灰：最低档不可再减、最高档不可再加
  const atMin = valueSeconds <= SEEK_SENSITIVITY_MIN_SECONDS;
  const atMax = valueSeconds >= SEEK_SENSITIVITY_MAX_SECONDS;

  return (
    <View style={styles.row}>
      {/* 点数值框恢复默认档 */}
      <Pressable
        style={styles.valueBox}
        onPress={() => onChange(DEFAULT_SEEK_SENSITIVITY_SECONDS)}
        accessibilityLabel={tr('player.seekSensitivityReset', { label, value: valueText })}
      >
        <Text style={styles.valueText}>{valueText}</Text>
      </Pressable>
      <View style={styles.stepGroup}>
        <Pressable
          style={[styles.stepButton, atMin && styles.stepButtonDisabled]}
          onPress={() => onChange(valueSeconds - SEEK_SENSITIVITY_STEP_SECONDS)}
          disabled={atMin}
          accessibilityLabel={tr('player.delayDecrease', { label, step: stepSeconds })}
        >
          <Text style={styles.stepText}>−</Text>
        </Pressable>
        <View style={styles.stepDivider} />
        <Pressable
          style={[styles.stepButton, atMax && styles.stepButtonDisabled]}
          onPress={() => onChange(valueSeconds + SEEK_SENSITIVITY_STEP_SECONDS)}
          disabled={atMax}
          accessibilityLabel={tr('player.delayIncrease', { label, step: stepSeconds })}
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
