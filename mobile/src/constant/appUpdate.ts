/**
 * 应用内更新域常量（应用内更新设计 §7.7）：GitHub 加速站点与线路探测、安装包下载与安装。
 * 禁魔法数字：GithubProxyService / AppUpdateService / 更新页 / 加速设置页唯一出处。
 * 纯数据文件，不引入任何原生依赖（TV 侧共享层引用安全）。
 */

/** githubProxySite 取值：自动选择（并发探测取首个合格线路） */
export const GITHUB_PROXY_AUTO_KEY = 'auto';

/** githubProxySite 取值：自定义站点（地址取 githubProxyCustomSite） */
export const GITHUB_PROXY_CUSTOM_KEY = 'custom';

/**
 * GitHub 反向代理站列表（顺序即候选优先序）。照搬 Ghost-Downloader
 * features/github_pack/config.py 的 GITHUB_PROXY_SITES，不按时点可用性增删
 * （可用性随时间变化，由自动探测筛掉坏站，应用内更新设计 D12）。
 */
export const GITHUB_PROXY_SITE_LIST: readonly string[] = [
  'https://gh-proxy.com',
  'https://gh-proxy.org',
  'https://cdn.gh-proxy.org',
  'https://edgeone.gh-proxy.org',
  'https://hk.gh-proxy.org',
  'https://ghfast.top',
  'https://ghfile.geekertao.top',
  'https://gh.chjina.com',
  'https://gh.monlor.com',
  'https://gh.jasonzeng.dev',
  'https://ghproxy.monkeyray.net',
  'https://github.ednovas.xyz',
  'https://gh.nxnow.top',
  'https://ghproxy.cxkpro.top',
  'https://fastgit.cc',
  'https://gh.zwy.one',
  'https://gitproxy.mrhjx.cn',
  'https://github.boki.moe',
  'https://gh.xxooo.cf',
  'https://gh.llkk.cc',
  'https://wget.la',
];

/** 线路探测超时（毫秒；含「响应头已到但响应体不来」的等待，应用内更新设计 §5） */
export const GITHUB_PROBE_TIMEOUT_MS = 5_000;

/** 线路探测在途请求上限（全部并发会触发部分站点限流返回 429） */
export const GITHUB_PROBE_CONCURRENCY = 8;

/** 线路探测的 Range 头：只取前 2 字节验 APK 文件头 */
export const GITHUB_PROBE_RANGE_VALUE = 'bytes=0-1';

/** APK（ZIP）文件头前 2 字节的十六进制 */
export const APK_MAGIC_HEX = '504b';

/** APK（ZIP）文件头前 4 字节的 Base64 前缀（50 4B 03 04 → "UEsDBA=="） */
export const APK_MAGIC_BASE64_PREFIX = 'UEsDBA';

/** 校验文件头时读取的字节数 */
export const APK_MAGIC_READ_BYTES = 4;

/** 下载停滞看门狗的检查间隔（毫秒） */
export const UPDATE_STALL_CHECK_INTERVAL_MS = 5_000;

/** 取消后清理半截安装包的最大尝试次数（原生中止是异步的，删除可能被重新写入打断） */
export const CANCEL_CLEANUP_MAX_ATTEMPTS = 3;

/** 清理重试间隔（毫秒） */
export const CANCEL_CLEANUP_RETRY_DELAY_MS = 300;

/** 拉起系统安装器的意图动作（IntentLauncher.ActivityAction.VIEW） */
export const APK_INSTALL_ACTION = 'android.intent.action.VIEW';

/** 下载停滞判定（毫秒；距上次进度的最长时间，超过即判该线路失败并换下一个） */
export const UPDATE_DOWNLOAD_STALL_TIMEOUT_MS = 30_000;

/** 下载进度写入 store 的节流（毫秒） */
export const UPDATE_PROGRESS_THROTTLE_MS = 500;

/** cacheDirectory 下的更新包目录名 */
export const UPDATE_DOWNLOAD_DIR_NAME = 'updates';

/** 手机端安装包资产名前缀（REL-S2 命名 StreamIsle-mobile-{version}.apk） */
export const MOBILE_APK_ASSET_PREFIX = 'StreamIsle-mobile-';

/** TV 端安装包资产名前缀（TV 端接入更新界面时传给 fetchLatestRelease） */
export const TV_APK_ASSET_PREFIX = 'StreamIsle-tv-';

/** 安装包资产名后缀 */
export const APK_FILE_SUFFIX = '.apk';

/** APK 的 MIME 类型（系统安装器识别） */
export const APK_MIME_TYPE = 'application/vnd.android.package-archive';

/** Intent 标志 FLAG_GRANT_READ_URI_PERMISSION：安装器读取 content:// 安装包所需 */
export const INTENT_FLAG_GRANT_READ = 1;

/** 延迟测量目标：本仓库一个固定的 Release 资产地址（只探测不下载） */
export const LATENCY_PROBE_TARGET_URL =
  'https://github.com/FQXCS/stream-isle-app/releases/download/v1.2.1/StreamIsle-mobile-1.2.1.apk';
