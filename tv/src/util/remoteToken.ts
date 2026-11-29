/**
 * TV 遥控配对 token（遥控设计 §4.1 D8 / plan §4.5）：128-bit 密码学随机 hex，expo-secure-store 持久。
 * 配对凭证独立于登录态（服务常驻，退出登录/切换账号不清 token）；重置 = 重新生成 = 吊销全部已配对手机。
 * 风格照 mobile tokenVault：SecureStore 持久副本 + 内存运行时主副本（分隔符合法字符见 storage.ts 注）。
 */
import * as Crypto from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';

import { REMOTE_TOKEN_STORE_KEY } from '@/constant/storage';

/** token 字节数（128-bit = 16 字节 → 32 位 hex，与 parseRemoteUri 校验口径一致） */
const TOKEN_BYTES = 16;

/** 每字节 hex 位数（补零用） */
const HEX_DIGITS_PER_BYTE = 2;

/** 内存主副本（冷启动首次 getOrCreateToken 回填，避免重复读 SecureStore） */
let memoryToken: string | null = null;

/** 生成 128-bit 密码学随机 token（32 位小写 hex；CSPRNG 保证配对凭证不可预测） */
async function generateToken(): Promise<string> {
  const bytes = await Crypto.getRandomBytesAsync(TOKEN_BYTES);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(HEX_DIGITS_PER_BYTE, '0')).join('');
}

/** 读配对 token：内存命中直返；未命中回源 SecureStore，无则生成并落盘（TV 首次启动服务） */
export async function getOrCreateToken(): Promise<string> {
  if (memoryToken !== null) {
    return memoryToken;
  }
  const persisted = await SecureStore.getItemAsync(REMOTE_TOKEN_STORE_KEY);
  if (persisted !== null) {
    memoryToken = persisted;
    return persisted;
  }
  const token = await generateToken();
  await SecureStore.setItemAsync(REMOTE_TOKEN_STORE_KEY, token);
  memoryToken = token;
  return token;
}

/** 重置配对 token：重新生成并落盘（吊销语义——旧 token 在线客户端由 restartRemoteHost 全断） */
export async function regenerateToken(): Promise<string> {
  const token = await generateToken();
  await SecureStore.setItemAsync(REMOTE_TOKEN_STORE_KEY, token);
  memoryToken = token;
  return token;
}