/**
 * GitHub 加速纯函数单测（应用内更新 §4.3）：地址归一化与合法性、候选地址序列、
 * Content-Range 解析、持久化站点键归一化。
 */
import { GITHUB_PROXY_CUSTOM_KEY, GITHUB_PROXY_SITE_LIST } from '@/constant/appUpdate';
import {
  buildCandidateUrlList,
  hostOf,
  isValidProxySite,
  normalizeProxySite,
  normalizeProxySiteKey,
  parseContentRangeTotal,
  type GithubProxyPreference,
} from '@/util/githubProxy';

const ORIGINAL_URL = 'https://github.com/FQXCS/stream-isle-app/releases/download/v1.2.1/a.apk';
const SITE_LIST = ['https://a.com', 'https://b.com', 'https://c.com'];

/** 构造加速设置（默认：开启 + 自动） */
function pref(patch: Partial<GithubProxyPreference> = {}): GithubProxyPreference {
  return { enabled: true, site: 'auto', customSite: '', ...patch };
}

describe('normalizeProxySite', () => {
  it('缺协议补 https://，去首尾空白与尾斜杠', () => {
    expect(normalizeProxySite('ghfast.top')).toBe('https://ghfast.top');
    expect(normalizeProxySite('  https://a.com/  ')).toBe('https://a.com');
    expect(normalizeProxySite('https://a.com//')).toBe('https://a.com');
  });

  it('保留 http 与路径，空串原样返回', () => {
    expect(normalizeProxySite('http://a.com/proxy/')).toBe('http://a.com/proxy');
    expect(normalizeProxySite('   ')).toBe('');
  });
});

describe('isValidProxySite', () => {
  it('缺协议可补、带路径合法', () => {
    expect(isValidProxySite('ghfast.top')).toBe(true);
    expect(isValidProxySite('https://a.com/proxy')).toBe(true);
  });

  it('无 host、带 query 或 fragment、非 http 协议、空串均拒绝', () => {
    expect(isValidProxySite('https://')).toBe(false);
    expect(isValidProxySite('https://a.com/?x=1')).toBe(false);
    expect(isValidProxySite('https://a.com/#frag')).toBe(false);
    expect(isValidProxySite('ftp://a.com')).toBe(false);
    expect(isValidProxySite('')).toBe(false);
  });
});

describe('hostOf', () => {
  it('取 http(s) 地址的 host；无法解析时原样返回', () => {
    expect(hostOf('https://ghfast.top/https://github.com/a/b.apk')).toBe('ghfast.top');
    expect(hostOf('not a url')).toBe('not a url');
  });
});

describe('buildCandidateUrlList', () => {
  it('加速关闭：仅直连', () => {
    expect(buildCandidateUrlList(ORIGINAL_URL, pref({ enabled: false }), SITE_LIST)).toEqual([
      ORIGINAL_URL,
    ]);
  });

  it('自动：全部站点按列表序改写，直连殿后', () => {
    expect(buildCandidateUrlList(ORIGINAL_URL, pref(), SITE_LIST)).toEqual([
      `https://a.com/${ORIGINAL_URL}`,
      `https://b.com/${ORIGINAL_URL}`,
      `https://c.com/${ORIGINAL_URL}`,
      ORIGINAL_URL,
    ]);
  });

  it('指定站点：该站提前到首位，其余保持列表序，直连殿后', () => {
    expect(
      buildCandidateUrlList(ORIGINAL_URL, pref({ site: 'https://c.com' }), SITE_LIST)
    ).toEqual([
      `https://c.com/${ORIGINAL_URL}`,
      `https://a.com/${ORIGINAL_URL}`,
      `https://b.com/${ORIGINAL_URL}`,
      ORIGINAL_URL,
    ]);
  });

  it('指定列表外的站点地址：同样排首，列表不重复', () => {
    expect(buildCandidateUrlList(ORIGINAL_URL, pref({ site: 'x.com' }), SITE_LIST)).toEqual([
      `https://x.com/${ORIGINAL_URL}`,
      `https://a.com/${ORIGINAL_URL}`,
      `https://b.com/${ORIGINAL_URL}`,
      `https://c.com/${ORIGINAL_URL}`,
      ORIGINAL_URL,
    ]);
  });

  it('自定义地址非空：按指定站点处理；为空：退回自动', () => {
    expect(
      buildCandidateUrlList(ORIGINAL_URL, pref({ site: 'custom', customSite: 'y.com/' }), SITE_LIST)
    ).toEqual([
      `https://y.com/${ORIGINAL_URL}`,
      `https://a.com/${ORIGINAL_URL}`,
      `https://b.com/${ORIGINAL_URL}`,
      `https://c.com/${ORIGINAL_URL}`,
      ORIGINAL_URL,
    ]);
    expect(
      buildCandidateUrlList(ORIGINAL_URL, pref({ site: 'custom', customSite: ' ' }), SITE_LIST)
    ).toEqual(buildCandidateUrlList(ORIGINAL_URL, pref(), SITE_LIST));
  });

  it('内置站点列表：21 个且无重复，自动候选共 22 个', () => {
    expect(GITHUB_PROXY_SITE_LIST).toHaveLength(21);
    expect(new Set(GITHUB_PROXY_SITE_LIST).size).toBe(21);
    expect(buildCandidateUrlList(ORIGINAL_URL, pref(), GITHUB_PROXY_SITE_LIST)).toHaveLength(22);
  });
});

describe('parseContentRangeTotal', () => {
  it('正常解析总大小', () => {
    expect(parseContentRangeTotal('bytes 0-1/147116119')).toBe(147116119);
    expect(parseContentRangeTotal('bytes */147116119')).toBe(147116119);
  });

  it('总大小为 *、缺失、非数字、0 或 null 一律返回 null', () => {
    expect(parseContentRangeTotal('bytes 0-1/*')).toBeNull();
    expect(parseContentRangeTotal('bytes 0-1')).toBeNull();
    expect(parseContentRangeTotal('bytes 0-1/abc')).toBeNull();
    expect(parseContentRangeTotal('bytes 0-1/0')).toBeNull();
    expect(parseContentRangeTotal(null)).toBeNull();
  });
});

describe('normalizeProxySiteKey', () => {
  it('非空字符串原样保留（含 auto / custom / 站点地址）', () => {
    expect(normalizeProxySiteKey('auto')).toBe('auto');
    expect(normalizeProxySiteKey(GITHUB_PROXY_CUSTOM_KEY)).toBe('custom');
    expect(normalizeProxySiteKey('https://ghfast.top')).toBe('https://ghfast.top');
  });

  it('缺失、非字符串、空白值回退自动', () => {
    expect(normalizeProxySiteKey(undefined)).toBe('auto');
    expect(normalizeProxySiteKey(42)).toBe('auto');
    expect(normalizeProxySiteKey('  ')).toBe('auto');
  });
});
