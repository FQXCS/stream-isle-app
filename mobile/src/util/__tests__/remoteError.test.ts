/**
 * 镜像遥控连接失败分类单测（遥控 plan §4.6 R1 最小集）。
 * reason 串口径取自 RemoteTcpClient：error 帧 "CODE：message"、网络 IOException、超时。
 */
import { classifyRemoteConnectError } from '@/util/remoteError';

describe('classifyRemoteConnectError', () => {
  it('协议 error 帧按 code 前缀分类（全角 colon）', () => {
    expect(classifyRemoteConnectError('AUTH：配对码错误')).toBe('remote.errAuth');
    expect(classifyRemoteConnectError('FULL：连接数已满')).toBe('remote.errFull');
    expect(classifyRemoteConnectError('VERSION：协议版本不匹配')).toBe('remote.errVersion');
  });

  it('连接被拒 / 不可达归 errUnreachable', () => {
    expect(classifyRemoteConnectError('Connection refused')).toBe('remote.errUnreachable');
    expect(
      classifyRemoteConnectError('failed to connect to /10.0.2.2 (port 19655): isConnected failed: ECONNREFUSED')
    ).toBe('remote.errUnreachable');
    expect(classifyRemoteConnectError('Network is unreachable')).toBe('remote.errUnreachable');
    // 端口接受后未发 welcome 即关闭（TV 服务未启动；AVD forward 场景的实际表现）
    expect(classifyRemoteConnectError('对端关闭')).toBe('remote.errUnreachable');
  });

  it('超时归 errTimeout（含原生鉴权/心跳超时）', () => {
    expect(classifyRemoteConnectError('connect timed out')).toBe('remote.errTimeout');
    expect(classifyRemoteConnectError('ETIMEDOUT')).toBe('remote.errTimeout');
    expect(classifyRemoteConnectError('鉴权超时')).toBe('remote.errTimeout');
    expect(classifyRemoteConnectError('心跳超时')).toBe('remote.errTimeout');
  });

  it('未识别原因归 errGeneric（页面携带原文渲染）', () => {
    expect(classifyRemoteConnectError('对端 bye：重置配对')).toBe('remote.errGeneric');
    expect(classifyRemoteConnectError('')).toBe('remote.errGeneric');
  });
});