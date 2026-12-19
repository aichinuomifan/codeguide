import * as vscode from "vscode";
import type { CatalogEntry } from "./catalog";
import type { TourCatalog } from "./catalog";
import type { SessionController } from "./session";

export class ToursTreeProvider implements vscode.TreeDataProvider<CatalogEntry> {
  private readonly emitter = new vscode.EventEmitter<CatalogEntry | undefined | void>();
  readonly onDidChangeTreeData = this.emitter.event;

  constructor(
    private readonly catalog: TourCatalog,
    private readonly session: SessionController
  ) {}

  refresh(): void {
    this.emitter.fire();
  }

  getChildren(element?: CatalogEntry): CatalogEntry[] {
    if (element) return [];
    return this.catalog.getEntries();
  }

  getTreeItem(entry: CatalogEntry): vscode.TreeItem {
    if (entry.kind === "invalid") {
      const item = new vscode.TreeItem(entry.fileName, vscode.TreeItemCollapsibleState.None);
      item.description = `格式有误 · ${entry.issues.length} 个问题`;
      item.tooltip = new vscode.MarkdownString(`**${entry.relativeTourPath}**\n\n${entry.issues.map((issue) => `- \`${issue.path}\`：${issue.message}`).join("\n")}`);
      item.iconPath = new vscode.ThemeIcon("warning", new vscode.ThemeColor("problemsWarningIcon.foreground"));
      item.contextValue = "codeguide.tour.invalid";
      item.command = { command: "vscode.open", title: "打开导览文件", arguments: [entry.uri] };
      return item;
    }

    const progress = this.session.getTourProgress(entry.uri, entry.tour);
    const item = new vscode.TreeItem(entry.tour.title, vscode.TreeItemCollapsibleState.None);
    const stepsText = `${entry.tour.steps.length} 步`;
    const durationText = entry.tour.estimatedMinutes ? `约 ${entry.tour.estimatedMinutes} 分钟` : undefined;
    let stateText: string;
    if (progress.active) {
      stateText = progress.completed ? "✓ 已完成" : `● 进行中 ${String((progress.currentIndex ?? 0) + 1).padStart(2, "0")}/${String(entry.tour.steps.length).padStart(2, "0")}`;
    } else if (progress.completed) {
      stateText = "✓ 已完成";
    } else if (progress.currentIndex !== undefined) {
      stateText = `上次读到 ${progress.currentIndex + 1}/${entry.tour.steps.length}`;
    } else {
      stateText = "未开始";
    }
    item.description = [stateText, stepsText, durationText].filter(Boolean).join(" · ");
    item.iconPath = new vscode.ThemeIcon(progress.active ? "play-circle" : progress.completed ? "pass-filled" : "book");
    item.contextValue = progress.active ? "codeguide.tour.active" : "codeguide.tour.valid";
    const tooltip = new vscode.MarkdownString();
    tooltip.appendMarkdown(`**${entry.tour.title}**\n\n`);
    if (entry.tour.subtitle) tooltip.appendMarkdown(`${entry.tour.subtitle}\n\n`);
    tooltip.appendMarkdown(`- 文件：\`${entry.relativeTourPath}\`\n- 步骤：${entry.tour.steps.length}\n- 预计：${entry.tour.estimatedMinutes ? `${entry.tour.estimatedMinutes} 分钟` : "未填写"}\n- 状态：${stateText}\n\n点击开始或继续导览。`);
    item.tooltip = tooltip;
    item.command = { command: "codeguide.openTour", title: "开始或继续导览", arguments: [entry.uri] };
    return item;
  }

  dispose(): void {
    this.emitter.dispose();
  }
}
