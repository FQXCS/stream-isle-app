/** Phone mirroring remote-control domain messages (en; remote design §7.1). */
import type { Message } from '@/i18n/types';
import type { RemoteMessageKey } from '@/i18n/messages/zh/remote';

export const enRemote: Record<RemoteMessageKey, Message> = {
  // —— TV pairing screen ——
  'remote.title': 'Phone Remote',
  'remote.guide': 'Scan with Stream Isle on your phone to pair and control the TV',
  'remote.address': 'Address',
  'remote.tokenLabel': 'Pairing code',
  'remote.deviceSection': 'Connected devices',
  'remote.emptyDevices': 'No devices connected',
  'remote.kick': 'Disconnect',
  'remote.reset': 'Reset pairing',
  'remote.resetConfirmTitle': 'Reset pairing?',
  'remote.resetConfirmDesc': 'All paired phones will be disconnected and must scan again to pair',
  'remote.resetDone': 'Pairing reset; paired phones must scan again',
  'remote.startFailed': 'Remote service failed to start',
  'remote.ipFailed': 'Unable to get the TV IP address',
  // —— Phone pairing screen (RemoteScreen, Task 7) ——
  'remote.scanPair': 'Scan to pair',
  'remote.scanHint': 'Point at the pairing QR code on your TV; it connects automatically',
  'remote.cameraDenied': 'Camera permission denied; enable it in system settings to scan',
  'remote.connecting': 'Connecting…',
  'remote.returnMirror': 'Return to mirror',
  'remote.debugSection': 'Debug direct connect',
  'remote.debugHostPlaceholder': 'TV IP address',
  'remote.debugTokenPlaceholder': 'Pairing code (read from TV pairing screen)',
  'remote.debugConnect': 'Connect',
  // —— Connect failure classification (R1 minimal set, completed in R3) ——
  'remote.errAuth': 'Wrong pairing code; scan the TV pairing QR code again',
  'remote.errFull': 'Too many connected devices; disconnect some on the TV and retry',
  'remote.errVersion': 'Protocol version mismatch; update both ends to the same version',
  'remote.errUnreachable': 'Cannot reach the TV; ensure phone and TV are on the same LAN and the TV remote service is on',
  'remote.errTimeout': 'Connection timed out; check the network (router AP isolation may block device-to-device traffic)',
  'remote.errGeneric': 'Connection failed: {reason}',
  // —— Phone mirror screen (MirrorScreen, Task 7) ——
  'remote.tvBack': 'TV back',
  'remote.disconnect': 'Disconnect',
  'remote.disconnectedTitle': 'Disconnected',
  'remote.disconnectedDesc': 'Connection to the TV was lost: {reason}',
  // —— Phone keyboard relay (KeyboardSheet, R2) ——
  'remote.keyboardTitle': 'Type on your phone, synced to the TV',
  'remote.keyboardSend': 'Send',
  'remote.fieldSearch': 'Search term',
  'remote.fieldLoginUsername': 'Username',
  'remote.fieldLoginPassword': 'Password',
  'remote.fieldServerAddress': 'Server address',
  // —— Phone playback panel (PlaybackPanel, R2) ——
  'remote.playPause': 'Play/Pause',
  'remote.seekBack10': 'Back 10 seconds',
  'remote.seekForward10': 'Forward 10 seconds',
  'remote.panelBack': 'TV back',
  'remote.panelCollapse': 'Collapse playback panel',
  'remote.panelExpand': 'Expand playback panel',
  // —— Remembered devices & connection state (R3) ——
  'remote.savedSection': 'Remembered TVs',
  'remote.savedConnect': 'Connect',
  'remote.savedForget': 'Remove',
  'remote.savedNeedRescan': 'Pairing info for this TV is no longer valid; scan the QR code again',
  'remote.badgeConnected': 'Connected',
};