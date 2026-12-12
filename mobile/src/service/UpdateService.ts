/**
 * 应用版本检查（GitHub Releases）：读取公开仓库的正式 Release 列表取首条
 * （跳过预发布/草稿），与当前 APP_VERSION 数值比较，并解析出本端安装包资产
 * （供 AppUpdateService 应用内下载，应用内更新设计 §7.1）。发版形态为「同 tag 双 APK」
 * 单 Release 流（TV 设计 §4.2，2026-11-28 修订）：单一 v* tag 序列即双端统一版本，
 * Latest 徽标即本流、无端前缀过滤需求；列表端点 + 预发布/草稿防御保留
 * （不单点依赖 releases/latest 端点）。本类只依赖 fetch，不含下载与安装的原生能力。
 */
import { GITHUB_RELEASES_API_URL } from '@/constant/app';
import { APK_FILE_SUFFIX, MOBILE_APK_ASSET_PREFIX } from '@/constant/appUpdate';
import { compareVersion } from '@/util/semver';

/** 检查请求超时（GitHub 无响应时不无限等待） */
const REQUEST_TIMEOUT_MS = 10_000;

/** 列表页大小（发版频率低，30 条足够覆盖最新正式版；不足时翻页参数预留） */
const RELEASES_PER_PAGE = 30;

/** Release 中的安装包资产（GitHub DTO 子集） */
export interface ReleaseAssetInfo {
  /** 资产名（如 StreamIsle-mobile-1.2.1.apk；落盘文件名同此） */
  name: string;
  /** 下载地址（github.com/.../releases/download/...；加速时作前缀拼接的原始地址） */
  url: string;
  /** 文件大小（字节；探测与下载后校验的依据） */
  sizeBytes: number;
  /** SHA-256 摘要（"sha256:<hex>"）；GitHub 未提供时为 null。当前不参与校验，解析保留 */
  digest: string | null;
}

/** 最新 Release 的展示字段（GitHub DTO 子集） */
export interface AppReleaseInfo {
  /** 去掉 v 前缀的版本号（如 1.2.0） */
  version: string;
  /** Release 标题（缺省回退标签名） */
  name: string;
  /** 更新说明（Markdown 原文，更新页展示前经 formatReleaseNotes 清洗） */
  notes: string;
  /** Release 页面地址（下载入口） */
  htmlUrl: string;
  /** 本端安装包资产；Release 未附加匹配资产时为 null（页面回退浏览器下载） */
  asset: ReleaseAssetInfo | null;
}

/** 标签名 → 版本号（去 v 前缀，其余交给 compareVersion 逐段比较） */
export function normalizeReleaseVersion(tagName: string): string {
  return tagName.trim().replace(/^v/i, '');
}

/** latest 版本是否高于当前版本 */
export function isNewerVersion(currentVersion: string, latestVersion: string): boolean {
  return compareVersion(latestVersion, currentVersion) > 0;
}

/** Release 说明轻量清洗：去标题/引用/粗体/行内代码/图片/链接标记，列表符号统一为圆点 */
export function formatReleaseNotes(notes: string): string {
  return notes
    .split('\n')
    .map((line) =>
      line
        .replace(/^#{1,6}\s*/, '')
        .replace(/^\s*>\s?/, '')
        .replace(/^\s*[-*+]\s+/, '• ')
        .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export class UpdateService {
  /**
   * 拉取最新正式 Release。列表端点取首条非预发布/非草稿（GitHub 列表按发布时间
   * 倒序）。网络失败 / 非 200 / 响应缺字段 / 无正式 Release 统一抛错，
   * 由更新页呈现「检查失败」状态（不区分错误类型，避免暴露实现细节）。
   *
   * @param assetPrefix 本端安装包资产名前缀（手机 / TV 从同一 Release 各取各的包）
   */
  async fetchLatestRelease(assetPrefix: string = MOBILE_APK_ASSET_PREFIX): Promise<AppReleaseInfo> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(`${GITHUB_RELEASES_API_URL}?per_page=${RELEASES_PER_PAGE}`, {
        headers: {
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`GitHub Releases 请求失败：HTTP ${response.status}`);
      }
      const payload = (await response.json()) as unknown;
      if (!Array.isArray(payload)) {
        throw new Error('GitHub Releases 响应缺少必要字段');
      }
      const record = (payload as Record<string, unknown>[]).find(
        (item) => typeof item.tag_name === 'string' && item.prerelease !== true && item.draft !== true
      );
      if (record === undefined) {
        throw new Error('未找到正式 Release');
      }
      const tagName = (record.tag_name as string).trim();
      if (typeof record.html_url !== 'string') {
        throw new Error('GitHub Releases 响应缺少必要字段');
      }
      return {
        version: normalizeReleaseVersion(tagName),
        name: typeof record.name === 'string' && record.name.trim() !== '' ? record.name : tagName,
        notes: typeof record.body === 'string' ? record.body.trim() : '',
        htmlUrl: record.html_url,
        asset: pickApkAsset(record.assets, assetPrefix),
      };
    } finally {
      clearTimeout(timer);
    }
  }
}

/**
 * 从 Release 资产列表挑出本端安装包：名称以 assetPrefix 开头且以 .apk 结尾，
 * 且大小为正、下载地址为字符串；取第一个满足者，没有则返回 null。
 * 按前缀而非完整文件名匹配——资产命名规则调整时不需要改代码。
 */
function pickApkAsset(
  assets: unknown,
  assetPrefix: string
): ReleaseAssetInfo | null {
  if (!Array.isArray(assets)) {
    return null;
  }
  for (const entry of assets) {
    if (typeof entry !== 'object' || entry === null) {
      continue;
    }
    const asset = entry as Record<string, unknown>;
    const { name, size, digest } = asset;
    const url = asset.browser_download_url;
    if (typeof name !== 'string' || typeof url !== 'string' || typeof size !== 'number') {
      continue;
    }
    if (!(size > 0) || !name.startsWith(assetPrefix) || !name.endsWith(APK_FILE_SUFFIX)) {
      continue;
    }
    return {
      name,
      url,
      sizeBytes: size,
      digest: typeof digest === 'string' && digest !== '' ? digest : null,
    };
  }
  return null;
}

/** 全局单例 */
export const updateService = new UpdateService();
