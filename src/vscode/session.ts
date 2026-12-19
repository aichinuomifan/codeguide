import path from "node:path";
import * as vscode from "vscode";
import { parseDocument } from "yaml";
import { parseTourYaml } from "../core/parser";
import type {
  GuideErrorPayload,
  GuidePayload,
  GuideTourPayload,
  Tour,
  WebviewToHostMessage
} from "../shared/types";
import type { CatalogEntry, CatalogInvalidEntry, CatalogValidEntry, TourCatalog } from "./catalog";
import type { DecorationRenderer } from "./decorations";
import { GuidePanel } from "./guidePanel";
import {
  resolveTourLocation,
  toUnresolvedView,
  type LocationResolution,
  type ResolvedLocation,
  type UnresolvedLocation
} from "./locatorAdapter";

interface StoredProgress {
  currentStepId?: string;
  completedStepIds: string[];
  completed: boolean;
  updatedAt: number;
}

interface ActiveSession {
  uri: vscode.Uri;
  entry: CatalogValidEntry;
  tour: Tour;
  stepIndex: number;
  completedStepIds: Set<string>;
  completed: boolean;
  resolutions: LocationResolution[];
  invalid?: CatalogInvalidEntry;
  revision: number;
}

export interface TourProgressSnapshot {
  active: boolean;
  completed: boolean;
  currentIndex?: number;
}

const LAST_TOUR_KEY = "codeguide.lastTourUri";
const PROGRESS_PREFIX = "codeguide.progress.";

function cloneForView(tour: Tour): Tour {
  // The payload is plain JSON data. Structured cloning here also guarantees the webview can
  // never receive extension-host objects or functions.
  return JSON.parse(JSON.stringify(tour)) as Tour;
}

export class SessionController implements vscode.Disposable {
  private active: ActiveSession | undefined;
  private readonly guidePanel: GuidePanel;
  private readonly statusItem: vscode.StatusBarItem;
  private readonly stateEmitter = new vscode.EventEmitter<void>();
  private readonly disposables: vscode.Disposable[] = [];
  private sourceEditTimer: ReturnType<typeof setTimeout> | undefined;
  private syncChain: Promise<void> = Promise.resolve();
  private lastCodeEditor: vscode.TextEditor | undefined;
  private codeColumn: vscode.ViewColumn | undefined;
  private disposed = false;

  readonly onDidChange = this.stateEmitter.event;

  constructor(
    private readonly context: vscode.ExtensionContext,
    private readonly catalog: TourCatalog,
    private readonly decorations: DecorationRenderer,
    private readonly output: vscode.OutputChannel
  ) {
    this.guidePanel = new GuidePanel(context.extensionUri, {
      onMessage: (message) => void this.handleWebviewMessage(message),
      onDisposed: () => void this.stop("silent")
    });
    this.statusItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 100);
    this.statusItem.name = "CodeGuide";
    this.disposables.push(
      this.statusItem,
      this.stateEmitter,
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        if (editor && editor.viewColumn !== this.guidePanel.viewColumn) this.lastCodeEditor = editor;
      }),
      vscode.window.onDidChangeVisibleTextEditors(() => this.reapplyDecorations()),
      vscode.workspace.onDidChangeTextDocument((event) => this.onSourceDocumentChanged(event))
    );
    this.lastCodeEditor = vscode.window.activeTextEditor;
    this.updateStatusBar();
  }

  private progressKey(uri: vscode.Uri): string {
    return `${PROGRESS_PREFIX}${uri.toString()}`;
  }

  private readStoredProgress(uri: vscode.Uri): StoredProgress | undefined {
    return this.context.workspaceState.get<StoredProgress>(this.progressKey(uri));
  }

  private persistProgress(session: ActiveSession): void {
    const progress: StoredProgress = {
      currentStepId: session.tour.steps[session.stepIndex]?.id,
      completedStepIds: [...session.completedStepIds],
      completed: session.completed,
      updatedAt: Date.now()
    };
    void this.context.workspaceState.update(this.progressKey(session.uri), progress);
  }

  getTourProgress(uri: vscode.Uri, tour: Tour): TourProgressSnapshot {
    if (this.active?.uri.toString() === uri.toString()) {
      return {
        active: true,
        completed: this.active.completed,
        currentIndex: this.active.stepIndex
      };
    }
    const stored = this.readStoredProgress(uri);
    if (!stored) return { active: false, completed: false };
    const allCompleted = tour.steps.length > 0 && tour.steps.every((step) => stored.completedStepIds.includes(step.id));
    const currentIndex = stored.currentStepId ? tour.steps.findIndex((step) => step.id === stored.currentStepId) : -1;
    return {
      active: false,
      completed: stored.completed && allCompleted,
      ...(currentIndex >= 0 ? { currentIndex } : {})
    };
  }

  async startTour(uri: vscode.Uri): Promise<void> {
    const entry = this.catalog.get(uri);
    if (!entry) {
      void vscode.window.showWarningMessage(`CodeGuide：找不到导览文件 ${uri.toString()}。`);
      return;
    }
    if (entry.kind === "invalid") {
      const first = entry.issues[0];
      const detail = first ? `${first.path}：${first.message}` : "未知格式错误";
      void vscode.window.showWarningMessage(`CodeGuide：${entry.fileName} 无法播放。${detail}`, "打开导览文件").then((choice) => {
        if (choice === "打开导览文件") void vscode.window.showTextDocument(entry.uri, { preview: false });
      });
      return;
    }

    if (this.active) await this.stop("silent");
    const stored = this.readStoredProgress(uri);
    const validStepIds = new Set(entry.tour.steps.map((step) => step.id));
    const completedStepIds = new Set((stored?.completedStepIds ?? []).filter((id) => validStepIds.has(id)));
    let stepIndex = stored?.currentStepId ? entry.tour.steps.findIndex((step) => step.id === stored.currentStepId) : -1;
    if (stepIndex < 0) stepIndex = 0;
    const completed = Boolean(stored?.completed)
      && entry.tour.steps.every((step) => completedStepIds.has(step.id));

    this.active = {
      uri,
      entry,
      tour: entry.tour,
      stepIndex,
      completedStepIds,
      completed,
      resolutions: [],
      revision: 0
    };
    await this.context.workspaceState.update(LAST_TOUR_KEY, uri.toString());
    this.persistProgress(this.active);
    this.output.appendLine(`[session] start ${entry.relativeTourPath} · ${entry.tour.title} · step ${stepIndex + 1}/${entry.tour.steps.length}`);
    await this.resolveCurrent({ revealPrimary: true, focusGuide: true });
  }

  async continueLast(): Promise<void> {
    const last = this.context.workspaceState.get<string>(LAST_TOUR_KEY);
    if (!last) {
      void vscode.window.showInformationMessage("CodeGuide：还没有上次播放的导览。请从 Activity Bar 或“打开导览”开始。");
      return;
    }
    const uri = vscode.Uri.parse(last);
    const entry = this.catalog.get(uri);
    if (!entry) {
      void vscode.window.showInformationMessage("CodeGuide：上次的导览文件已不存在。");
      return;
    }
    if (entry.kind === "invalid") {
      void vscode.window.showWarningMessage(`CodeGuide：上次的导览文件当前格式有误，无法继续。${entry.issues[0]?.message ?? ""}`);
      return;
    }
    await this.startTour(uri);
  }

  private async handleWebviewMessage(message: WebviewToHostMessage): Promise<void> {
    switch (message.type) {
      case "next":
        await this.next();
        break;
      case "previous":
        await this.previous();
        break;
      case "goTo":
        await this.goTo(message.index);
        break;
      case "reanchor":
        await this.reanchorFromSelection(message.locationId);
        break;
      case "ready":
        break;
    }
  }

  async next(): Promise<void> {
    const session = this.active;
    if (!session || session.invalid) return;
    const total = session.tour.steps.length;
    const currentStep = session.tour.steps[session.stepIndex];
    if (!currentStep) return;
    session.completedStepIds.add(currentStep.id);
    if (session.stepIndex < total - 1) {
      session.completed = false;
      session.stepIndex++;
      this.persistProgress(session);
      await this.resolveCurrent({ revealPrimary: true });
      return;
    }
    session.completed = true;
    // Reaching the end completes the whole tour even when some steps were revisited via
    // the outline or footer dots instead of being visited in strict linear order.
    session.completedStepIds = new Set(session.tour.steps.map((step) => step.id));
    this.persistProgress(session);
    await this.renderGuide();
    this.markDecorate();
    this.emitChange();
    void vscode.window.showInformationMessage(`CodeGuide：已完成《${session.tour.title}》。你已经读完了全部 ${total} 步。`);
  }

  async previous(): Promise<void> {
    const session = this.active;
    if (!session || session.invalid || session.stepIndex <= 0) return;
    session.completed = false;
    session.stepIndex--;
    this.persistProgress(session);
    await this.resolveCurrent({ revealPrimary: true });
  }

  async goTo(index: number): Promise<void> {
    const session = this.active;
    if (!session || session.invalid) return;
    if (!Number.isInteger(index) || index < 0 || index >= session.tour.steps.length) return;
    session.completed = false;
    session.stepIndex = index;
    this.persistProgress(session);
    await this.resolveCurrent({ revealPrimary: true });
  }

  async relocateCurrent(): Promise<void> {
    const session = this.active;
    if (!session || session.invalid) {
      void vscode.window.showWarningMessage("CodeGuide：当前没有正在播放的有效导览。");
      return;
    }
    const resolutions = await this.resolveCurrent({ revealPrimary: true });
    const unresolved = resolutions.filter((item) => item.status === "unresolved").length;
    if (unresolved > 0) {
      void vscode.window.showWarningMessage(`CodeGuide：仍有 ${unresolved} 个位置需要重新定位，请查看讲解面板中的提示。`);
    } else {
      void vscode.window.showInformationMessage("CodeGuide：已重新定位当前步骤。");
    }
  }

  private markDecorate(): void {
    const session = this.active;
    if (!session || session.invalid) {
      this.decorations.clear();
      return;
    }
    this.decorations.apply(session.resolutions, session.stepIndex + 1, session.tour.steps.length);
  }

  private reapplyDecorations(): void {
    if (!this.disposed) this.markDecorate();
  }

  private chooseCodeColumn(): vscode.ViewColumn {
    const guideColumn = this.guidePanel.viewColumn;
    const groups = vscode.window.tabGroups.all;
    const stored = this.codeColumn;
    if (stored !== undefined && stored !== guideColumn && groups.some((group) => group.viewColumn === stored)) return stored;
    const active = vscode.window.activeTextEditor?.viewColumn;
    if (active !== undefined && active !== guideColumn) return active;
    const candidate = groups.find((group) => group.viewColumn !== guideColumn);
    if (candidate) return candidate.viewColumn;
    return guideColumn === vscode.ViewColumn.One ? vscode.ViewColumn.Two : vscode.ViewColumn.One;
  }

  private async presentResolvedStep(session: ActiveSession, revealPrimary: boolean, focusGuide: boolean): Promise<void> {
    if (this.active !== session || session.invalid) return;
    const resolved = session.resolutions.filter((item): item is ResolvedLocation => item.status === "resolved");
    const primary = resolved.find((item) => item.location.role === "primary") ?? resolved[0];
    const codeColumn = this.codeColumn ?? this.chooseCodeColumn();
    this.codeColumn = codeColumn;
    if (revealPrimary && primary) {
      try {
        const editor = await vscode.window.showTextDocument(primary.uri, {
          viewColumn: codeColumn,
          preserveFocus: true,
          preview: false
        });
        if (this.active !== session) return;
        this.lastCodeEditor = editor;
        editor.revealRange(primary.range, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
      } catch (error) {
        this.output.appendLine(`[session] 无法显示目标文件 ${primary.uri.toString()}: ${String(error)}`);
      }
    }

    if (!this.guidePanel.isOpen) {
      // Use an explicit column rather than ViewColumn.Beside: after a window restore the
      // focused group can be an empty group three columns away from the code.
      const guideColumn = codeColumn >= vscode.ViewColumn.One && codeColumn < vscode.ViewColumn.Nine
        ? (codeColumn + 1) as vscode.ViewColumn
        : vscode.ViewColumn.Beside;
      this.guidePanel.ensureBeside(guideColumn, session.entry.baseUri);
    }
    this.markDecorate();
    await this.renderGuide();
    if (focusGuide) this.guidePanel.reveal(false);
    this.emitChange();
  }

  private async resolveCurrent(options: { revealPrimary: boolean; focusGuide?: boolean }): Promise<LocationResolution[]> {
    const session = this.active;
    if (!session || session.invalid) return [];
    if (this.sourceEditTimer) {
      clearTimeout(this.sourceEditTimer);
      this.sourceEditTimer = undefined;
    }
    const revision = ++session.revision;
    this.decorations.clear();
    const step = session.tour.steps[session.stepIndex];
    if (!step) return [];
    let resolutions: LocationResolution[];
    try {
      resolutions = await Promise.all(step.locations.map((location) => resolveTourLocation(session.entry, location)));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.output.appendLine(`[session] 定位步骤 ${step.id} 时出现异常: ${message}`);
      resolutions = step.locations.map((location) => ({
        status: "unresolved",
        location,
        code: "text-not-found",
        reason: `定位时发生异常：${message}`,
        originalText: location.text
      } satisfies UnresolvedLocation));
    }
    if (this.active !== session || session.revision !== revision) return resolutions;
    session.resolutions = resolutions;
    await this.presentResolvedStep(session, options.revealPrimary, Boolean(options.focusGuide));
    return resolutions;
  }

  private targetDocumentKeys(): Set<string> {
    const keys = new Set<string>();
    const session = this.active;
    if (!session) return keys;
    for (const resolution of session.resolutions) {
      if (resolution.uri) keys.add(resolution.uri.toString());
    }
    return keys;
  }

  private onSourceDocumentChanged(event: vscode.TextDocumentChangeEvent): void {
    const session = this.active;
    if (!session || session.invalid || event.contentChanges.length === 0) return;
    if (session.uri.toString() === event.document.uri.toString()) return;
    if (!this.targetDocumentKeys().has(event.document.uri.toString())) return;
    if (this.sourceEditTimer) clearTimeout(this.sourceEditTimer);
    this.sourceEditTimer = setTimeout(() => {
      this.sourceEditTimer = undefined;
      void this.resolveCurrent({ revealPrimary: false });
    }, 140);
  }

  private payloadForSession(session: ActiveSession): GuidePayload {
    const unresolved = session.resolutions
      .filter((item): item is UnresolvedLocation => item.status === "unresolved")
      .map(toUnresolvedView);
    const payload: GuideTourPayload = {
      kind: "tour",
      tour: cloneForView(session.tour),
      stepIndex: session.stepIndex,
      completedStepIds: [...session.completedStepIds],
      completed: session.completed,
      unresolved,
      images: {}
    };
    return payload;
  }

  private async renderGuide(): Promise<void> {
    const session = this.active;
    if (!session) return;
    if (session.invalid) {
      const payload: GuideErrorPayload = {
        kind: "error",
        title: session.tour.title,
        fileName: session.invalid.fileName,
        issues: session.invalid.issues
      };
      this.guidePanel.render(payload, session.tour.title);
      return;
    }
    const payload = this.payloadForSession(session);
    if (payload.kind === "tour") payload.images = await this.guidePanel.buildImageResources(session.tour, session.entry.baseUri);
    this.guidePanel.render(payload, session.tour.title);
  }

  private emitChange(): void {
    if (this.disposed) return;
    this.updateStatusBar();
    this.stateEmitter.fire();
  }

  private updateStatusBar(): void {
    const session = this.active;
    if (!session) {
      this.statusItem.hide();
      return;
    }
    if (session.invalid) {
      this.statusItem.text = "$(warning) CodeGuide · 导览格式有误";
      this.statusItem.tooltip = `${session.invalid.fileName} 存在格式问题，修正后会继续当前步骤。`;
      this.statusItem.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
      this.statusItem.show();
      return;
    }
    const unresolvedCount = session.resolutions.filter((item) => item.status === "unresolved").length;
    if (unresolvedCount > 0) {
      this.statusItem.text = "$(warning) CodeGuide · 需要重新定位";
      this.statusItem.tooltip = `${unresolvedCount} 个代码位置需要重新定位。运行“CodeGuide: 用当前选区重新定位”。`;
      this.statusItem.backgroundColor = new vscode.ThemeColor("statusBarItem.warningBackground");
    } else if (session.completed) {
      this.statusItem.text = "$(check) CodeGuide · 导览已完成";
      this.statusItem.tooltip = `《${session.tour.title}》全部 ${session.tour.steps.length} 步已完成。`;
      this.statusItem.backgroundColor = undefined;
    } else {
      this.statusItem.text = `$(book) CodeGuide · ${session.stepIndex + 1}/${session.tour.steps.length}`;
      this.statusItem.tooltip = `${session.tour.title} · 第 ${session.stepIndex + 1} 步：${session.tour.steps[session.stepIndex]?.title ?? ""}`;
      this.statusItem.backgroundColor = undefined;
    }
    this.statusItem.show();
  }

  syncWithCatalog(): Promise<void> {
    const run = this.syncChain.then(() => this.doSyncWithCatalog());
    this.syncChain = run.catch((error: unknown) => {
      this.output.appendLine(`[session] 同步导览文件失败: ${String(error)}`);
    });
    return run;
  }

  private async doSyncWithCatalog(): Promise<void> {
    const session = this.active;
    if (!session || this.disposed) return;
    const entry: CatalogEntry | undefined = this.catalog.get(session.uri);
    if (!entry) {
      const title = session.tour.title;
      await this.stop("deleted");
      void vscode.window.showWarningMessage(`CodeGuide：导览《${title}》已从工作区删除，当前会话已安全结束。`);
      return;
    }
    if (entry.kind === "invalid") {
      session.invalid = entry;
      session.revision++;
      this.decorations.clear();
      await this.renderGuide();
      this.emitChange();
      return;
    }

    const previousStepId = session.tour.steps[session.stepIndex]?.id;
    const nextTour = entry.tour;
    const ids = new Set(nextTour.steps.map((step) => step.id));
    session.entry = entry;
    session.tour = nextTour;
    session.invalid = undefined;
    session.completedStepIds = new Set([...session.completedStepIds].filter((id) => ids.has(id)));
    let nextIndex = previousStepId ? nextTour.steps.findIndex((step) => step.id === previousStepId) : -1;
    if (nextIndex < 0) nextIndex = Math.min(session.stepIndex, nextTour.steps.length - 1);
    session.stepIndex = Math.max(0, nextIndex);
    if (session.completed && !nextTour.steps.every((step) => session.completedStepIds.has(step.id))) session.completed = false;
    this.persistProgress(session);
    this.output.appendLine(`[session] reload ${entry.relativeTourPath} · ${nextTour.steps.length} steps`);
    await this.resolveCurrent({ revealPrimary: true });
  }

  private pickReanchorEditor(target: UnresolvedLocation): vscode.TextEditor | undefined {
    const guideColumn = this.guidePanel.viewColumn;
    const candidates = vscode.window.visibleTextEditors.filter((editor) => editor.viewColumn !== guideColumn);
    if (target.uri) {
      const sameFile = candidates.find((editor) => editor.document.uri.toString() === target.uri?.toString());
      if (sameFile) return sameFile;
    }
    const active = vscode.window.activeTextEditor;
    if (active && active.viewColumn !== guideColumn) return active;
    if (this.lastCodeEditor && this.lastCodeEditor.viewColumn !== guideColumn) return this.lastCodeEditor;
    return candidates.find((editor) => !editor.selection.isEmpty) ?? candidates[0];
  }

  async reanchorFromSelection(locationId?: string): Promise<void> {
    const session = this.active;
    if (!session || session.invalid) {
      void vscode.window.showWarningMessage("CodeGuide：当前没有可重新定位的有效导览。");
      return;
    }
    const unresolved = session.resolutions.filter((item): item is UnresolvedLocation => item.status === "unresolved");
    const target = locationId ? unresolved.find((item) => item.location.id === locationId) : unresolved[0];
    if (!target) {
      void vscode.window.showInformationMessage("CodeGuide：当前步骤的所有位置都已正确定位，不需要重新锚定。");
      return;
    }
    const editor = this.pickReanchorEditor(target);
    if (!editor) {
      void vscode.window.showWarningMessage("CodeGuide：请先打开包含目标代码的源码编辑器，再选择一段有辨识度的代码。");
      return;
    }
    const selectedText = editor.document.getText(editor.selection);
    if (editor.selection.isEmpty || selectedText.trim().length === 0) {
      void vscode.window.showWarningMessage("CodeGuide：请先在源码编辑器中选择一段非空代码，再执行“用当前选区重新定位”。");
      return;
    }
    const documentUri = editor.document.uri;
    const relativePath = path.relative(session.entry.baseUri.fsPath, documentUri.fsPath).split(path.sep).join("/");
    const outside = relativePath === "" || relativePath === ".." || relativePath.startsWith("../") || path.isAbsolute(relativePath) || documentUri.scheme !== session.entry.baseUri.scheme;
    if (outside) {
      void vscode.window.showWarningMessage("CodeGuide：当前选区不在该导览所属的工作区目录内，无法写回相对路径。");
      return;
    }

    let yamlDocument;
    try {
      yamlDocument = parseDocument(session.entry.source, { prettyErrors: true, strict: true, uniqueKeys: true, keepSourceTokens: true });
    } catch (error) {
      void vscode.window.showWarningMessage(`CodeGuide：无法解析当前 YAML，未修改文件。${String(error)}`);
      return;
    }
    if (yamlDocument.errors.length > 0) {
      void vscode.window.showWarningMessage("CodeGuide：当前 YAML 存在语法错误，未修改文件。");
      return;
    }
    const locationIndex = session.tour.steps[session.stepIndex]?.locations.findIndex((location) => location.id === target.location.id) ?? -1;
    if (locationIndex < 0) return;
    const atPath = ["steps", session.stepIndex, "locations", locationIndex, "at"] as const;
    yamlDocument.setIn([...atPath, "file"], relativePath);
    yamlDocument.setIn([...atPath, "text"], selectedText);
    const sameFile = target.location.file === relativePath;
    if (!sameFile) yamlDocument.deleteIn([...atPath, "symbol"]);
    let updated = yamlDocument.toString({ lineWidth: 0 });
    let parsed = parseTourYaml(updated, session.entry.fileName);
    if (!parsed.ok) {
      void vscode.window.showWarningMessage(`CodeGuide：生成的导览格式无效，未修改文件。${parsed.issues[0]?.message ?? ""}`);
      return;
    }
    let updatedLocation = parsed.tour.steps[session.stepIndex]?.locations[locationIndex];
    if (!updatedLocation) return;
    let probe = await resolveTourLocation({ ...session.entry, source: updated, tour: parsed.tour }, updatedLocation);
    if (probe.status === "unresolved" && updatedLocation.symbol) {
      // If the old symbol still exists but no longer contains the new selection, a unique
      // file-wide selection is still a safe anchor. Drop the stale symbol in that case.
      const withoutSymbol = { ...updatedLocation };
      delete withoutSymbol.symbol;
      const fallbackProbe = await resolveTourLocation({ ...session.entry, source: updated, tour: parsed.tour }, withoutSymbol);
      if (fallbackProbe.status === "resolved") {
        yamlDocument.deleteIn([...atPath, "symbol"]);
        updated = yamlDocument.toString({ lineWidth: 0 });
        const reparsed = parseTourYaml(updated, session.entry.fileName);
        if (reparsed.ok) {
          parsed = reparsed;
          updatedLocation = parsed.tour.steps[session.stepIndex]?.locations[locationIndex] ?? updatedLocation;
          probe = fallbackProbe;
        }
      }
    }
    if (probe.status === "unresolved") {
      void vscode.window.showWarningMessage(`CodeGuide：所选代码仍无法唯一定位，未修改导览。${probe.reason}`);
      return;
    }

    const tourDocument = await vscode.workspace.openTextDocument(session.uri);
    const edit = new vscode.WorkspaceEdit();
    edit.replace(session.uri, new vscode.Range(0, 0, tourDocument.lineCount, 0), updated);
    const applied = await vscode.workspace.applyEdit(edit);
    if (!applied) {
      void vscode.window.showWarningMessage("CodeGuide：VS Code 未能更新导览文件。");
      return;
    }
    const saved = await tourDocument.save();
    if (!saved) {
      void vscode.window.showWarningMessage("CodeGuide：导览文件未能保存，请检查文件权限或只读状态。");
      return;
    }
    await this.catalog.reloadUri(session.uri);
    await this.syncWithCatalog();
    const after = this.active?.resolutions.find((item) => item.location.id === target.location.id);
    if (after?.status === "resolved") {
      void vscode.window.showInformationMessage(`CodeGuide：已更新位置 "${target.location.id}" 的锚点并继续当前步骤。`);
    }
  }

  async stop(reason: "command" | "silent" | "deleted" | "deactivate" = "command"): Promise<void> {
    const session = this.active;
    if (this.sourceEditTimer) {
      clearTimeout(this.sourceEditTimer);
      this.sourceEditTimer = undefined;
    }
    this.active = undefined;
    if (session) session.revision++;
    this.decorations.clear();
    if (this.guidePanel.isOpen) this.guidePanel.dispose();
    this.updateStatusBar();
    if (!this.disposed) this.stateEmitter.fire();
    if (session && reason === "command") {
      void vscode.window.showInformationMessage(`CodeGuide：已停止《${session.tour.title}》。进度已保存，可随时继续。`);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.sourceEditTimer) clearTimeout(this.sourceEditTimer);
    this.active = undefined;
    this.decorations.clear();
    this.guidePanel.dispose();
    this.statusItem.hide();
    for (const disposable of this.disposables) disposable.dispose();
  }
}
