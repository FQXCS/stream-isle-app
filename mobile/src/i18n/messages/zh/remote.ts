/**
 * 手机镜像遥控领域文案（zh 真源；遥控设计 §7.1）。
 * 维护范围：TV 配对页（tv/src/page/remote）与手机遥控页（Task 7 增量 key 落同领域）。
 * 设置入口文案在 base.ts settings.tvRemote*（双端共用）。
 */
import type { Message } from '@/i18n/types';

export const zhRemote = {
  // —— TV 配对页 ——
  'remote.title': '手机遥控',
  'remote.guide': '用手机 Stream Isle 扫码配对，即可遥控电视',
  'remote.address': '地址',
  'remote.tokenLabel': '配对码',
  'remote.deviceSection': '已连接设备',
  'remote.emptyDevices': '暂无设备连接',
  'remote.kick': '断开',
  'remote.reset': '重置配对',
  'remote.resetConfirmTitle': '重置配对？',
  'remote.resetConfirmDesc': '重置后所有已配对手机将断开，需重新扫码配对',
  'remote.resetDone': '配对已重置，已配对手机需重新扫码',
  'remote.startFailed': '遥控服务启动失败',
  'remote.ipFailed': '无法获取 TV 的 IP 地址',
  // —— 手机配对页（RemoteScreen，Task 7） ——
  'remote.scanPair': '扫码配对',
  'remote.scanHint': '将 TV 配对二维码对准框内，识别后自动连接',
  'remote.cameraDenied': '未获得相机权限，无法扫码，请在系统设置中开启',
  'remote.connecting': '连接中…',
  'remote.returnMirror': '返回镜像',
  'remote.debugSection': '调试直连',
  'remote.debugHostPlaceholder': 'TV IP 地址',
  'remote.debugTokenPlaceholder': '配对码（TV 配对页文字读取）',
  'remote.debugConnect': '连接',
  // —— 连接失败分类（R1 最小集，R3 补全） ——
  'remote.errAuth': '配对码错误，请重新扫描 TV 配对二维码',
  'remote.errFull': '连接设备数已满，请在 TV 端断开部分设备后重试',
  'remote.errVersion': '协议版本不匹配，请将两端升级到同一版本',
  'remote.errUnreachable': '无法连接 TV，请确认手机与 TV 在同一局域网且 TV 遥控服务已开启',
  'remote.errTimeout': '连接超时，请检查网络（路由器 AP 隔离可能禁止设备互访）',
  'remote.errGeneric': '连接失败：{reason}',
  // —— 手机镜像页（MirrorScreen，Task 7） ——
  'remote.tvBack': 'TV 返回',
  'remote.disconnect': '断开',
  'remote.disconnectedTitle': '连接已断开',
  'remote.disconnectedDesc': '与 TV 的连接已断开：{reason}',
  // —— 手机键盘接力（KeyboardSheet，R2） ——
  'remote.keyboardTitle': '在手机上输入，同步到电视',
  'remote.keyboardSend': '发送',
  'remote.fieldSearch': '搜索词',
  'remote.fieldLoginUsername': '用户名',
  'remote.fieldLoginPassword': '密码',
  'remote.fieldServerAddress': '服务器地址',
  // —— 手机播控面板（PlaybackPanel，R2） ——
  'remote.playPause': '播放/暂停',
  'remote.seekBack10': '后退 10 秒',
  'remote.seekForward10': '前进 10 秒',
  'remote.panelBack': '电视返回',
  'remote.panelCollapse': '收起播控面板',
  'remote.panelExpand': '展开播控面板',
  // —— 记住设备与连接态（R3） ——
  'remote.savedSection': '记住的设备',
  'remote.savedConnect': '连接',
  'remote.savedForget': '删除',
  'remote.savedNeedRescan': '该设备的配对信息已失效，请重新扫码配对',
  'remote.badgeConnected': '已连接',
} as const satisfies Record<string, Message>;

export type RemoteMessageKey = keyof typeof zhRemote;