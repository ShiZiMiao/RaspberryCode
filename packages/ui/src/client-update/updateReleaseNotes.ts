import type { Locale, PostUpdateReleaseNotesPayload } from "@raspberrycode/shared";

export type LocalizedUpdateReleaseNotes = {
  title: string;
  markdown: string;
};

/**
 * 应用内更新日志不需要 GitHub Release 页的「下载地址」章节：
 * 安装包由自动更新或发布页负责，更新入口和弹窗里只应展示版本变更内容。
 */
function omitDownloadLinksSection(markdown: string): string {
  const sectionPattern =
    /(?:^|\r?\n)#{1,6}[ \t]*下载地址[ \t]*(?:\r?\n|$)[\s\S]*?(?=\r?\n#{1,6}[ \t]|$)/;
  if (!sectionPattern.test(markdown)) {
    return markdown;
  }
  return markdown
    .replace(
      /(?:^|\r?\n)#{1,6}[ \t]*下载地址[ \t]*(?:\r?\n|$)[\s\S]*?(?=\r?\n#{1,6}[ \t]|$)/g,
      "",
    )
    .replace(/^(?:\r?\n)+/, "")
    .trimEnd();
}

export function getLocalizedUpdateReleaseNotes(
  payload: PostUpdateReleaseNotesPayload | undefined,
  locale: Locale,
): LocalizedUpdateReleaseNotes | null {
  if (!payload) {
    return null;
  }

  const defaultReleaseNotes = {
    title: payload.title,
    markdown: payload.markdown,
  };
  const localizedReleaseNotes =
    payload.releaseNotesByLocale?.[locale] ??
    (locale === "zh-CN"
      ? defaultReleaseNotes
      : (payload.releaseNotesByLocale?.["zh-CN"] ?? defaultReleaseNotes));

  return {
    title: localizedReleaseNotes.title,
    markdown: omitDownloadLinksSection(localizedReleaseNotes.markdown),
  };
}

export function formatUpdateReleaseDate(
  releaseDate: string | undefined,
  locale: Locale,
): string | null {
  if (!releaseDate) {
    return null;
  }

  const date = new Date(releaseDate);
  if (Number.isNaN(date.getTime())) {
    return releaseDate;
  }

  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "long",
    day: "numeric",
    // update feed 的 releaseDate 通常是 UTC 零点。按用户本地时区格式化会让
    // 美洲等时区显示成前一天，hover 中只展示发布日期时应保持 feed 日期稳定。
    timeZone: "UTC",
  }).format(date);
}
