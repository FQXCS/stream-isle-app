/**
 * GithubProxyService 单测（应用内更新 §4.5）：探测合格判据、选线路策略、延迟测量。
 * Review Focus 1 / 2 / 7：响应头到而响应体不来判超时、错误页判不合格、在途数不超上限。
 */
import { GITHUB_PROBE_RANGE_VALUE, LATENCY_PROBE_TARGET_URL } from '@/constant/appUpdate';
import {
  GithubProxyService,
  type GithubProxyServiceDeps,
  type ProbeResponse,
} from '@/service/GithubProxyService';
import type { GithubProxyPreference } from '@/util/githubProxy';

const ORIGINAL_URL = 'https://github.com/o/r/releases/download/v1/a.apk';
const SITE_LIST = ['https://a.com', 'https://b.com', 'https://c.com'];
const SIZE = 100;
const [SITE_A, SITE_B, SITE_C] = SITE_LIST;
const URL_A = `${SITE_A}/${ORIGINAL_URL}`;
const URL_B = `${SITE_B}/${ORIGINAL_URL}`;
const URL_C = `${SITE_C}/${ORIGINAL_URL}`;

/** 探测路由：响应替身 / 网络错误 / 可控完成时机的 Promise */
type Route = ProbeResponse | Error | Promise<ProbeResponse>;

/** 构造加速设置（默认：开启 + 自动） */
function pref(patch: Partial<GithubProxyPreference> = {}): GithubProxyPreference {
  return { enabled: true, site: 'auto', customSite: '', ...patch };
}

/** 构造探测响应替身（cancel 为 jest 替身，供「不下载正文」断言） */
function fakeProbe(
  patch: {
    status?: number;
    contentRange?: string | null;
    /** 数组 = 读到这些字节；'pending' = 读体挂起（响应头到而响应体不来）；null = 无响应体 */
    firstBytes?: number[] | 'pending' | null;
  } = {}
): { response: ProbeResponse; cancel: jest.Mock } {
  const { status = 206, contentRange = `bytes 0-1/${SIZE}`, firstBytes = [0x50, 0x4b] } = patch;
  const cancel = jest.fn(() => Promise.resolve());
  const response: ProbeResponse = {
    status,
    headers: { get: (name) => (name === 'content-range' ? contentRange : null) },
    body:
      firstBytes === null
        ? null
        : {
            getReader: () => ({
              read: () =>
                firstBytes === 'pending'
                  ? new Promise(() => undefined)
                  : Promise.resolve({ done: false, value: new Uint8Array(firstBytes) }),
              cancel,
            }),
          },
  };
  return { response, cancel };
}

/** 可控完成时机的探测响应（模拟站点响应快慢） */
function deferredProbe(): { promise: Promise<ProbeResponse>; resolve: (response: ProbeResponse) => void } {
  const holder = { resolve: (_response: ProbeResponse): void => undefined };
  const promise = new Promise<ProbeResponse>((resolve) => {
    holder.resolve = resolve;
  });
  return { promise, resolve: (response) => holder.resolve(response) };
}

/** 等待已排队的微任务全部跑完（不引入真实延时） */
function flush(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}

/** 建服务：注入路由表与依赖覆盖；同时捕获每个地址请求的 signal */
function createService(
  routeMap: Record<string, Route> = {},
  overrides: Partial<GithubProxyServiceDeps> = {}
): { service: GithubProxyService; fetchFn: jest.Mock; signalMap: Map<string, AbortSignal> } {
  const signalMap = new Map<string, AbortSignal>();
  const fetchFn = jest.fn((url: string, init: RequestInit): Promise<ProbeResponse> => {
    signalMap.set(url, init.signal as AbortSignal);
    const route = routeMap[url];
    if (route instanceof Error) {
      return Promise.reject(route);
    }
    return route instanceof Promise ? route : Promise.resolve(route ?? fakeProbe().response);
  });
  const service = new GithubProxyService({
    fetchFn,
    timeoutMs: 1000,
    concurrency: 4,
    siteList: SITE_LIST,
    nowFn: Date.now,
    ...overrides,
  });
  return { service, fetchFn, signalMap };
}

describe('probe（合格判据：206 + 总大小 + APK 文件头）', () => {
  it('三项全满足 → 合格；请求带 Range 与 identity', async () => {
    const { service, fetchFn } = createService();
    expect(await service.probe(URL_A, SIZE)).toEqual({ ok: true, url: URL_A, totalBytes: SIZE });
    expect(fetchFn.mock.calls[0][1].headers).toEqual({
      Range: GITHUB_PROBE_RANGE_VALUE,
      'Accept-Encoding': 'identity',
    });
  });

  it('状态码非 206 → status', async () => {
    for (const status of [200, 301, 404, 429, 500]) {
      const { service } = createService({ [URL_A]: fakeProbe({ status }).response });
      expect(await service.probe(URL_A, SIZE)).toEqual({ ok: false, url: URL_A, reason: 'status' });
    }
  });

  it('总大小与期望不等 / 为 * / 缺失 → size；未给期望大小时只要求为正', async () => {
    const mismatchList = [
      fakeProbe({ contentRange: 'bytes 0-1/99' }).response,
      fakeProbe({ contentRange: 'bytes 0-1/*' }).response,
      fakeProbe({ contentRange: null }).response,
    ];
    for (const response of mismatchList) {
      const { service } = createService({ [URL_A]: response });
      expect(await service.probe(URL_A, SIZE)).toEqual({ ok: false, url: URL_A, reason: 'size' });
    }
    const { service } = createService({ [URL_A]: fakeProbe({ contentRange: 'bytes 0-1/99' }).response });
    expect((await service.probe(URL_A)).ok).toBe(true);
  });

  it('响应体不是 APK 文件头（如错误页）或没有响应体 → magic', async () => {
    const badList = [
      fakeProbe({ firstBytes: [0x3c, 0x68] }).response,
      fakeProbe({ firstBytes: [0x50] }).response,
      fakeProbe({ firstBytes: null }).response,
    ];
    for (const response of badList) {
      const { service } = createService({ [URL_A]: response });
      expect(await service.probe(URL_A, SIZE)).toEqual({ ok: false, url: URL_A, reason: 'magic' });
    }
  });

  it('响应头到了但响应体不来 → 超时判不合格（只看响应头会误判为可用）', async () => {
    const { service } = createService(
      { [URL_A]: fakeProbe({ firstBytes: 'pending' }).response },
      { timeoutMs: 20 }
    );
    expect(await service.probe(URL_A, SIZE)).toEqual({ ok: false, url: URL_A, reason: 'timeout' });
  });

  it('网络错误（连接被重置等）→ network', async () => {
    const { service } = createService({ [URL_A]: new Error('Connection was reset') });
    expect(await service.probe(URL_A, SIZE)).toEqual({ ok: false, url: URL_A, reason: 'network' });
  });

  it('判定后取消读取并中止请求，不下载正文', async () => {
    const fake = fakeProbe();
    const { service, signalMap } = createService({ [URL_A]: fake.response });
    await service.probe(URL_A, SIZE);
    expect(fake.cancel).toHaveBeenCalledTimes(1);
    expect(signalMap.get(URL_A)?.aborted).toBe(true);
  });
});

describe('rankUrlList（选线路）', () => {
  it('加速关闭：只返回直连，不探测', async () => {
    const { service, fetchFn } = createService();
    expect(await service.rankUrlList(ORIGINAL_URL, pref({ enabled: false }), SIZE)).toEqual([ORIGINAL_URL]);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('指定站合格：用指定站，其余不探测', async () => {
    const { service, fetchFn } = createService();
    const result = await service.rankUrlList(ORIGINAL_URL, pref({ site: SITE_B }), SIZE);
    expect(result).toEqual([URL_B, URL_A, URL_C, ORIGINAL_URL]);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0][0]).toBe(URL_B);
  });

  it('指定站不合格：退回自动，返回序列不含指定站', async () => {
    const { service, fetchFn } = createService({
      [URL_B]: fakeProbe({ firstBytes: [0x3c, 0x68] }).response,
    });
    const result = await service.rankUrlList(ORIGINAL_URL, pref({ site: SITE_B }), SIZE);
    expect(fetchFn).toHaveBeenCalledTimes(4);
    expect(fetchFn.mock.calls[0][0]).toBe(URL_B);
    expect(result).not.toContain(URL_B);
    expect(result).toHaveLength(3);
    expect(result[0]).toBe(URL_A);
  });

  it('自动：首个合格者排到队首，已判失败的剔除，未完成的保留原序', async () => {
    const slowOk = deferredProbe();
    const slowFail = deferredProbe();
    const { service } = createService({
      [URL_A]: fakeProbe({ status: 404 }).response,
      [URL_B]: slowOk.promise,
      [ORIGINAL_URL]: slowFail.promise,
    });
    const result = await service.rankUrlList(ORIGINAL_URL, pref(), SIZE);
    expect(result).toEqual([URL_C, URL_B, ORIGINAL_URL]);
    slowOk.resolve(fakeProbe().response);
    slowFail.resolve(fakeProbe({ status: 500 }).response);
  });

  it('自动：在途请求数不超过并发上限，完成一个才补一个', async () => {
    const slowA = deferredProbe();
    const slowB = deferredProbe();
    const { service, fetchFn } = createService(
      { [URL_A]: slowA.promise, [URL_B]: slowB.promise },
      { concurrency: 2 }
    );
    const pending = service.rankUrlList(ORIGINAL_URL, pref(), SIZE);
    await flush();
    expect(fetchFn.mock.calls.map((call) => call[0])).toEqual([URL_A, URL_B]);
    // a 失败后补位发出 c；c 立即合格并胜出
    slowA.resolve(fakeProbe({ status: 404 }).response);
    expect(await pending).toEqual([URL_C, URL_B, ORIGINAL_URL]);
    expect(fetchFn.mock.calls.map((call) => call[0])).toEqual([URL_A, URL_B, URL_C]);
    slowB.resolve(fakeProbe().response);
  });

  it('自动：全部不合格 → 空数组', async () => {
    const { service } = createService({
      [URL_A]: fakeProbe({ status: 404 }).response,
      [URL_B]: fakeProbe({ firstBytes: [0x3c, 0x68] }).response,
      [URL_C]: new Error('reset'),
      [ORIGINAL_URL]: new Error('reset'),
    });
    expect(await service.rankUrlList(ORIGINAL_URL, pref(), SIZE)).toEqual([]);
  });

  it('自动：胜出后其余在途请求被中止', async () => {
    const slowA = deferredProbe();
    const { service, signalMap } = createService({ [URL_A]: slowA.promise });
    const result = await service.rankUrlList(ORIGINAL_URL, pref(), SIZE);
    expect(result[0]).toBe(URL_B);
    expect(signalMap.get(URL_A)?.aborted).toBe(true);
    slowA.resolve(fakeProbe().response);
  });
});

describe('measureLatencyList（设置页延迟参考）', () => {
  it('三态：合格计毫秒 / 超时 / 不可用', async () => {
    const { service } = createService(
      {
        [`${SITE_A}/${LATENCY_PROBE_TARGET_URL}`]: fakeProbe().response,
        [`${SITE_B}/${LATENCY_PROBE_TARGET_URL}`]: fakeProbe({ firstBytes: 'pending' }).response,
        [`${SITE_C}/${LATENCY_PROBE_TARGET_URL}`]: new Error('reset'),
      },
      { timeoutMs: 20 }
    );
    expect(await service.measureLatencyList(pref())).toEqual([
      { site: SITE_A, state: 'ok', latencyMs: expect.any(Number) },
      { site: SITE_B, state: 'timeout', latencyMs: null },
      { site: SITE_C, state: 'unavailable', latencyMs: null },
    ]);
  });

  it('自定义站不在内置列表内时追加测量；按并发上限分批发起', async () => {
    const slowA = deferredProbe();
    const { service, fetchFn } = createService(
      { [`${SITE_A}/${LATENCY_PROBE_TARGET_URL}`]: slowA.promise },
      { concurrency: 2 }
    );
    const pending = service.measureLatencyList(pref({ site: 'custom', customSite: 'https://x.com' }));
    await flush();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    slowA.resolve(fakeProbe().response);
    const result = await pending;
    expect(result.map((item) => item.site)).toEqual([...SITE_LIST, 'https://x.com']);
    expect(fetchFn).toHaveBeenCalledTimes(4);
  });
});
