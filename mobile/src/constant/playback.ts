/**
 * 播放域常量（M1 文档 §4.2 + M2 文档 §4.7；设计文档 §7.2/§7.3/§7.5）。
 * M2 落直连播放：进度上报、续播、兜底已看、播放器交互间隔均收敛于此。
 */
import type { MessageKey } from '@/i18n/messages/zh';

/** 视频进度上报节流间隔（毫秒），见设计文档 §7.3 */
export const PROGRESS_REPORT_INTERVAL_MS = 10000;

/** 续播弹窗最小起始位置（毫秒）：断点 ≤ 音画同步延时 秒视为未开始，直接从头播，见设计文档 §7.3 */
export const RESUME_MIN_POSITION_MS = 10000;

/** 已看完成阈值：播放位置/时长 ≥ 0.95 视为完成（续播不再弹窗 + Stopped 兜底标记），见设计文档 §7.3 */
export const WATCHED_COMPLETION_RATIO = 0.95;

/** 控制层无操作自动隐藏间隔（毫秒） */
export const CONTROLS_AUTO_HIDE_MS = 5000;

/** 倍速档位（控制层倍速按钮菜单；1 为正常速） */
export const PLAYBACK_SPEED_LIST = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

/** 屏幕宽高比档位（设置抽屉视频页；default=contain 适配） */
export type VideoAspectKey = 'default' | 'stretch' | 'fill' | '16:9' | '4:3';

/** 宽高比选项固定顺序（参考图口径） */
export const VIDEO_ASPECT_LIST: readonly VideoAspectKey[] = ['default', 'stretch', 'fill', '16:9', '4:3'];

/**
 * 歌词区拖动 seek 灵敏度：区域全宽拖动对应的最大秒数（NowPlaying SeekDragArea 专用；
 * 视频播放页改由 settingsStore.seekSensitivitySeconds 档位驱动）
 */
export const SEEK_FULL_WIDTH_SECONDS = 90;

/** 滑动灵敏度步长（秒，设置抽屉视频页步进器；60–600 共 10 档） */
export const SEEK_SENSITIVITY_STEP_SECONDS = 60;

/** 滑动灵敏度最低档（秒，满屏宽拖动对应秒数下限；到档后 − 置灰） */
export const SEEK_SENSITIVITY_MIN_SECONDS = 60;

/** 滑动灵敏度最高档（秒，满屏宽拖动对应秒数上限；到档后 + 置灰） */
export const SEEK_SENSITIVITY_MAX_SECONDS = 600;

/** 滑动灵敏度默认档（秒；点数值框恢复值；视频播放页 GestureLayer 消费） */
export const DEFAULT_SEEK_SENSITIVITY_SECONDS = 120;

/** 长按倍速步长（设置抽屉视频页步进器；2–5 共 4 档） */
export const LONG_PRESS_SPEED_STEP = 1;

/** 长按倍速最低档（视频播放页长按起速倍率下限；到档后 − 置灰） */
export const LONG_PRESS_SPEED_MIN = 2;

/** 长按倍速最高档（视频播放页长按起速倍率上限；到档后 + 置灰） */
export const LONG_PRESS_SPEED_MAX = 5;

/** 长按倍速默认档（点数值框恢复值；长按期间临时覆盖会话倍速，松手恢复） */
export const DEFAULT_LONG_PRESS_SPEED = 3;

/** 片尾保护阈值（毫秒）：seek 目标距结尾不足该值视为「拖到片尾」，按自然播完收尾。
 *  直接 seek 到精确时长会触发 ExoPlayer 重置媒体源（重新请求文件头）并从 0 播放，
 *  且不触发 onEnd，表现为「拖到最后从头播放」 */
export const SEEK_END_GUARD_MS = 1000;

/** 延时调节步长（毫秒，M8 音画同步延时步进器；对齐 mpv 默认 0.1s） */
export const DELAY_STEP_MS = 100;

/** 延时调节上下限（毫秒，±10s clamp；mpv 无硬上限，UI 侧收敛） */
export const DELAY_LIMIT_MS = 10000;

/** Stopped 上报失败重试延迟（毫秒） */
export const STOPPED_RETRY_DELAY_MS = 2000;

/** 相似推荐条数上限 */
export const SIMILAR_LIMIT = 12;

/** 演员横滑行人数上限 */
export const CAST_ROW_LIMIT = 20;

/** 烧录字幕重启提示文案（SessionRestartOverlay），见设计文档 §8.2 */
export const BURN_IN_RESTART_NOTICE: MessageKey = 'playback.burnInRestart';

/** 分辨率切换重启提示文案 */
export const RESOLUTION_RESTART_NOTICE: MessageKey = 'playback.resolutionRestart';

/** 音轨切换（转码重启路径）提示文案（M3 §4.6.2 switchAudioTrack 走重启增强） */
export const AUDIO_TRACK_RESTART_NOTICE: MessageKey = 'playback.audioRestart';

/** 自动连播下一集浮层提示文案（M4 §4.4：natural_end 的 EPISODE 分支换源续播） */
export const AUTO_NEXT_RESTART_NOTICE: MessageKey = 'playback.autoNextRestart';

/** 重启会话 resolve 失败自动重试前等待（毫秒），见 M3 §4.11 */
export const RESTART_RESOLVE_RETRY_DELAY_MS = 500;

/**
 * 默认字幕语言偏好（服务器 MediaStream.Language 为 ISO 639-2 三字码）；
 * settingsStore.preferredSubtitleLang 默认 null 时取本值，见设计文档 §11「文本轨优先策略」。
 */
export const DEFAULT_SUBTITLE_LANGUAGE = 'chi';
