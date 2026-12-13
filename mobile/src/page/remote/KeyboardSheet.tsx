/**
 * 手机镜像页键盘覆盖层（R2，开发文档 §4.7 / 遥控设计 §7.3）：
 * TV 输入框聚焦（state.input.active）时自动弹出；真键盘输入经 onChangeText 发全量值
 * （TV 侧 remoteInput.applyRemoteText 应用），回车/发送 → submit（TV 侧复用既有提交逻辑）。
 * 激活瞬间清空本地值（TV 不回显字段内容，密码隐私）；TV 失焦/切屏 → 上层直接卸载。
 */
import { useState } from 'react';
import { StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { COLORS, FONT_SIZE, SPACING } from '@/constant/theme';
import type { InputField } from '@/constant/remote';
import { useT } from '@/i18n';

interface KeyboardSheetProps {
  /** 当前 TV 聚焦字段（决定标签文案与 secure） */
  field: InputField;
  /** 是否密码框（secureTextEntry） */
  secure: boolean;
  /** 全量值变更（每次输入即发，TV 侧实时同步） */
  onText(value: string): void;
  /** 提交（回车/发送按钮；TV 侧触发既有提交逻辑） */
  onSubmit(): void;
}

/** 字段 → 文案 key（i18n 收敛，禁散落字面量） */
const FIELD_LABEL_KEY = {
  search: 'remote.fieldSearch',
  loginUsername: 'remote.fieldLoginUsername',
  loginPassword: 'remote.fieldLoginPassword',
  serverAddress: 'remote.fieldServerAddress',
} as const;

export function KeyboardSheet({ field, secure, onText, onSubmit }: KeyboardSheetProps) {
  const tr = useT();
  const insets = useSafeAreaInsets();
  // 本地值（父层以 key=field 挂载：字段切换即重挂，天然清空并重新 autoFocus）
  const [value, setValue] = useState('');

  const handleChange = (next: string) => {
    setValue(next);
    onText(next);
  };

  return (
    <View style={[styles.sheet, { paddingBottom: insets.bottom + SPACING.m }]}>
      <View style={styles.row}>
        <Text style={styles.label}>{tr('remote.keyboardTitle')}</Text>
        <Text style={styles.fieldLabel}>{tr(FIELD_LABEL_KEY[field])}</Text>
      </View>
      <View style={styles.inputRow}>
        <TextInput
          style={styles.input}
          value={value}
          onChangeText={handleChange}
          secureTextEntry={secure}
          autoFocus
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="send"
          onSubmitEditing={onSubmit}
          placeholder={tr(FIELD_LABEL_KEY[field])}
          placeholderTextColor="rgba(255,255,255,0.4)"
          accessibilityLabel={tr(FIELD_LABEL_KEY[field])}
        />
        <Text
          style={styles.sendButton}
          onPress={onSubmit}
          accessibilityRole="button"
          accessibilityLabel={tr('remote.keyboardSend')}
        >
          {tr('remote.keyboardSend')}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: SPACING.m,
    paddingTop: SPACING.m,
    gap: SPACING.s,
    backgroundColor: 'rgba(0,0,0,0.85)',
  },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  label: { color: 'rgba(255,255,255,0.7)', fontSize: FONT_SIZE.caption },
  fieldLabel: { color: COLORS.textPrimary, fontSize: FONT_SIZE.body, fontWeight: '600' },
  inputRow: { flexDirection: 'row', alignItems: 'center', gap: SPACING.s },
  input: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    paddingHorizontal: SPACING.m,
    color: COLORS.textPrimary,
    backgroundColor: 'rgba(255,255,255,0.12)',
    fontSize: FONT_SIZE.body,
  },
  sendButton: {
    minWidth: 72,
    height: 44,
    lineHeight: 44,
    textAlign: 'center',
    borderRadius: 10,
    overflow: 'hidden',
    backgroundColor: COLORS.textPrimary,
    color: COLORS.bg,
    fontSize: FONT_SIZE.body,
    fontWeight: '600',
  },
});
