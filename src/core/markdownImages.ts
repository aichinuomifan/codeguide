import MarkdownIt from "markdown-it";
import type { Tour } from "../shared/types";

export const SUPPORTED_IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg", ".avif"]);

export type LocalImageSource =
  | { ok: true; relativePath: string }
  | { ok: false; reason: string };

const parser = new MarkdownIt({ html: false, linkify: false, breaks: false });

function collectFromTokens(tokens: ReturnType<MarkdownIt["parse"]>, result: Set<string>): void {
  for (const token of tokens) {
    if (token.type === "image") {
      const source = token.attrGet("src");
      if (source) result.add(source);
    }
    if (token.children && token.children.length > 0) collectFromTokens(token.children, result);
  }
}

/** Collect Markdown image sources from fields rendered by the explanation Webview. */
export function collectTourImageSources(tour: Tour): string[] {
  const result = new Set<string>();
  for (const step of tour.steps) {
    collectFromTokens(parser.parse(step.body, {}), result);
    if (step.why) collectFromTokens(parser.parse(step.why.body, {}), result);
    if (step.check) {
      collectFromTokens(parser.parseInline(step.check.question, {}), result);
      collectFromTokens(parser.parse(step.check.answer, {}), result);
    }
  }
  return [...result];
}

/**
 * Converts a Markdown image URL into a workspace-relative local path candidate.
 * Remote URLs, data URIs, absolute paths, traversal, and unsupported media are rejected.
 */
export function normalizeLocalImageSource(source: string): LocalImageSource {
  if (typeof source !== "string" || source.trim().length === 0) return { ok: false, reason: "图片路径为空" };
  let decoded: string;
  try {
    decoded = decodeURIComponent(source.trim());
  } catch {
    return { ok: false, reason: "图片路径包含无效的转义序列" };
  }
  if (decoded.includes("\0")) return { ok: false, reason: "图片路径包含非法字符" };
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(decoded) || decoded.startsWith("//")) {
    return { ok: false, reason: "只允许工作区内的本地图片" };
  }
  const normalized = decoded.replace(/\\/g, "/");
  if (normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized)) {
    return { ok: false, reason: "图片路径必须是工作区相对路径" };
  }
  const segments = normalized.split("/");
  if (segments.some((segment) => segment === "..")) {
    return { ok: false, reason: "图片路径不能通过 .. 逃出工作区" };
  }
  const clean = segments.filter((segment) => segment.length > 0 && segment !== ".").join("/");
  if (!clean) return { ok: false, reason: "图片路径为空" };
  const dot = clean.lastIndexOf(".");
  const extension = dot >= 0 ? clean.slice(dot).toLowerCase() : "";
  if (!SUPPORTED_IMAGE_EXTENSIONS.has(extension)) {
    return { ok: false, reason: `不支持的图片类型 "${extension || "无扩展名"}"` };
  }
  return { ok: true, relativePath: clean };
}
