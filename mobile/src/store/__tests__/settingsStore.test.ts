/**
 * settingsStore 单测（M1 文档 §6.1 + M3 §6.1 + M4 文档 §6.1 收口）：
 * setInsecureTlsAllowed 按规范化 baseUrl 增删白名单并全量回同步原生（mock syncTlsBypassHosts
 * 断言重放剩余列表）；removeServerScopedData 清理后回同步；M3 播放四字段默认值与写入 +
 * persist 快照含新字段。
 */
import { SETTINGS_STORE_KEY } from '@/constant/storage';
import { mmkv } from '@/infra/storage';
import { DEFAULT_ACCENT_SCHEME, ACCENT_SCHEME_LIST } from '@/constant/theme';
import { translateFor } from '@/i18n/translate';
import { DEFAULT_BUFFER_TIER } from '@/constant/buffer';
import { DEFAULT_LONG_PRESS_SPEED, DEFAULT_SEEK_SENSITIVITY_SECONDS } from '@/constant/playback';
import { DEFAULT_CUSTOM_BUFFER } from '@/util/buffer';
import { useSettingsStore } from '@/store/settingsStore';

const mockSyncTlsBypassHosts = jest.fn();

jest.mock('@/infra/tlsBypass', () => ({
  syncTlsBypassHosts: (...args: unknown[]) => mockSyncTlsBypassHosts(...args),
  probeTls: jest.fn(),
}));

describe('settingsStore（证书白名单，M4 §4.6/§4.7 终态）', () => {
  beforeEach(() => {
    // 重置 store 与 MMKV（persist 快照同步内存 mock）
    useSettingsStore.setState({ allowInsecureTls: [] });
    mmkv.clearAll();
    mockSyncTlsBypassHosts.mockClear();
  });

  it('setInsecureTlsAllowed(true)：按规范化 baseUrl 增加白名单并全量回同步原生', () => {
    useSettingsStore.getState().actions.setInsecureTlsAllowed('https://192.168.1.5:8920', true);
    expect(useSettingsStore.getState().allowInsecureTls).toEqual(['https://192.168.1.5:8920']);
    expect(mockSyncTlsBypassHosts).toHaveBeenLastCalledWith(['https://192.168.1.5:8920']);

    // 已存在幂等（不重复），仍回同步
    useSettingsStore.getState().actions.setInsecureTlsAllowed('https://192.168.1.5:8920', true);
    expect(useSettingsStore.getState().allowInsecureTls).toEqual(['https://192.168.1.5:8920']);
    expect(mockSyncTlsBypassHosts).toHaveBeenLastCalledWith(['https://192.168.1.5:8920']);

    useSettingsStore.getState().actions.setInsecureTlsAllowed('https://myhost.lan/jellyfin', true);
    expect(useSettingsStore.getState().allowInsecureTls).toEqual([
      'https://192.168.1.5:8920',
      'https://myhost.lan/jellyfin',
    ]);
    // 回同步的是完整剩余白名单（键 = 规范化 baseUrl；host:port 解析在 syncTlsBypassHosts 内）
    expect(mockSyncTlsBypassHosts).toHaveBeenLastCalledWith([
      'https://192.168.1.5:8920',
      'https://myhost.lan/jellyfin',
    ]);
  });

  it('setInsecureTlsAllowed(false)：移除并全量回同步剩余列表', () => {
    useSettingsStore.getState().actions.setInsecureTlsAllowed('https://192.168.1.5:8920', true);
    useSettingsStore.getState().actions.setInsecureTlsAllowed('https://myhost.lan/jellyfin', true);
    useSettingsStore.getState().actions.setInsecureTlsAllowed('https://192.168.1.5:8920', false);
    expect(useSettingsStore.getState().allowInsecureTls).toEqual(['https://myhost.lan/jellyfin']);
    expect(mockSyncTlsBypassHosts).toHaveBeenLastCalledWith(['https://myhost.lan/jellyfin']);
  });

  it('removeServerScopedData：删除服务器级联清理后回同步（M4 §4.7）', () => {
    useSettingsStore.getState().actions.setInsecureTlsAllowed('https://192.168.1.5:8920', true);
    useSettingsStore.getState().actions.setInsecureTlsAllowed('https://myhost.lan/jellyfin', true);
    mockSyncTlsBypassHosts.mockClear();
    useSettingsStore.getState().actions.removeServerScopedData('https://192.168.1.5:8920');
    expect(useSettingsStore.getState().allowInsecureTls).toEqual(['https://myhost.lan/jellyfin']);
    expect(mockSyncTlsBypassHosts).toHaveBeenCalledTimes(1);
    expect(mockSyncTlsBypassHosts).toHaveBeenLastCalledWith(['https://myhost.lan/jellyfin']);
  });

  it('persist 快照落 MMKV（key settings-store），不包含 token 类内容', () => {
    useSettingsStore.getState().actions.setInsecureTlsAllowed('https://192.168.1.5:8920', true);
    const snapshot = mmkv.getString(SETTINGS_STORE_KEY) ?? '';
    expect(snapshot).toContain('192.168.1.5');
    expect(snapshot.toLowerCase()).not.toContain('token');
  });
});

describe('settingsStore（继续观看/观看历史收录类型）', () => {
  beforeEach(() => {
    mmkv.clearAll();
    useSettingsStore.setState({
      resumeTypeList: ['Movie', 'Episode', 'Video'],
      historyTypeList: ['Movie', 'Episode', 'Video'],
    });
  });

  it('两组默认均为 Movie,Episode,Video', () => {
    expect(useSettingsStore.getState().resumeTypeList).toEqual(['Movie', 'Episode', 'Video']);
    expect(useSettingsStore.getState().historyTypeList).toEqual(['Movie', 'Episode', 'Video']);
  });

  it('继续观看：按选项固定顺序增删，取消最后一项被忽略', () => {
    const { toggleResumeType } = useSettingsStore.getState().actions;
    toggleResumeType('Video');
    expect(useSettingsStore.getState().resumeTypeList).toEqual(['Movie', 'Episode']);
    toggleResumeType('Video');
    expect(useSettingsStore.getState().resumeTypeList).toEqual(['Movie', 'Episode', 'Video']);
    toggleResumeType('Movie');
    toggleResumeType('Episode');
    expect(useSettingsStore.getState().resumeTypeList).toEqual(['Video']);
    // 至少保留一项：取消最后一项不生效
    toggleResumeType('Video');
    expect(useSettingsStore.getState().resumeTypeList).toEqual(['Video']);
  });

  it('观看历史：支持追加图书/音乐，与继续观看互不影响', () => {
    const { toggleHistoryType } = useSettingsStore.getState().actions;
    toggleHistoryType('Book');
    toggleHistoryType('Audio');
    expect(useSettingsStore.getState().historyTypeList).toEqual([
      'Movie',
      'Episode',
      'Video',
      'Book',
      'Audio',
    ]);
    expect(useSettingsStore.getState().resumeTypeList).toEqual(['Movie', 'Episode', 'Video']);
  });

  it('persist 快照包含两组字段并随 MMKV 落盘', () => {
    useSettingsStore.getState().actions.toggleHistoryType('Book');
    const snapshot = mmkv.getString(SETTINGS_STORE_KEY) ?? '';
    expect(snapshot).toContain('"resumeTypeList":["Movie","Episode","Video"]');
    expect(snapshot).toContain('"historyTypeList":["Movie","Episode","Video","Book"]');
    // actions 为函数集合，JSON 序列化后是 {}，不能落盘（否则回灌会清空 action）
    expect(snapshot).not.toContain('"actions"');
  });

  it('旧快照含 "actions":{} 时回灌仍保留 action 与设置值（冷启动回归）', async () => {
    mmkv.set(
      SETTINGS_STORE_KEY,
      JSON.stringify({ state: { themeMode: 'dark', actions: {} }, version: 0 })
    );
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().themeMode).toBe('dark');
    expect(typeof useSettingsStore.getState().actions.toggleResumeType).toBe('function');
    expect(typeof useSettingsStore.getState().actions.toggleHistoryType).toBe('function');
    expect(useSettingsStore.getState().resumeTypeList).toEqual(['Movie', 'Episode', 'Video']);
  });

  it('v1 迁移：旧快照「跟随系统」切到亮色，显式深色/浅色保持不动', async () => {
    mmkv.set(SETTINGS_STORE_KEY, JSON.stringify({ state: { themeMode: 'system' }, version: 0 }));
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().themeMode).toBe('light');

    mmkv.set(SETTINGS_STORE_KEY, JSON.stringify({ state: { themeMode: 'dark' }, version: 0 }));
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().themeMode).toBe('dark');
  });
});

describe('settingsStore（M3 播放设置四字段，M3 §4.7.2）', () => {
  beforeEach(() => {
    mmkv.clearAll();
    useSettingsStore.setState({
      maxResolutionTier: 'UNLIMITED',
      allowHevcDirectPlay: true,
      autoDowngradeOnCellular: true,
      preferredSubtitleLang: null,
    });
  });

  it('四字段默认值：UNLIMITED / true / true / null', () => {
    expect(useSettingsStore.getState().maxResolutionTier).toBe('UNLIMITED');
    expect(useSettingsStore.getState().allowHevcDirectPlay).toBe(true);
    expect(useSettingsStore.getState().autoDowngradeOnCellular).toBe(true);
    expect(useSettingsStore.getState().preferredSubtitleLang).toBeNull();
  });

  it('setMaxResolutionTier：写入档位（ResolutionMenu 与设置页共用同一 action）', () => {
    useSettingsStore.getState().actions.setMaxResolutionTier('FHD');
    expect(useSettingsStore.getState().maxResolutionTier).toBe('FHD');
    useSettingsStore.getState().actions.setMaxResolutionTier('SD');
    expect(useSettingsStore.getState().maxResolutionTier).toBe('SD');
  });

  it('setAllowHevcDirectPlay / setAutoDowngradeOnCellular / setPreferredSubtitleLang', () => {
    useSettingsStore.getState().actions.setAllowHevcDirectPlay(false);
    expect(useSettingsStore.getState().allowHevcDirectPlay).toBe(false);
    useSettingsStore.getState().actions.setAutoDowngradeOnCellular(false);
    expect(useSettingsStore.getState().autoDowngradeOnCellular).toBe(false);
    useSettingsStore.getState().actions.setPreferredSubtitleLang('chi');
    expect(useSettingsStore.getState().preferredSubtitleLang).toBe('chi');
    useSettingsStore.getState().actions.setPreferredSubtitleLang(null);
    expect(useSettingsStore.getState().preferredSubtitleLang).toBeNull();
  });

  it('persist 快照含新字段（杀 App 重进恢复，T4/T9/T10 支撑）', () => {
    useSettingsStore.getState().actions.setMaxResolutionTier('FHD');
    useSettingsStore.getState().actions.setAllowHevcDirectPlay(false);
    useSettingsStore.getState().actions.setAutoDowngradeOnCellular(false);
    const snapshot = mmkv.getString(SETTINGS_STORE_KEY) ?? '';
    expect(snapshot).toContain('"maxResolutionTier":"FHD"');
    expect(snapshot).toContain('"allowHevcDirectPlay":false');
    expect(snapshot).toContain('"autoDowngradeOnCellular":false');
  });
});

describe('settingsStore（配色方案）', () => {
  beforeEach(() => {
    useSettingsStore.setState({ accentScheme: DEFAULT_ACCENT_SCHEME });
    mmkv.clearAll();
  });

  it('默认翡翠，且列表里绿色只保留翡翠', () => {
    expect(DEFAULT_ACCENT_SCHEME).toBe('EMERALD');
    expect(useSettingsStore.getState().accentScheme).toBe('EMERALD');
    const labels = ACCENT_SCHEME_LIST.map((scheme) => translateFor('zh', scheme.labelKey));
    expect(labels).toEqual(['翡翠', '雾蓝', '靛紫', '珊瑚', '墨黑', '莓果', '焦糖']);
  });

  it('setAccentScheme 写入并持久化', () => {
    useSettingsStore.getState().actions.setAccentScheme('BERRY');
    expect(useSettingsStore.getState().accentScheme).toBe('BERRY');
    const snapshot = mmkv.getString(SETTINGS_STORE_KEY) ?? '';
    expect(snapshot).toContain('"accentScheme":"BERRY"');
  });
});

describe('settingsStore（界面语言）', () => {
  beforeEach(() => {
    useSettingsStore.setState({ language: 'system' });
    mmkv.clearAll();
  });

  it('默认跟随系统', () => {
    expect(useSettingsStore.getState().language).toBe('system');
  });

  it('setLanguage 写入并持久化', () => {
    useSettingsStore.getState().actions.setLanguage('en');
    expect(useSettingsStore.getState().language).toBe('en');
    const snapshot = mmkv.getString(SETTINGS_STORE_KEY) ?? '';
    expect(snapshot).toContain('"language":"en"');
  });

  it('旧快照缺 language / 非法值 → 回灌为 system', async () => {
    mmkv.set(SETTINGS_STORE_KEY, JSON.stringify({ state: { themeMode: 'dark' }, version: 1 }));
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().language).toBe('system');
    expect(useSettingsStore.getState().themeMode).toBe('dark');

    mmkv.set(
      SETTINGS_STORE_KEY,
      JSON.stringify({ state: { language: 'fr' }, version: 1 })
    );
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().language).toBe('system');
  });
});

describe('settingsStore（视频缓冲档位 + 自定义）', () => {
  beforeEach(() => {
    mmkv.clearAll();
    useSettingsStore.setState({
      bufferTier: DEFAULT_BUFFER_TIER,
      customBuffer: DEFAULT_CUSTOM_BUFFER,
    });
  });

  it('默认值：bufferTier=SMOOTH，customBuffer 默认（秒模式 50s / 10% / 0MB）', () => {
    expect(useSettingsStore.getState().bufferTier).toBe('SMOOTH');
    expect(useSettingsStore.getState().customBuffer).toEqual(DEFAULT_CUSTOM_BUFFER);
  });

  it('setBufferTier：写入档位', () => {
    useSettingsStore.getState().actions.setBufferTier('DATA_SAVER');
    expect(useSettingsStore.getState().bufferTier).toBe('DATA_SAVER');
    useSettingsStore.getState().actions.setBufferTier('CUSTOM');
    expect(useSettingsStore.getState().bufferTier).toBe('CUSTOM');
  });

  it('setCustomBuffer：合并写入并 clamp 到边界', () => {
    useSettingsStore.getState().actions.setCustomBuffer({ timeMode: 'percent', percent: 25, mb: 100 });
    expect(useSettingsStore.getState().customBuffer).toEqual({
      timeMode: 'percent',
      seconds: 50,
      percent: 25,
      mb: 100,
      backTimeMode: 'seconds',
      backSeconds: 15,
      backPercent: 5,
    });
    // 越界 clamp：秒>600→600、percent>100→100、MB>2048→2048
    useSettingsStore.getState().actions.setCustomBuffer({ seconds: 9999, percent: 500, mb: 99999 });
    expect(useSettingsStore.getState().customBuffer).toMatchObject({ seconds: 600, percent: 100, mb: 2048 });
  });

  it('persist 快照含 bufferTier 与 customBuffer', () => {
    useSettingsStore.getState().actions.setBufferTier('UNLIMITED');
    useSettingsStore.getState().actions.setCustomBuffer({ mb: 80 });
    const snapshot = mmkv.getString(SETTINGS_STORE_KEY) ?? '';
    expect(snapshot).toContain('"bufferTier":"UNLIMITED"');
    expect(snapshot).toContain('"customBuffer"');
    expect(snapshot).toContain('"mb":80');
  });

  it('旧快照缺缓冲字段 → 回灌默认；非法档位 → 回退默认', async () => {
    mmkv.set(SETTINGS_STORE_KEY, JSON.stringify({ state: { themeMode: 'dark' }, version: 1 }));
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().bufferTier).toBe(DEFAULT_BUFFER_TIER);
    expect(useSettingsStore.getState().customBuffer).toEqual(DEFAULT_CUSTOM_BUFFER);

    mmkv.set(SETTINGS_STORE_KEY, JSON.stringify({ state: { bufferTier: 'BOGUS' }, version: 1 }));
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().bufferTier).toBe(DEFAULT_BUFFER_TIER);
  });
});

describe('settingsStore（GitHub 加速设置，应用内更新 §4.7）', () => {
  beforeEach(() => {
    mmkv.clearAll();
    useSettingsStore.setState({
      githubProxyEnabled: true,
      githubProxySite: 'auto',
      githubProxyCustomSite: '',
    });
  });

  it('默认值：开启 / 自动 / 空自定义地址', () => {
    const state = useSettingsStore.getState();
    expect(state.githubProxyEnabled).toBe(true);
    expect(state.githubProxySite).toBe('auto');
    expect(state.githubProxyCustomSite).toBe('');
  });

  it('三个 action 写入并持久化到快照', () => {
    const { setGithubProxyEnabled, setGithubProxySite, setGithubProxyCustomSite } =
      useSettingsStore.getState().actions;
    setGithubProxyEnabled(false);
    setGithubProxySite('custom');
    setGithubProxyCustomSite('https://example.com');
    const state = useSettingsStore.getState();
    expect(state.githubProxyEnabled).toBe(false);
    expect(state.githubProxySite).toBe('custom');
    expect(state.githubProxyCustomSite).toBe('https://example.com');
    const snapshot = mmkv.getString(SETTINGS_STORE_KEY) ?? '';
    expect(snapshot).toContain('"githubProxyEnabled":false');
    expect(snapshot).toContain('"githubProxySite":"custom"');
    expect(snapshot).toContain('"githubProxyCustomSite":"https://example.com"');
  });

  it('旧快照缺加速字段 → 回灌默认；非法值 → 开关仅显式 false 关闭、站点键回退自动、地址非字符串清空', async () => {
    mmkv.set(SETTINGS_STORE_KEY, JSON.stringify({ state: { themeMode: 'dark' }, version: 1 }));
    await useSettingsStore.persist.rehydrate();
    let state = useSettingsStore.getState();
    expect(state.githubProxyEnabled).toBe(true);
    expect(state.githubProxySite).toBe('auto');
    expect(state.githubProxyCustomSite).toBe('');

    mmkv.set(
      SETTINGS_STORE_KEY,
      JSON.stringify({
        state: { githubProxyEnabled: false, githubProxySite: 42, githubProxyCustomSite: 'x.com' },
        version: 1,
      })
    );
    await useSettingsStore.persist.rehydrate();
    state = useSettingsStore.getState();
    expect(state.githubProxyEnabled).toBe(false);
    expect(state.githubProxySite).toBe('auto');
    expect(state.githubProxyCustomSite).toBe('x.com');

    mmkv.set(
      SETTINGS_STORE_KEY,
      JSON.stringify({ state: { githubProxyEnabled: 'no', githubProxyCustomSite: 7 }, version: 1 })
    );
    await useSettingsStore.persist.rehydrate();
    state = useSettingsStore.getState();
    expect(state.githubProxyEnabled).toBe(true);
    expect(state.githubProxyCustomSite).toBe('');
  });
});

describe('settingsStore（播放页滑动灵敏度）', () => {
  beforeEach(() => {
    mmkv.clearAll();
    useSettingsStore.setState({ seekSensitivitySeconds: DEFAULT_SEEK_SENSITIVITY_SECONDS });
  });

  it('默认 120 秒（视频页横向拖动满屏宽对应的秒数）', () => {
    expect(DEFAULT_SEEK_SENSITIVITY_SECONDS).toBe(120);
    expect(useSettingsStore.getState().seekSensitivitySeconds).toBe(120);
  });

  it('setSeekSensitivity：写入并持久化到快照；越界值 clamp 到 60–600，非法值回退默认', () => {
    const { setSeekSensitivity } = useSettingsStore.getState().actions;
    setSeekSensitivity(600);
    expect(useSettingsStore.getState().seekSensitivitySeconds).toBe(600);
    expect(mmkv.getString(SETTINGS_STORE_KEY) ?? '').toContain('"seekSensitivitySeconds":600');

    setSeekSensitivity(0);
    expect(useSettingsStore.getState().seekSensitivitySeconds).toBe(60);
    setSeekSensitivity(9999);
    expect(useSettingsStore.getState().seekSensitivitySeconds).toBe(600);
    setSeekSensitivity(Number.NaN);
    expect(useSettingsStore.getState().seekSensitivitySeconds).toBe(120);
  });

  it('旧快照缺字段 / 非法值 → 回灌为 120；越界值 clamp', async () => {
    mmkv.set(SETTINGS_STORE_KEY, JSON.stringify({ state: { themeMode: 'dark' }, version: 1 }));
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().seekSensitivitySeconds).toBe(120);
    expect(useSettingsStore.getState().themeMode).toBe('dark');

    mmkv.set(
      SETTINGS_STORE_KEY,
      JSON.stringify({ state: { seekSensitivitySeconds: 'fast' }, version: 1 })
    );
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().seekSensitivitySeconds).toBe(120);

    mmkv.set(
      SETTINGS_STORE_KEY,
      JSON.stringify({ state: { seekSensitivitySeconds: 3000 }, version: 1 })
    );
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().seekSensitivitySeconds).toBe(600);
  });
});

describe('settingsStore（播放页长按倍速）', () => {
  beforeEach(() => {
    mmkv.clearAll();
    useSettingsStore.setState({ longPressSpeed: DEFAULT_LONG_PRESS_SPEED });
  });

  it('默认 3 倍（视频播放页长按起速的倍率）', () => {
    expect(DEFAULT_LONG_PRESS_SPEED).toBe(3);
    expect(useSettingsStore.getState().longPressSpeed).toBe(3);
  });

  it('setLongPressSpeed：写入并持久化到快照；越界值 clamp 到 2–5，非法值回退默认', () => {
    const { setLongPressSpeed } = useSettingsStore.getState().actions;
    setLongPressSpeed(5);
    expect(useSettingsStore.getState().longPressSpeed).toBe(5);
    expect(mmkv.getString(SETTINGS_STORE_KEY) ?? '').toContain('"longPressSpeed":5');

    setLongPressSpeed(1);
    expect(useSettingsStore.getState().longPressSpeed).toBe(2);
    setLongPressSpeed(9);
    expect(useSettingsStore.getState().longPressSpeed).toBe(5);
    setLongPressSpeed(Number.NaN);
    expect(useSettingsStore.getState().longPressSpeed).toBe(3);
  });

  it('旧快照缺字段 / 非法值 → 回灌为 3；越界值 clamp', async () => {
    mmkv.set(SETTINGS_STORE_KEY, JSON.stringify({ state: { themeMode: 'dark' }, version: 1 }));
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().longPressSpeed).toBe(3);
    expect(useSettingsStore.getState().themeMode).toBe('dark');

    mmkv.set(
      SETTINGS_STORE_KEY,
      JSON.stringify({ state: { longPressSpeed: 'fast' }, version: 1 })
    );
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().longPressSpeed).toBe(3);

    mmkv.set(
      SETTINGS_STORE_KEY,
      JSON.stringify({ state: { longPressSpeed: 99 }, version: 1 })
    );
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().longPressSpeed).toBe(5);
  });
});

describe('settingsStore（图片库预览使用原画）', () => {
  beforeEach(() => {
    mmkv.clearAll();
    useSettingsStore.setState({ photoPreviewUseOriginal: false });
  });

  it('默认关闭（网格与查看器按屏幕尺寸取缩放图）', () => {
    expect(useSettingsStore.getState().photoPreviewUseOriginal).toBe(false);
  });

  it('setPhotoPreviewUseOriginal 写入并持久化到快照', () => {
    useSettingsStore.getState().actions.setPhotoPreviewUseOriginal(true);
    expect(useSettingsStore.getState().photoPreviewUseOriginal).toBe(true);
    expect(mmkv.getString(SETTINGS_STORE_KEY) ?? '').toContain('"photoPreviewUseOriginal":true');

    useSettingsStore.getState().actions.setPhotoPreviewUseOriginal(false);
    expect(useSettingsStore.getState().photoPreviewUseOriginal).toBe(false);
  });

  it('旧快照缺字段 / 非法值 → 回灌为关闭', async () => {
    mmkv.set(SETTINGS_STORE_KEY, JSON.stringify({ state: { themeMode: 'dark' }, version: 1 }));
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().photoPreviewUseOriginal).toBe(false);

    mmkv.set(
      SETTINGS_STORE_KEY,
      JSON.stringify({ state: { photoPreviewUseOriginal: 'yes' }, version: 1 })
    );
    await useSettingsStore.persist.rehydrate();
    expect(useSettingsStore.getState().photoPreviewUseOriginal).toBe(false);
  });
});
