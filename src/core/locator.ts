import path from "node:path";

export interface TextPosition {
  line: number;
  character: number;
}

export interface TextRange {
  start: TextPosition;
  end: TextPosition;
}

export interface CodeSymbol {
  name: string;
  qualifiedName?: string;
  range: TextRange;
  children?: CodeSymbol[];
}

export interface DocumentSnapshot {
  text: string;
  symbols?: CodeSymbol[];
}

export interface LocateRequest {
  file: string;
  symbol?: string;
  text: string;
}

export type LocateFailureCode = "file-missing" | "text-not-found" | "ambiguous";

export interface LocateSuccess {
  status: "resolved";
  range: TextRange;
  via: "symbol" | "file";
  symbolFound: boolean;
}

export interface LocateFailure {
  status: "unresolved";
  code: LocateFailureCode;
  reason: string;
  originalText: string;
  candidates?: TextRange[];
}

export type LocateResult = LocateSuccess | LocateFailure;

export type PathResolution =
  | { ok: true; fsPath: string }
  | { ok: false; reason: string };

/**
 * Resolves a tour-relative path and guarantees that it stays below rootDir.
 */
export function resolveInsideRoot(rootDir: string, relativePath: string): PathResolution {
  if (typeof relativePath !== "string" || relativePath.trim().length === 0) {
    return { ok: false, reason: "路径为空" };
  }
  const normalized = relativePath.replace(/\\/g, "/");
  if (normalized.includes("\0")) return { ok: false, reason: "路径包含非法字符" };
  if (normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized)) {
    return { ok: false, reason: "导览中的文件路径必须是相对工作区目录的路径" };
  }
  const resolvedRoot = path.resolve(rootDir);
  const target = path.resolve(resolvedRoot, ...normalized.split("/").filter(Boolean));
  const relative = path.relative(resolvedRoot, target);
  if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    return { ok: false, reason: "相对路径逃出了允许的工作区目录" };
  }
  return { ok: true, fsPath: target };
}

interface NormalizedText {
  text: string;
  starts: number[];
  ends: number[];
}

function isWhitespace(char: string): boolean {
  return /\s/.test(char);
}

/** Collapse every whitespace run to one space while retaining original offsets. */
function normalizeWithOffsets(source: string): NormalizedText {
  let text = "";
  const starts: number[] = [];
  const ends: number[] = [];
  let index = 0;
  while (index < source.length) {
    if (isWhitespace(source[index] ?? "")) {
      let end = index + 1;
      while (end < source.length && isWhitespace(source[end] ?? "")) end++;
      text += " ";
      starts.push(index);
      ends.push(end);
      index = end;
    } else {
      text += source[index];
      starts.push(index);
      ends.push(index + 1);
      index++;
    }
  }
  return { text, starts, ends };
}

function normalizeNeedle(source: string): string {
  return normalizeWithOffsets(source).text.trim();
}

function computeLineStarts(text: string): number[] {
  const starts = [0];
  for (let index = 0; index < text.length; index++) {
    if (text.charCodeAt(index) === 10) starts.push(index + 1);
  }
  return starts;
}

function positionToOffset(lineStarts: number[], textLength: number, position: TextPosition): number {
  const line = Math.max(0, Math.min(lineStarts.length - 1, position.line));
  const lineStart = lineStarts[line] ?? 0;
  const nextLineStart = lineStarts[line + 1] ?? textLength;
  const lineEnd = Math.max(lineStart, nextLineStart - 1);
  return Math.max(lineStart, Math.min(lineEnd, lineStart + Math.max(0, position.character)));
}

function offsetToPosition(lineStarts: number[], offset: number): TextPosition {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if ((lineStarts[middle] ?? 0) <= offset) low = middle + 1;
    else high = middle - 1;
  }
  const line = Math.max(0, high);
  return { line, character: offset - (lineStarts[line] ?? 0) };
}

function rangeFromOffsets(lineStarts: number[], startOffset: number, endOffset: number): TextRange {
  return {
    start: offsetToPosition(lineStarts, startOffset),
    end: offsetToPosition(lineStarts, endOffset)
  };
}

function findSymbolRanges(symbols: CodeSymbol[] | undefined, symbolPath: string): TextRange[] {
  if (!symbols || symbols.length === 0) return [];
  const parts = symbolPath.split(".").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return [];
  const directMatches: TextRange[] = [];
  const walk = (nodes: CodeSymbol[], partIndex: number, found: TextRange[]): void => {
    for (const node of nodes) {
      if (node.name === parts[partIndex] && partIndex === parts.length - 1) {
        found.push(node.range);
      } else if (node.name === parts[partIndex] && node.children) {
        walk(node.children, partIndex + 1, found);
      }
      if (partIndex === 0 && node.name === symbolPath) {
        found.push(node.range);
      }
      if (partIndex === 0 && node.qualifiedName === symbolPath) {
        found.push(node.range);
      }
    }
  };
  walk(symbols, 0, directMatches);
  // De-duplicate identical ranges that can come from flat symbol providers.
  const seen = new Set<string>();
  return directMatches.filter((range) => {
    const key = JSON.stringify(range);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function unresolved(code: LocateFailureCode, reason: string, originalText: string, candidates?: TextRange[]): LocateFailure {
  return {
    status: "unresolved",
    code,
    reason,
    originalText,
    ...(candidates && candidates.length > 0 ? { candidates: candidates.slice(0, 50) } : {})
  };
}

/**
 * Pure locator: identical inputs always produce identical ranges and no global state is read.
 */
export function locateInDocument(request: LocateRequest, document: DocumentSnapshot | undefined): LocateResult {
  const originalText = request.text;
  if (!document) {
    return unresolved("file-missing", `文件 "${request.file}" 不存在或无法打开。`, originalText);
  }

  const needle = normalizeNeedle(request.text);
  if (needle.length === 0) {
    return unresolved("text-not-found", "原始片段为空，无法定位代码。", originalText);
  }

  const lineStarts = computeLineStarts(document.text);
  const normalized = normalizeWithOffsets(document.text);
  const wholeRange: TextRange = {
    start: { line: 0, character: 0 },
    end: offsetToPosition(lineStarts, document.text.length)
  };

  const requestedSymbol = request.symbol?.trim();
  let scopes: TextRange[] = [wholeRange];
  let via: "symbol" | "file" = "file";
  let symbolFound = false;

  if (requestedSymbol) {
    const matches = findSymbolRanges(document.symbols, requestedSymbol);
    if (matches.length > 0) {
      scopes = matches;
      via = "symbol";
      symbolFound = true;
    }
  }

  const scopeOffsets = scopes.map((scope) => ({
    start: positionToOffset(lineStarts, document.text.length, scope.start),
    end: positionToOffset(lineStarts, document.text.length, scope.end)
  }));

  const matches: TextRange[] = [];
  const seen = new Set<string>();
  let searchFrom = 0;
  while (searchFrom <= normalized.text.length - needle.length) {
    const normalizedIndex = normalized.text.indexOf(needle, searchFrom);
    if (normalizedIndex === -1) break;
    const lastIndex = normalizedIndex + needle.length - 1;
    const startOffset = normalized.starts[normalizedIndex];
    const endOffset = normalized.ends[lastIndex];
    if (startOffset !== undefined && endOffset !== undefined) {
      const insideScope = scopeOffsets.some((scope) => startOffset >= scope.start && endOffset <= scope.end);
      if (insideScope) {
        const range = rangeFromOffsets(lineStarts, startOffset, endOffset);
        const key = `${range.start.line}:${range.start.character}-${range.end.line}:${range.end.character}`;
        if (!seen.has(key)) {
          seen.add(key);
          matches.push(range);
        }
      }
    }
    searchFrom = normalizedIndex + 1;
  }

  const scopeDescription = via === "symbol" ? `符号 "${requestedSymbol}"` : `文件 "${request.file}"`;
  if (matches.length === 0) {
    const hint = requestedSymbol && !symbolFound
      ? `未找到符号 "${requestedSymbol}"，回退到整个文件后仍未找到原始片段。`
      : `在${scopeDescription}的范围内没有找到原始片段。`;
    return unresolved("text-not-found", hint, originalText);
  }
  if (matches.length > 1) {
    return unresolved(
      "ambiguous",
      `在${scopeDescription}中找到 ${matches.length} 处相同的片段，无法确定应该高亮哪一处。`,
      originalText,
      matches
    );
  }
  const range = matches[0];
  if (!range) return unresolved("text-not-found", `在${scopeDescription}中没有找到原始片段。`, originalText);
  return { status: "resolved", range, via, symbolFound };
}
