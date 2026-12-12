/**
 * GitHub 加速纯函数（应用内更新设计 §7.2）：代理站地址归一化与校验、候选地址序列构造、
 * Content-Range 解析。全部无副作用，便于单测；不触碰网络与原生模块。
 * 地址改写规则照搬 Ghost-Downloader（features/github_pack）：{站点}/{原始地址}。
 */
import { GITHUB_PROXY_AUTO_KEY, GITHUB_PROXY_CUSTOM_KEY } from '@/constant/appUpdate';

/** 代理站设置（settingsStore 加速三字段的子集，服务与页面之间传递） */
export interface GithubProxyPreference {
  enabled: boolean;
  site: string;
  customSite: string;
}

/** http(s) 地址的 host（"://" 之后到首个 / ? # 之前）；不依赖 RN 的 URL 实现 */
const URL_HOST_PATTERN = /^https?:\/\/([^/?#]+)/i;

/** 代理站合法形态：http/https + host，可带路径，不带 query 与 fragment */
const PROXY_SITE_PATTERN = /^https?:\/\/[^/?#]+(?:\/[^?#]*)?$/i;

/** 纯数字串（Content-Range 总大小段） */
const DIGITS_PATTERN = /^\d+$/;

/**
 * 归一化代理站地址：空串原样返回；缺协议补 https://；去尾斜杠。
 */
export function normalizeProxySite(site: string): string {
  const trimmed = site.trim();
  if (trimmed === '') {
    return '';
  }
  const withScheme = trimmed.includes('://') ? trimmed : `https://${trimmed}`;
  return withScheme.replace(/\/+$/, '');
}

/**
 * 代理站地址是否合法（先归一化再判定）：http/https、有 host、无 query 与 fragment。
 */
export function isValidProxySite(site: string): boolean {
  return PROXY_SITE_PATTERN.test(normalizeProxySite(site));
}

/** 取 http(s) 地址的 host 用于展示（候选地址的站点域名）；无法解析时原样返回 */
export function hostOf(url: string): string {
  return URL_HOST_PATTERN.exec(url)?.[1] ?? url;
}

/**
 * 候选地址序列（应用内更新设计 §7.2 判定表）：
 * 加速关闭 → 仅直连；指定站点（含自定义且非空）→ 指定站在首、其余站点按列表序、直连殿后；
 * 自动（或自定义地址为空）→ 全部站点按列表序、直连殿后。
 */
export function buildCandidateUrlList(
  originalUrl: string,
  pref: GithubProxyPreference,
  siteList: readonly string[]
): string[] {
  if (!pref.enabled) {
    return [originalUrl];
  }
  const pinnedSite = resolvePinnedSite(pref);
  const orderedSiteList =
    pinnedSite === ''
      ? siteList
      : [pinnedSite, ...siteList.filter((site) => site !== pinnedSite)];
  return [...orderedSiteList.map((site) => `${site}/${originalUrl}`), originalUrl];
}

/**
 * 指定站点地址：custom 取归一化后的自定义地址；auto（或空）表示不指定，返回 ''。
 * GithubProxyService 据此判断是否「先单独探测指定站」。
 */
export function resolvePinnedSite(pref: GithubProxyPreference): string {
  if (pref.site === GITHUB_PROXY_CUSTOM_KEY) {
    return normalizeProxySite(pref.customSite);
  }
  return pref.site === GITHUB_PROXY_AUTO_KEY ? '' : normalizeProxySite(pref.site);
}

/**
 * 解析 Content-Range 的总大小（"bytes 0-1/147116119" → 147116119）。
 * 缺失、总大小为 "*"（416 响应）、非数字或非正数一律返回 null。
 */
export function parseContentRangeTotal(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  const total = value.slice(value.lastIndexOf('/') + 1).trim();
  if (!DIGITS_PATTERN.test(total)) {
    return null;
  }
  const size = Number(total);
  return size > 0 ? size : null;
}

/**
 * 持久化的 githubProxySite 归一化（settingsStore.merge 用）：非字符串或空白值回退自动。
 * 站点地址不在当前列表内也保留（旧版本列表里的站点仍可作为指定站使用）。
 */
export function normalizeProxySiteKey(value: unknown): string {
  return typeof value === 'string' && value.trim() !== '' ? value : GITHUB_PROXY_AUTO_KEY;
}
