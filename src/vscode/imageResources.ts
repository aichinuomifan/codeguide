import { realpath } from "node:fs/promises";
import path from "node:path";
import * as vscode from "vscode";
import { resolveInsideRoot } from "../core/locator";
import { collectTourImageSources, normalizeLocalImageSource } from "../core/markdownImages";
import type { Tour } from "../shared/types";

async function staysInsideRealRoot(baseUri: vscode.Uri, targetUri: vscode.Uri): Promise<boolean> {
  if (baseUri.scheme !== "file") return true;
  try {
    const [realRoot, realTarget] = await Promise.all([realpath(baseUri.fsPath), realpath(targetUri.fsPath)]);
    const relative = path.relative(realRoot, realTarget);
    return relative.length > 0 && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
  } catch {
    return false;
  }
}

/**
 * Authorizes only existing workspace-local images that are actually referenced by the tour.
 * The returned map is keyed by the Markdown-it normalized token src.
 */
export async function createImageResourceMap(tour: Tour, baseUri: vscode.Uri, webview: vscode.Webview): Promise<Record<string, string>> {
  const resources: Record<string, string> = {};
  for (const source of collectTourImageSources(tour)) {
    const normalized = normalizeLocalImageSource(source);
    if (!normalized.ok) continue;
    const resolved = resolveInsideRoot(baseUri.fsPath, normalized.relativePath);
    if (!resolved.ok) continue;
    const target = baseUri.scheme === "file"
      ? vscode.Uri.file(resolved.fsPath)
      : vscode.Uri.joinPath(baseUri, ...normalized.relativePath.split("/"));
    try {
      const stat = await vscode.workspace.fs.stat(target);
      if ((stat.type & vscode.FileType.File) === 0) continue;
    } catch {
      continue;
    }
    if (!(await staysInsideRealRoot(baseUri, target))) continue;
    resources[source] = webview.asWebviewUri(target).toString();
  }
  return resources;
}
