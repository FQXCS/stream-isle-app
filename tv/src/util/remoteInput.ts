/**
 * TV 遥控输入态桥（R2，开发文档 §4.7 / 遥控设计 §7.3）：
 * TV 输入框聚焦态的唯一真相。TextInput 的 onFocus/onBlur 写入本桥；编排器（remoteHost）
 * 订阅本桥广播 input 状态并 poke；手机 text/submit 指令经编排器分发到 applyRemoteText / emitSubmit。
 *
 * - focusField 记录 field/secure 与所在路由（跨路由切换时编排器据此主动清除，不依赖 onBlur 必达）；
 * - applyRemoteText 只接受当前聚焦 field 的全量值（手机端每次变更发全量值，字段均短）；
 * - subscribeField 回调只在该 field 为当前聚焦目标时触发（同页多输入框不会串值）。
 */
import { createStore } from 'zustand/vanilla';

import type { InputField } from '@/constant/remote';
import { navigationRef } from '@tv/navigation/navigationRef';

interface RemoteInputState {
  /** 当前聚焦 field（null=无输入框聚焦） */
  field: InputField | null;
  /** 是否安全输入（密码框；手机端据此 secureTextEntry） */
  secure: boolean;
  /** focus 时所在路由名（跨路由自动清除依据） */
  route: string;
  /** 最近一次手机下发的全量值 */
  value: string;
  /** 值变更序号（订阅判重） */
  seq: number;
}

/** 输入态 store（vanilla；screens 与编排器共用） */
export const remoteInputStore = createStore<RemoteInputState>(() => ({
  field: null,
  secure: false,
  route: '',
  value: '',
  seq: 0,
}));

/** TextInput onFocus：记录聚焦 field 与所在路由（onboarding 直渲非栈内 → 空串路由） */
export function focusField(field: InputField, secure: boolean): void {
  const route = navigationRef.isReady() ? (navigationRef.getCurrentRoute()?.name ?? '') : '';
  remoteInputStore.setState({ field, secure, route });
}

/** TextInput onBlur / 页面卸载：仅清除本 field（已被其他输入框接手时不动） */
export function blurField(field: InputField): void {
  const state = remoteInputStore.getState();
  if (state.field !== field) {
    return;
  }
  remoteInputStore.setState({ field: null, secure: false, route: '' });
}

/** 当前输入态快照（编排器组装 state.input） */
export function getActiveInput(): { field: InputField | null; secure: boolean; route: string } {
  const state = remoteInputStore.getState();
  return { field: state.field, secure: state.secure, route: state.route };
}

/** 应用手机下发的全量值（仅当前聚焦 field 生效；焦点已移走的陈旧指令丢弃） */
export function applyRemoteText(field: InputField, value: string): void {
  const state = remoteInputStore.getState();
  if (state.field !== field) {
    return;
  }
  remoteInputStore.setState({ value, seq: state.seq + 1 });
}

/** 订阅本 field 的远端值变更（只在该 field 为当前聚焦目标时回调） */
export function subscribeField(field: InputField, cb: (value: string) => void): () => void {
  let lastSeq = remoteInputStore.getState().seq;
  return remoteInputStore.subscribe((state) => {
    if (state.seq === lastSeq) {
      return;
    }
    lastSeq = state.seq;
    if (state.field === field) {
      cb(state.value);
    }
  });
}

/** 提交监听表（field → 回调集合；同页多输入框互不干扰） */
const submitListeners = new Map<InputField, Set<() => void>>();

/** 订阅本 field 的远端提交（回车/发送） */
export function subscribeSubmit(field: InputField, cb: () => void): () => void {
  const listeners = submitListeners.get(field) ?? new Set<() => void>();
  listeners.add(cb);
  submitListeners.set(field, listeners);
  return () => {
    listeners.delete(cb);
  };
}

/** 分发远端提交（编排器 onCommand submit 调用） */
export function emitSubmit(field: InputField): void {
  submitListeners.get(field)?.forEach((cb) => cb());
}
