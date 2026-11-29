/**
 * 镜像遥控顶栏（遥控设计 §8.2 / plan §4.6 R1）：镜像页沉浸覆盖层。
 * TV 名 / 返回按钮（发 key.back）/ 断开按钮（disconnect + goBack）。
 * 固定深色调（沉浸页口径，照 Player/NowPlaying 白名单）；R1 常驻，自动隐藏随 R2 播控面板补。
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AppIcon } from '@/component/AppIcon';
import { COLORS, FONT_SIZE, SPACING } from '@/constant/theme';
import { useT } from '@/i18n';

interface MirrorTopBarProps {
  /** TV 名（welcome.name） */
  name: string;
  /** 返回回调（向 TV 发 key.back） */
  onBack: () => void;
  /** 断开回调（disconnect + goBack） */
  onDisconnect: () => void;
}

/** 顶栏按钮触达内边距（图标按钮最小触达区） */
const BUTTON_HIT_PADDING = SPACING.s;

export function MirrorTopBar({ name, onBack, onDisconnect }: MirrorTopBarProps) {
  const tr = useT();
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingTop: insets.top + SPACING.s }]}>
      {/* 返回：向 TV 发 key.back（非手机导航返回）；纯图标按钮补无障碍语义 */}
      <Pressable
        style={styles.button}
        onPress={onBack}
        accessibilityRole="button"
        accessibilityLabel={tr('remote.tvBack')}
      >
        <AppIcon name="back" size={22} color={COLORS.textPrimary} />
      </Pressable>
      <Text style={styles.name} numberOfLines={1}>
        {name}
      </Text>
      {/* 断开：主动断连并回配对页 */}
      <Pressable
        style={styles.disconnect}
        onPress={onDisconnect}
        accessibilityRole="button"
        accessibilityLabel={tr('remote.disconnect')}
      >
        <AppIcon name="linkBreak" size={18} color={COLORS.danger} />
        <Text style={styles.disconnectText}>{tr('remote.disconnect')}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.m,
    paddingHorizontal: SPACING.m,
    paddingBottom: SPACING.s,
    // 半透明黑底（沉浸页固定深色口径，照 Player 覆盖层先例）
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  button: { padding: BUTTON_HIT_PADDING },
  name: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: FONT_SIZE.title,
    fontWeight: '600',
  },
  disconnect: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    padding: BUTTON_HIT_PADDING,
  },
  disconnectText: { color: COLORS.danger, fontSize: FONT_SIZE.body, fontWeight: '600' },
});