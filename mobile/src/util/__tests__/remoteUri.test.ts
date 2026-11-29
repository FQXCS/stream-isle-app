/**
 * 镜像遥控 QR URI 单测（遥控 plan §4.2 契约钉）。
 * Review Focus 2：TV 登录页 Quick Connect 码 QR（6 位数字）误扫必须返回 null。
 */
import {
  BURST_WINDOW_MS,
  CAPTURE_BURST_FPS,
  CAPTURE_HEARTBEAT_FPS,
  CAPTURE_HEIGHT,
  CAPTURE_PLAYBACK_FPS,
  CAPTURE_WIDTH,
  FRAME_TYPE_H264_RESERVED,
  FRAME_TYPE_JPEG,
  FRAME_TYPE_JSON,
  HEARTBEAT_INTERVAL_MS,
  HEARTBEAT_TIMEOUT_MS,
  INPUT_FIELDS,
  JPEG_QUALITY,
  MAX_CLIENTS,
  MAX_FRAME_BYTES,
  REMOTE_PORT,
  REMOTE_PROTOCOL_VERSION,
  REMOTE_URI_HOST,
  REMOTE_URI_SCHEME,
} from '@/constant/remote';
import { buildRemoteUri, parseRemoteUri } from '@/util/remoteUri';

/** 32 位 hex 测试 token（128-bit） */
const TOKEN = '0123456789abcdef0123456789abcdef';

/** 按契约字面量拼 URI（测试内构造非法变体用；值为 undefined 的键省略） */
function makeUri(query: Record<string, string | undefined>): string {
  const parts = Object.entries(query)
    .filter(([, value]) => value !== undefined)
    .map(([key, value]) => `${key}=${value}`);
  return `streamisle://remote?${parts.join('&')}`;
}

/** 合法基准参数（roundtrip 用） */
const BASE = { host: '192.168.1.5', port: 19655, token: TOKEN };

describe('协议常量（plan §0 精确值钉）', () => {
  it('URI 与连接常量', () => {
    expect(REMOTE_PORT).toBe(19655);
    expect(REMOTE_PROTOCOL_VERSION).toBe(1);
    expect(REMOTE_URI_SCHEME).toBe('streamisle');
    expect(REMOTE_URI_HOST).toBe('remote');
    expect(MAX_CLIENTS).toBe(4);
    expect(HEARTBEAT_INTERVAL_MS).toBe(5000);
    expect(HEARTBEAT_TIMEOUT_MS).toBe(15000);
    expect(MAX_FRAME_BYTES).toBe(1024 * 1024);
  });

  it('帧类型与截屏参数常量', () => {
    expect(FRAME_TYPE_JSON).toBe(0x01);
    expect(FRAME_TYPE_JPEG).toBe(0x02);
    expect(FRAME_TYPE_H264_RESERVED).toBe(0x03);
    expect(CAPTURE_WIDTH).toBe(1280);
    expect(CAPTURE_HEIGHT).toBe(720);
    expect(JPEG_QUALITY).toBe(65);
    expect(CAPTURE_BURST_FPS).toBe(10);
    expect(CAPTURE_HEARTBEAT_FPS).toBe(2);
    expect(CAPTURE_PLAYBACK_FPS).toBe(2);
    expect(BURST_WINDOW_MS).toBe(500);
    expect(INPUT_FIELDS).toEqual(['search', 'loginUsername', 'loginPassword', 'serverAddress']);
  });
});

describe('buildRemoteUri（契约格式）', () => {
  it('产出 streamisle://remote?v=1&host=&port=&token= 精确格式', () => {
    expect(buildRemoteUri(BASE)).toBe(`streamisle://remote?v=1&host=192.168.1.5&port=19655&token=${TOKEN}`);
  });
});

describe('parseRemoteUri（合法输入）', () => {
  it('roundtrip：build → parse 相等', () => {
    expect(parseRemoteUri(buildRemoteUri(BASE))).toEqual(BASE);
  });

  it('roundtrip：域名 host 与非默认端口同样成立', () => {
    const p = { host: 'tv.local', port: 8096, token: TOKEN };
    expect(parseRemoteUri(buildRemoteUri(p))).toEqual(p);
  });

  it('端口边界 1 与 65535 合法', () => {
    expect(parseRemoteUri(buildRemoteUri({ ...BASE, port: 1 }))).toEqual({ ...BASE, port: 1 });
    expect(parseRemoteUri(buildRemoteUri({ ...BASE, port: 65535 }))).toEqual({ ...BASE, port: 65535 });
  });

  it('含额外未知参数仍可解析（前向兼容）', () => {
    expect(parseRemoteUri(`${buildRemoteUri(BASE)}&foo=bar`)).toEqual(BASE);
  });
});

describe('parseRemoteUri（严格校验，任一不满足 → null）', () => {
  it('Quick Connect 码（6 位数字）→ null（Review Focus 2 防误扫）', () => {
    expect(parseRemoteUri('123456')).toBeNull();
  });

  it('普通 https 链接 → null', () => {
    expect(parseRemoteUri('https://example.com')).toBeNull();
  });

  it('空串 → null', () => {
    expect(parseRemoteUri('')).toBeNull();
  });

  it('authority 非 remote → null', () => {
    expect(parseRemoteUri('streamisle://other?v=1&host=192.168.1.5&port=19655&token=' + TOKEN)).toBeNull();
    expect(parseRemoteUri('streamisle://remote:99?v=1&host=192.168.1.5&port=19655&token=' + TOKEN)).toBeNull();
  });

  it('v=2 → null；缺 v → null', () => {
    expect(parseRemoteUri(makeUri({ v: '2', host: '192.168.1.5', port: '19655', token: TOKEN }))).toBeNull();
    expect(parseRemoteUri(makeUri({ host: '192.168.1.5', port: '19655', token: TOKEN }))).toBeNull();
  });

  it('缺 host / host 为空 → null', () => {
    expect(parseRemoteUri(makeUri({ v: '1', port: '19655', token: TOKEN }))).toBeNull();
    expect(parseRemoteUri(makeUri({ v: '1', host: '', port: '19655', token: TOKEN }))).toBeNull();
  });

  it('port 非整数 / 越界 / 缺失 → null', () => {
    expect(parseRemoteUri(makeUri({ v: '1', host: '192.168.1.5', port: 'abc', token: TOKEN }))).toBeNull();
    expect(parseRemoteUri(makeUri({ v: '1', host: '192.168.1.5', port: '0', token: TOKEN }))).toBeNull();
    expect(parseRemoteUri(makeUri({ v: '1', host: '192.168.1.5', port: '70000', token: TOKEN }))).toBeNull();
    expect(parseRemoteUri(makeUri({ v: '1', host: '192.168.1.5', port: '19655.5', token: TOKEN }))).toBeNull();
    expect(parseRemoteUri(makeUri({ v: '1', host: '192.168.1.5', token: TOKEN }))).toBeNull();
  });

  it('缺 token → null', () => {
    expect(parseRemoteUri(makeUri({ v: '1', host: '192.168.1.5', port: '19655' }))).toBeNull();
  });

  it('token 非 32 位 hex → null（长度不足 / 超长 / 非 hex 字符）', () => {
    expect(parseRemoteUri(makeUri({ v: '1', host: '192.168.1.5', port: '19655', token: 'a'.repeat(31) }))).toBeNull();
    expect(parseRemoteUri(makeUri({ v: '1', host: '192.168.1.5', port: '19655', token: 'a'.repeat(33) }))).toBeNull();
    expect(parseRemoteUri(makeUri({ v: '1', host: '192.168.1.5', port: '19655', token: 'g'.repeat(32) }))).toBeNull();
  });
});
