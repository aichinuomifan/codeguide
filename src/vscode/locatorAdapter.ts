import * as vscode from "vscode";
import {
  locateInDocument,
  resolveInsideRoot,
  type CodeSymbol,
  type TextRange
} from "../core/locator";
import type { TourLocation, UnresolvedLocationView } from "../shared/types";
import type { CatalogValidEntry } from "./catalog";

export type ResolutionFailureCode = UnresolvedLocationView["code"];

export interface ResolvedLocation {
  status: "resolved";
  location: TourLocation;
  uri: vscode.Uri;
  range: vscode.Range;
  via: "symbol" | "file";
  symbolFound: boolean;
}

export interface UnresolvedLocation {
  status: "unresolved";
  location: TourLocation;
  uri?: vscode.Uri;
  code: ResolutionFailureCode;
  reason: string;
  originalText: string;
}

export type LocationResolution = ResolvedLocation | UnresolvedLocation;

interface RangeLike {
  start: { line: number; character: number };
  end: { line: number; character: number };
}

function isRangeLike(value: unknown): value is RangeLike {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as Partial<RangeLike>;
  return typeof candidate.start?.line === "number"
    && typeof candidate.start?.character === "number"
    && typeof candidate.end?.line === "number"
    && typeof candidate.end?.character === "number";
}

function toTextRange(range: RangeLike): TextRange {
  return {
    start: { line: range.start.line, character: range.start.character },
    end: { line: range.end.line, character: range.end.character }
  };
}

function normalizeSymbols(raw: unknown): CodeSymbol[] {
  if (!Array.isArray(raw)) return [];
  const result: CodeSymbol[] = [];
  for (const item of raw) {
    if (typeof item !== "object" || item === null) continue;
    const candidate = item as Record<string, unknown>;
    if (typeof candidate.name !== "string") continue;

    // DocumentSymbol: hierarchical, with a direct range and optional children.
    if (isRangeLike(candidate.range)) {
      result.push({
        name: candidate.name,
        range: toTextRange(candidate.range),
        ...(Array.isArray(candidate.children) ? { children: normalizeSymbols(candidate.children) } : {})
      });
      continue;
    }

    // SymbolInformation: flat, with a location and optional containerName.
    const location = candidate.location;
    if (typeof location === "object" && location !== null) {
      const range = (location as { range?: unknown }).range;
      if (isRangeLike(range)) {
        const containerName = typeof candidate.containerName === "string" && candidate.containerName.length > 0
          ? `${candidate.containerName}.${candidate.name}`
          : undefined;
        result.push({
          name: candidate.name,
          ...(containerName ? { qualifiedName: containerName } : {}),
          range: toTextRange(range)
        });
      }
    }
  }
  return result;
}

export async function readDocumentSymbols(uri: vscode.Uri): Promise<CodeSymbol[]> {
  try {
    const raw: unknown = await vscode.commands.executeCommand("vscode.executeDocumentSymbolProvider", uri);
    return normalizeSymbols(raw);
  } catch {
    // Languages without a symbol provider simply fall back to file-wide matching.
    return [];
  }
}

function targetUri(baseUri: vscode.Uri, fsPath: string, relativeFile: string): vscode.Uri {
  if (baseUri.scheme === "file") return vscode.Uri.file(fsPath);
  return vscode.Uri.joinPath(baseUri, ...relativeFile.replace(/\\/g, "/").split("/").filter(Boolean));
}

export async function resolveTourLocation(entry: CatalogValidEntry, location: TourLocation): Promise<LocationResolution> {
  const pathResult = resolveInsideRoot(entry.baseUri.fsPath, location.file);
  if (!pathResult.ok) {
    return {
      status: "unresolved",
      location,
      code: "path-outside-workspace",
      reason: `${pathResult.reason}：${location.file}`,
      originalText: location.text
    };
  }

  const uri = targetUri(entry.baseUri, pathResult.fsPath, location.file);
  let document: vscode.TextDocument;
  try {
    document = await vscode.workspace.openTextDocument(uri);
  } catch {
    return {
      status: "unresolved",
      location,
      uri,
      code: "file-missing",
      reason: `文件 "${location.file}" 不存在或无法打开。`,
      originalText: location.text
    };
  }

  const symbols = await readDocumentSymbols(document.uri);
  const result = locateInDocument(
    { file: location.file, ...(location.symbol ? { symbol: location.symbol } : {}), text: location.text },
    { text: document.getText(), symbols }
  );
  if (result.status === "unresolved") {
    return {
      status: "unresolved",
      location,
      uri,
      code: result.code,
      reason: result.reason,
      originalText: result.originalText
    };
  }
  return {
    status: "resolved",
    location,
    uri,
    range: new vscode.Range(
      result.range.start.line,
      result.range.start.character,
      result.range.end.line,
      result.range.end.character
    ),
    via: result.via,
    symbolFound: result.symbolFound
  };
}

export function toUnresolvedView(resolution: UnresolvedLocation): UnresolvedLocationView {
  return {
    locationId: resolution.location.id,
    role: resolution.location.role,
    file: resolution.location.file,
    ...(resolution.location.symbol ? { symbol: resolution.location.symbol } : {}),
    originalText: resolution.originalText,
    code: resolution.code,
    reason: resolution.reason
  };
}
