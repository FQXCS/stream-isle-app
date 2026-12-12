/**
 * GitHub 加速线路探测（应用内更新设计 §7.2）：对候选地址发 Range 探测判断是否可用，
 * 选出「首选 + 回退」序列，并为设置页测量各代理站延迟。
 * 选线路策略照搬 Ghost-Downloader features/github_pack（并发探测取首个合格者、
 * 指定站先探测、不合格退回自动、回退序列剔除已判失败者）。
 * 合格判据比参考实现更严（应用内更新设计 D4）：206 + 总大小匹配 + 读到 APK 文件头——
 * 实测有站点回 206 头后响应体 15 秒不来，只看响应头会选到坏线路。
 * 本类只依赖 fetch，不含下载与安装的原生能力（TV 侧可直接复用）。
 */
import {
  APK_MAGIC_HEX,
  GITHUB_PROXY_CUSTOM_KEY,
  GITHUB_PROXY_SITE_LIST,
  GITHUB_PROBE_CONCURRENCY,
  GITHUB_PROBE_RANGE_VALUE,
  GITHUB_PROBE_TIMEOUT_MS,
  LATENCY_PROBE_TARGET_URL,
} from '@/constant/appUpdate';
import {
  buildCandidateUrlList,
  hostOf,
  normalizeProxySite,
  parseContentRangeTotal,
  resolvePinnedSite,
  type GithubProxyPreference,
} from '@/util/githubProxy';

/** 单个地址的探测结论 */
export type GithubProbeOutcome =
  | { ok: true; url: string; totalBytes: number }
  | { ok: false; url: string; reason: 'status' | 'size' | 'magic' | 'timeout' | 'network' };

/** 代理站延迟（设置页「刷新延迟」展示） */
export interface GithubSiteLatency {
  /** 站点地址 */
  site: string;
  state: 'ok' | 'unavailable' | 'timeout';
  /** state 为 ok 时的耗时（毫秒），其余为 null */
  latencyMs: number | null;
}

/** 探测所需的最小响应面（fetch Response 子集；单测用假实现替换） */
export interface ProbeResponse {
  status: number;
  headers: { get(name: string): string | null };
  body: { getReader(): { read(): Promise<{ done: boolean; value?: unknown }>; cancel(): Promise<void> } } | null;
}

/** 可注入依赖（单测假实现控制响应、候选规模与并发时序；缺省取真实环境值） */
export interface GithubProxyServiceDeps {
  fetchFn: (url: string, init: RequestInit) => Promise<ProbeResponse>;
  timeoutMs: number;
  concurrency: number;
  /** 代理站列表（生产取 GITHUB_PROXY_SITE_LIST） */
  siteList: readonly string[];
  nowFn: () => number;
}

/** HTTP 状态码 206 Partial Content（支持 Range 的标志） */
const HTTP_PARTIAL_CONTENT = 206;

/** 单个字节 → 两位十六进制 */
function toHex(byte: number): string {
  return byte.toString(16).padStart(2, '0');
}

/** 读取响应体首块的前 2 字节，判断是否 APK（ZIP）文件头；读不到或读出错均判否 */
async function startsWithApkMagic(response: ProbeResponse): Promise<boolean> {
  if (response.body === null) {
    return false;
  }
  const reader = response.body.getReader();
  try {
    const chunk = await reader.read();
    const bytes = chunk.value;
    if (chunk.done || !ArrayBuffer.isView(bytes) || bytes.byteLength < 2) {
      return false;
    }
    const [first, second] = bytes as Uint8Array;
    return `${toHex(first)}${toHex(second)}` === APK_MAGIC_HEX;
  } finally {
    // 只看文件头，读到即取消，不下载正文
    await reader.cancel().catch(() => undefined);
  }
}

export class GithubProxyService {
  private readonly fetchFn: GithubProxyServiceDeps['fetchFn'];

  private readonly timeoutMs: number;

  private readonly concurrency: number;

  private readonly siteList: readonly string[];

  private readonly nowFn: () => number;

  constructor(deps?: Partial<GithubProxyServiceDeps>) {
    this.fetchFn = deps?.fetchFn ?? ((input, init) => fetch(input, init) as Promise<ProbeResponse>);
    this.timeoutMs = deps?.timeoutMs ?? GITHUB_PROBE_TIMEOUT_MS;
    this.concurrency = deps?.concurrency ?? GITHUB_PROBE_CONCURRENCY;
    this.siteList = deps?.siteList ?? GITHUB_PROXY_SITE_LIST;
    this.nowFn = deps?.nowFn ?? Date.now;
  }

  /**
   * 探测单个地址是否可下载安装包。合格 = 状态 206 + Content-Range 总大小为正
   * （已知期望大小时还须相等）+ 超时前读到响应体前 2 字节为 APK 文件头。
   * 超时与检查过程竞速，不依赖「中止请求一定让读流抛错」。
   */
  async probe(url: string, expectedSizeBytes?: number, signal?: AbortSignal): Promise<GithubProbeOutcome> {
    const controller = new AbortController();
    let timedOut = false;
    const onExternalAbort = (): void => controller.abort();
    signal?.addEventListener('abort', onExternalAbort);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
        resolve(null);
      }, this.timeoutMs);
    });
    try {
      const outcome = await Promise.race([
        this.inspect(url, expectedSizeBytes, controller.signal),
        timeout,
      ]);
      if (outcome === null) {
        return { ok: false, url, reason: 'timeout' };
      }
      return outcome;
    } catch {
      return { ok: false, url, reason: timedOut ? 'timeout' : 'network' };
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      signal?.removeEventListener('abort', onExternalAbort);
      // 判定完成即中止底层请求，不读取正文
      controller.abort();
    }
  }

  /** 发探测请求并逐项检查合格判据；请求与读流的异常向上抛，由 probe 归类 */
  private async inspect(
    url: string,
    expectedSizeBytes: number | undefined,
    signal: AbortSignal
  ): Promise<GithubProbeOutcome> {
    const response = await this.fetchFn(url, {
      headers: { Range: GITHUB_PROBE_RANGE_VALUE, 'Accept-Encoding': 'identity' },
      signal,
    });
    if (response.status !== HTTP_PARTIAL_CONTENT) {
      return { ok: false, url, reason: 'status' };
    }
    const totalBytes = parseContentRangeTotal(response.headers.get('content-range'));
    if (totalBytes === null || (expectedSizeBytes !== undefined && totalBytes !== expectedSizeBytes)) {
      return { ok: false, url, reason: 'size' };
    }
    if (!(await startsWithApkMagic(response))) {
      return { ok: false, url, reason: 'magic' };
    }
    return { ok: true, url, totalBytes };
  }

  /**
   * 选线路：返回 [首选, ...回退候选]。加速关闭时直接返回 [直连]（不探测不回退）；
   * 指定站点先单独探测，合格即用且不探测其余，不合格退回自动；
   * 自动 = 并发池探测全部候选，首个合格者排到队首，其余按原序剔除已判不合格者。
   * 全部不合格返回空数组。
   */
  async rankUrlList(
    originalUrl: string,
    pref: GithubProxyPreference,
    expectedSizeBytes?: number
  ): Promise<string[]> {
    const candidates = buildCandidateUrlList(originalUrl, pref, this.siteList);
    if (!pref.enabled) {
      return candidates;
    }
    let rest = candidates;
    if (resolvePinnedSite(pref) !== '') {
      const outcome = await this.probe(candidates[0], expectedSizeBytes);
      if (outcome.ok) {
        return candidates;
      }
      console.log(`[更新] 指定代理站不可用（${outcome.reason}），改用自动选择`);
      rest = candidates.slice(1);
    }
    const ranked = await this.raceProbe(rest, expectedSizeBytes);
    if (ranked.length === 0) {
      console.log('[更新] 没有可用的下载线路');
    } else {
      console.log(`[更新] 选线路：首选 ${hostOf(ranked[0])}，回退 ${ranked.length - 1} 条`);
    }
    return ranked;
  }

  /**
   * 设置页「刷新延迟」：对内置站点加已填写的自定义站各探测一次固定目标并计时。
   * 按并发上限分批并发（全部并发会触发部分站点限流）；结果仅供选择参考。
   */
  async measureLatencyList(pref: GithubProxyPreference): Promise<GithubSiteLatency[]> {
    const customSite =
      pref.site === GITHUB_PROXY_CUSTOM_KEY ? normalizeProxySite(pref.customSite) : '';
    const siteList =
      customSite !== '' && !this.siteList.includes(customSite)
        ? [...this.siteList, customSite]
        : this.siteList;
    const measure = async (site: string): Promise<GithubSiteLatency> => {
      const startAt = this.nowFn();
      const outcome = await this.probe(`${site}/${LATENCY_PROBE_TARGET_URL}`);
      if (outcome.ok) {
        return { site, state: 'ok', latencyMs: this.nowFn() - startAt };
      }
      return {
        site,
        state: outcome.reason === 'timeout' ? 'timeout' : 'unavailable',
        latencyMs: null,
      };
    };
    const resultList: GithubSiteLatency[] = [];
    for (let index = 0; index < siteList.length; index += this.concurrency) {
      const batch = siteList.slice(index, index + this.concurrency);
      resultList.push(...(await Promise.all(batch.map((site) => measure(site)))));
    }
    return resultList;
  }

  /**
   * 并发池探测：在途数不超过 concurrency，完成一个补一个；首个合格者出现即结束，
   * 中止其余在途请求。返回 [胜出, ...其余候选按原序且剔除已判不合格者]；全部不合格返回 []。
   */
  private raceProbe(candidates: string[], expectedSizeBytes?: number): Promise<string[]> {
    if (candidates.length === 0) {
      return Promise.resolve([]);
    }
    return new Promise((resolve) => {
      const raceController = new AbortController();
      const failedSet = new Set<string>();
      let nextIndex = 0;
      let inFlight = 0;
      let settled = false;

      const finish = (winner: string | null): void => {
        settled = true;
        raceController.abort();
        resolve(
          winner === null
            ? []
            : [winner, ...candidates.filter((url) => url !== winner && !failedSet.has(url))]
        );
      };

      const launch = (): void => {
        while (!settled && inFlight < this.concurrency && nextIndex < candidates.length) {
          const url = candidates[nextIndex];
          nextIndex += 1;
          inFlight += 1;
          void this.probe(url, expectedSizeBytes, raceController.signal).then((outcome) => {
            inFlight -= 1;
            if (settled) {
              return;
            }
            if (outcome.ok) {
              finish(url);
              return;
            }
            failedSet.add(url);
            if (nextIndex >= candidates.length && inFlight === 0) {
              finish(null);
            } else {
              launch();
            }
          });
        }
      };

      launch();
    });
  }
}

/** 全局单例（更新下载编排与加速设置页共用） */
export const githubProxyService = new GithubProxyService();
