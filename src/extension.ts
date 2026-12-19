import * as vscode from "vscode";
import { TourCatalog, type CatalogEntry } from "./vscode/catalog";
import { DecorationRenderer } from "./vscode/decorations";
import { SessionController } from "./vscode/session";
import { ToursTreeProvider } from "./vscode/toursView";
import { WalkthroughYamlSupport } from "./vscode/yamlSupport";

interface TourQuickPickItem extends vscode.QuickPickItem {
  entry: CatalogEntry;
}

function isUri(value: unknown): value is vscode.Uri {
  return typeof value === "object" && value !== null && "scheme" in value && "path" in value;
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  const output = vscode.window.createOutputChannel("CodeGuide");
  const catalog = new TourCatalog(output);
  const decorations = new DecorationRenderer(context.extensionUri);
  const yamlSupport = new WalkthroughYamlSupport();
  const session = new SessionController(context, catalog, decorations, output);
  const treeProvider = new ToursTreeProvider(catalog, session);
  const treeView = vscode.window.createTreeView("codeguide.tours", {
    treeDataProvider: treeProvider,
    showCollapseAll: false
  });

  const refreshView = (): void => {
    treeProvider.refresh();
    void vscode.commands.executeCommand("setContext", "codeguide.hasTours", catalog.getEntries().length > 0);
  };

  const catalogSubscription = catalog.onDidChange(() => {
    refreshView();
    void session.syncWithCatalog();
  });
  const sessionSubscription = session.onDidChange(() => treeProvider.refresh());

  async function openTour(uriOrEntry?: unknown): Promise<void> {
    let uri: vscode.Uri | undefined = isUri(uriOrEntry) ? uriOrEntry : undefined;
    if (!uri) {
      const entries = catalog.getEntries();
      if (entries.length === 0) {
        void vscode.window.showInformationMessage("CodeGuide：工作区中还没有 *.walk.yaml 或 *.walk.yml 导览文件。");
        return;
      }
      if (entries.length === 1) {
        const only = entries[0];
        if (only) uri = only.uri;
      } else {
        const items: TourQuickPickItem[] = entries.map((entry) => {
          if (entry.kind === "invalid") {
            return {
              entry,
              label: `$(warning) ${entry.fileName}`,
              description: `格式有误 · ${entry.issues.length} 个问题`,
              detail: entry.issues[0] ? `${entry.issues[0].path}：${entry.issues[0].message}` : entry.relativeTourPath
            };
          }
          const progress = session.getTourProgress(entry.uri, entry.tour);
          const state = progress.active ? "进行中" : progress.completed ? "已完成" : progress.currentIndex !== undefined ? `上次读到第 ${progress.currentIndex + 1} 步` : "未开始";
          return {
            entry,
            label: entry.tour.title,
            description: `${state} · ${entry.tour.steps.length} 步${entry.tour.estimatedMinutes ? ` · 约 ${entry.tour.estimatedMinutes} 分钟` : ""}`,
            detail: entry.relativeTourPath
          };
        });
        const picked = await vscode.window.showQuickPick(items, {
          title: "CodeGuide · 打开导览",
          placeHolder: "选择一份导览开始或继续阅读"
        });
        if (!picked) return;
        uri = picked.entry.uri;
      }
    }
    if (uri) await session.startTour(uri);
  }

  context.subscriptions.push(
    output,
    treeView,
    treeProvider,
    yamlSupport,
    decorations,
    session,
    catalog,
    catalogSubscription,
    sessionSubscription,
    vscode.commands.registerCommand("codeguide.openTour", (uriOrEntry?: unknown) => openTour(uriOrEntry)),
    vscode.commands.registerCommand("codeguide.continueLast", () => session.continueLast()),
    vscode.commands.registerCommand("codeguide.next", () => session.next()),
    vscode.commands.registerCommand("codeguide.previous", () => session.previous()),
    vscode.commands.registerCommand("codeguide.relocate", () => session.relocateCurrent()),
    vscode.commands.registerCommand("codeguide.reanchorSelection", (locationId?: unknown) => session.reanchorFromSelection(typeof locationId === "string" ? locationId : undefined)),
    vscode.commands.registerCommand("codeguide.stop", () => session.stop("command"))
  );

  await catalog.initialize();
  refreshView();
  output.appendLine("[extension] CodeGuide activated");
}

export function deactivate(): void {
  // Resource cleanup is registered through ExtensionContext.subscriptions.
}
