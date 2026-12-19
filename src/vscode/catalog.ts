import path from "node:path";
import * as vscode from "vscode";
import { parseTourYaml } from "../core/parser";
import type { Tour, TourValidationIssue } from "../shared/types";

export interface CatalogValidEntry {
  kind: "valid";
  uri: vscode.Uri;
  baseUri: vscode.Uri;
  fileName: string;
  relativeTourPath: string;
  source: string;
  tour: Tour;
}

export interface CatalogInvalidEntry {
  kind: "invalid";
  uri: vscode.Uri;
  baseUri: vscode.Uri;
  fileName: string;
  relativeTourPath: string;
  source?: string;
  issues: TourValidationIssue[];
}

export type CatalogEntry = CatalogValidEntry | CatalogInvalidEntry;

const DISCOVERY_EXCLUDE = "**/{node_modules,.git,dist,build,out,coverage,target,bin,obj}/**";
const IGNORED_SEGMENTS = new Set(["node_modules", ".git", "dist", "build", "out", "coverage", "target", "bin", "obj"]);
const MAX_TOUR_BYTES = 2 * 1024 * 1024;

function keyOf(uri: vscode.Uri): string {
  return uri.toString();
}

function isTourUri(uri: vscode.Uri): boolean {
  return /\.walk\.ya?ml$/i.test(uri.path);
}

function isInsideIgnoredDirectory(uri: vscode.Uri): boolean {
  return uri.path.split("/").some((segment) => IGNORED_SEGMENTS.has(segment));
}

export class TourCatalog implements vscode.Disposable {
  private readonly entries = new Map<string, CatalogEntry>();
  private readonly changeEmitter = new vscode.EventEmitter<void>();
  private readonly disposables: vscode.Disposable[] = [];
  private readonly documentTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly generations = new Map<string, number>();
  private watchers: vscode.FileSystemWatcher[] = [];

  readonly onDidChange = this.changeEmitter.event;

  constructor(private readonly output: vscode.OutputChannel) {}

  async initialize(): Promise<void> {
    this.recreateWatchers();
    this.disposables.push(
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        this.recreateWatchers();
        void this.refreshAll();
      }),
      vscode.workspace.onDidChangeTextDocument((event) => {
        if (isTourUri(event.document.uri)) this.scheduleDocumentParse(event.document);
      }),
      vscode.workspace.onDidCloseTextDocument((document) => {
        if (!isTourUri(document.uri)) return;
        // A dirty tour closed without saving must revert to the on-disk version.
        const timerKey = keyOf(document.uri);
        const existing = this.documentTimers.get(timerKey);
        if (existing) clearTimeout(existing);
        const timer = setTimeout(() => {
          this.documentTimers.delete(timerKey);
          void this.reloadUri(document.uri);
        }, 40);
        this.documentTimers.set(timerKey, timer);
      })
    );
    await this.refreshAll();
  }

  private recreateWatchers(): void {
    for (const watcher of this.watchers) watcher.dispose();
    const watcher = vscode.workspace.createFileSystemWatcher("**/*.walk.{yaml,yml}");
    this.watchers = [watcher];
    watcher.onDidCreate((uri) => {
      if (this.isRelevant(uri)) void this.reloadUri(uri);
    });
    watcher.onDidChange((uri) => {
      if (this.isRelevant(uri)) void this.reloadUri(uri);
    });
    watcher.onDidDelete((uri) => {
      if (this.removeEntry(uri)) this.changeEmitter.fire();
    });
  }

  private isRelevant(uri: vscode.Uri): boolean {
    return isTourUri(uri) && !isInsideIgnoredDirectory(uri) && vscode.workspace.getWorkspaceFolder(uri) !== undefined;
  }

  async refreshAll(): Promise<void> {
    const folders = vscode.workspace.workspaceFolders ?? [];
    const next = new Map<string, CatalogEntry>();
    await Promise.all(folders.map(async (folder) => {
      try {
        const found = await vscode.workspace.findFiles(
          new vscode.RelativePattern(folder, "**/*.walk.{yaml,yml}"),
          DISCOVERY_EXCLUDE,
          500
        );
        const entries = await Promise.all(found.filter((uri) => !isInsideIgnoredDirectory(uri)).map((uri) => this.readEntry(uri)));
        for (const entry of entries) {
          if (entry) next.set(keyOf(entry.uri), entry);
        }
      } catch (error) {
        this.output.appendLine(`[catalog] 无法扫描工作区目录 ${folder.uri.toString()}: ${String(error)}`);
      }
    }));
    this.entries.clear();
    for (const [key, entry] of next) this.entries.set(key, entry);
    this.changeEmitter.fire();
  }

  private baseUriFor(uri: vscode.Uri): vscode.Uri {
    const folder = vscode.workspace.getWorkspaceFolder(uri);
    if (folder) return folder.uri;
    return vscode.Uri.file(path.dirname(uri.fsPath));
  }

  private relativeTourPath(uri: vscode.Uri, baseUri: vscode.Uri): string {
    if (uri.scheme === baseUri.scheme && baseUri.fsPath) {
      const relative = path.relative(baseUri.fsPath, uri.fsPath);
      if (relative) return relative.split(path.sep).join("/");
    }
    return path.basename(uri.path);
  }

  private entryFromSource(uri: vscode.Uri, source: string): CatalogEntry {
    const baseUri = this.baseUriFor(uri);
    const fileName = path.basename(uri.path) || uri.toString();
    const relativeTourPath = this.relativeTourPath(uri, baseUri);
    const result = parseTourYaml(source, fileName);
    if (result.ok) {
      return { kind: "valid", uri, baseUri, fileName, relativeTourPath, source, tour: result.tour };
    }
    return { kind: "invalid", uri, baseUri, fileName, relativeTourPath, source, issues: result.issues };
  }

  private async readEntry(uri: vscode.Uri): Promise<CatalogEntry | undefined> {
    try {
      const bytes = await vscode.workspace.fs.readFile(uri);
      if (bytes.byteLength > MAX_TOUR_BYTES) {
        return {
          kind: "invalid",
          uri,
          baseUri: this.baseUriFor(uri),
          fileName: path.basename(uri.path),
          relativeTourPath: this.relativeTourPath(uri, this.baseUriFor(uri)),
          issues: [{ file: path.basename(uri.path), path: "$", message: `导览文件超过 ${MAX_TOUR_BYTES / 1024 / 1024} MB 限制` }]
        };
      }
      const source = new TextDecoder("utf-8").decode(bytes);
      return this.entryFromSource(uri, source);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.output.appendLine(`[catalog] 无法读取 ${uri.toString()}: ${message}`);
      return undefined;
    }
  }

  private scheduleDocumentParse(document: vscode.TextDocument): void {
    const uri = document.uri;
    if (!this.isRelevant(uri)) return;
    const key = keyOf(uri);
    const existing = this.documentTimers.get(key);
    if (existing) clearTimeout(existing);
    const timer = setTimeout(() => {
      this.documentTimers.delete(key);
      const generation = (this.generations.get(key) ?? 0) + 1;
      this.generations.set(key, generation);
      this.entries.set(key, this.entryFromSource(uri, document.getText()));
      this.changeEmitter.fire();
    }, 160);
    this.documentTimers.set(key, timer);
  }

  async reloadUri(uri: vscode.Uri): Promise<void> {
    if (!isTourUri(uri)) return;
    const key = keyOf(uri);
    const generation = (this.generations.get(key) ?? 0) + 1;
    this.generations.set(key, generation);
    const entry = await this.readEntry(uri);
    if (this.generations.get(key) !== generation) return;
    if (!entry) {
      if (this.removeEntry(uri)) this.changeEmitter.fire();
      return;
    }
    const previous = this.entries.get(key);
    this.entries.set(key, entry);
    if (!previous || this.entrySignature(previous) !== this.entrySignature(entry)) {
      this.changeEmitter.fire();
    }
  }

  private entrySignature(entry: CatalogEntry): string {
    return entry.kind === "valid"
      ? `valid:${entry.source}`
      : `invalid:${entry.source ?? ""}:${entry.issues.map((issue) => issue.message).join("|")}`;
  }

  private removeEntry(uri: vscode.Uri): boolean {
    const key = keyOf(uri);
    const existed = this.entries.delete(key);
    if (existed) this.generations.set(key, (this.generations.get(key) ?? 0) + 1);
    return existed;
  }

  get(uri: vscode.Uri): CatalogEntry | undefined {
    return this.entries.get(keyOf(uri));
  }

  getValid(uri: vscode.Uri): CatalogValidEntry | undefined {
    const entry = this.get(uri);
    return entry?.kind === "valid" ? entry : undefined;
  }

  getEntries(): CatalogEntry[] {
    return [...this.entries.values()].sort((left, right) => {
      const leftTitle = left.kind === "valid" ? left.tour.title : left.fileName;
      const rightTitle = right.kind === "valid" ? right.tour.title : right.fileName;
      return leftTitle.localeCompare(rightTitle, "zh-CN");
    });
  }

  dispose(): void {
    for (const timer of this.documentTimers.values()) clearTimeout(timer);
    this.documentTimers.clear();
    for (const watcher of this.watchers) watcher.dispose();
    for (const disposable of this.disposables) disposable.dispose();
    this.changeEmitter.dispose();
  }
}
