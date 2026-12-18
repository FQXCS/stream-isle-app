/**
 * 横竖屏切换后的单元格重挂 epoch（播放页横屏返回库页修复）：
 * Player 页锁 LANDSCAPE 会让后台仍挂载的库页 FlashList 经历横竖屏重排，
 * 返回竖屏后部分单元格的原生点击回调会错位到上一行（点 A 打开上一行的视频）。
 * 屏幕失焦期间若窗口尺寸发生过变化，回到焦点时递增 epoch，列表把 epoch 拼入
 * 单元格 key 强制重挂单元格与原生视图，恢复正确的点击绑定。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useWindowDimensions } from 'react-native';

/** 返回当前屏幕的单元格重挂 epoch（发生横竖屏切换后回到焦点时 +1） */
export function useOrientationResetEpoch(): number {
  const { width, height } = useWindowDimensions();
  // 记录窗口尺寸变化次数（含横屏→竖屏往返两次变化）
  const sizeChangeCountRef = useRef(0);
  const prevSizeRef = useRef(`${width}x${height}`);
  useEffect(() => {
    const nextSize = `${width}x${height}`;
    if (prevSizeRef.current !== nextSize) {
      prevSizeRef.current = nextSize;
      sizeChangeCountRef.current += 1;
    }
  }, [width, height]);
  // 已消费的尺寸变化次数：回到焦点时若期间有变化则递增 epoch
  const appliedSizeChangeRef = useRef(0);
  const [epoch, setEpoch] = useState(0);
  useFocusEffect(
    useCallback(() => {
      if (appliedSizeChangeRef.current !== sizeChangeCountRef.current) {
        appliedSizeChangeRef.current = sizeChangeCountRef.current;
        setEpoch((value) => value + 1);
      }
    }, [])
  );
  return epoch;
}
