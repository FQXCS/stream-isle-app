/**
 * 每设备配对 token 的 SecureStore 读写（R3，开发文档 §4.8）：
 * - token 是安全凭证，不进 MMKV（沿用 accountStore「Token 不进 MMKV」先例）；
 * - SecureStore key 仅允许字母数字与 `.` `-` `_`（冒号会直接抛错，见 constant/storage.ts 注释），
 *   故以 tvId=`host:port` 派生时对 host 做字符清洗：`remote-token_{safeHost}_{port}`。
 */
import * as SecureStore from 'expo-secure-store';

/** tvId（host:port）→ SecureStore 合法 key */
export function remoteDeviceTokenKey(tvId: string): string {
  const [host, port] = tvId.split(':');
  const safeHost = (host ?? '').replace(/[^A-Za-z0-9.-]/g, '-');
  return `remote-token_${safeHost}_${port ?? ''}`;
}

/** 保存设备配对 token */
export async function saveRemoteDeviceToken(tvId: string, token: string): Promise<void> {
  await SecureStore.setItemAsync(remoteDeviceTokenKey(tvId), token);
}

/** 读取设备配对 token（无记录返回 null） */
export async function getRemoteDeviceToken(tvId: string): Promise<string | null> {
  return SecureStore.getItemAsync(remoteDeviceTokenKey(tvId));
}

/** 删除设备配对 token（与 remoteStore 记录同步删除） */
export async function removeRemoteDeviceToken(tvId: string): Promise<void> {
  await SecureStore.deleteItemAsync(remoteDeviceTokenKey(tvId));
}
