import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as vscode from "vscode";
import type { GuidePayload, HostToWebviewMessage, WebviewToHostMessage } from "../shared/types";
import type { Tour } from "../shared/types";
import { createImageResourceMap } from "./imageResources";

export interface GuidePanelHandlers {
  onMessage(message: WebviewToHostMessage): void;
  onDisposed(): void;
}

export class GuidePanel implements vscode.Disposable {
  private panel: vscode.WebviewPanel | undefined;
  private webviewReady = false;
  private pendingPayload: GuidePayload | undefined;
  private disposing = false;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly handlers: GuidePanelHandlers
  ) {}

  get isOpen(): boolean {
    return this.panel !== undefined;
  }

  get viewColumn(): vscode.ViewColumn | undefined {
    return this.panel?.viewColumn;
  }

  ensureBeside(viewColumn: vscode.ViewColumn = vscode.ViewColumn.Beside, workspaceRoot?: vscode.Uri): vscode.WebviewPanel {
    if (this.panel) return this.panel;
    const roots = [vscode.Uri.joinPath(this.extensionUri, "dist")];
    if (workspaceRoot) roots.push(workspaceRoot);
    const panel = vscode.window.createWebviewPanel(
      "codeguide.guide",
      "CodeGuide",
      { viewColumn, preserveFocus: true },
      {
        enableScripts: true,
        enableForms: false,
        retainContextWhenHidden: false,
        localResourceRoots: roots
      }
    );
    this.panel = panel;
    this.webviewReady = false;
    panel.webview.html = this.renderHtml(panel.webview);
    panel.webview.onDidReceiveMessage((raw: unknown) => {
      const message = this.parseMessage(raw);
      if (!message) return;
      if (message.type === "ready") {
        this.webviewReady = true;
        if (this.pendingPayload) this.sendPayload(this.pendingPayload);
        return;
      }
      this.handlers.onMessage(message);
    });
    panel.onDidDispose(() => {
      const expected = this.disposing;
      this.panel = undefined;
      this.webviewReady = false;
      this.pendingPayload = undefined;
      this.disposing = false;
      if (!expected) this.handlers.onDisposed();
    });
    return panel;
  }

  async buildImageResources(tour: Tour, workspaceRoot: vscode.Uri): Promise<Record<string, string>> {
    if (!this.panel) return {};
    return createImageResourceMap(tour, workspaceRoot, this.panel.webview);
  }

  render(payload: GuidePayload, title?: string): void {
    this.pendingPayload = payload;
    if (!this.panel) return;
    if (title) this.panel.title = `CodeGuide · ${title}`;
    if (this.webviewReady) this.sendPayload(payload);
  }

  reveal(preserveFocus = true): void {
    if (this.panel) this.panel.reveal(this.panel.viewColumn, preserveFocus);
  }

  private sendPayload(payload: GuidePayload): void {
    if (!this.panel) return;
    const message: HostToWebviewMessage = { type: "render", payload };
    void this.panel.webview.postMessage(message);
  }

  private parseMessage(raw: unknown): WebviewToHostMessage | undefined {
    if (typeof raw !== "object" || raw === null) return undefined;
    const type = (raw as { type?: unknown }).type;
    if (type === "ready" || type === "next" || type === "previous") return { type };
    if (type === "goTo") {
      const index = (raw as { index?: unknown }).index;
      return typeof index === "number" && Number.isInteger(index) ? { type, index } : undefined;
    }
    if (type === "reanchor") {
      const locationId = (raw as { locationId?: unknown }).locationId;
      return typeof locationId === "string" ? { type, locationId } : undefined;
    }
    return undefined;
  }

  private renderHtml(webview: vscode.Webview): string {
    const nonce = randomBytes(18).toString("base64");
    const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.extensionUri, "dist", "webview.js"));
    let css = "";
    try {
      css = readFileSync(path.join(this.extensionUri.fsPath, "dist", "webview.css"), "utf8");
    } catch {
      // A missing stylesheet must not prevent the functional panel from loading.
    }
    const safeCss = css.replace(/<\/style/gi, "<\\/style");
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource}`,
      "font-src 'none'",
      "connect-src 'none'",
      "media-src 'none'",
      "object-src 'none'",
      "frame-src 'none'",
      `style-src 'nonce-${nonce}'`,
      `script-src 'nonce-${nonce}'`
    ].join("; ");
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="${csp}">
  <style nonce="${nonce}">${safeCss}</style>
  <title>CodeGuide</title>
</head>
<body>
  <div id="root"></div>
  <script nonce="${nonce}" src="${scriptUri.toString()}"></script>
</body>
</html>`;
  }

  dispose(): void {
    if (!this.panel) return;
    this.disposing = true;
    this.panel.dispose();
  }
}
