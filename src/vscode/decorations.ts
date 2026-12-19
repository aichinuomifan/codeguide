import path from "node:path";
import * as vscode from "vscode";
import type { LocationRole } from "../shared/types";
import type { LocationResolution, ResolvedLocation } from "./locatorAdapter";

const ROLE_LABELS: Record<LocationRole, string> = {
  primary: "当前重点",
  secondary: "关联位置",
  warning: "容易忽略"
};

const ROLE_ORDER: LocationRole[] = ["primary", "secondary", "warning"];

function hoverFor(location: ResolvedLocation["location"], role: LocationRole, stepNumber: number, totalSteps: number): vscode.MarkdownString {
  const markdown = new vscode.MarkdownString(undefined, true);
  markdown.supportHtml = false;
  markdown.appendMarkdown(`**✦ CodeGuide · 步骤 ${String(stepNumber).padStart(2, "0")} / ${String(totalSteps).padStart(2, "0")} · ${ROLE_LABELS[role]}**\n\n`);
  markdown.appendMarkdown(`**${location.label.replace(/[\\`*_{}[\]()#+\-.!]/g, "\\$&")}**\n\n`);
  if (location.note) markdown.appendMarkdown(`${location.note.trim()}\n\n`);
  markdown.appendMarkdown("---\n\n$(book) 完整讲解显示在右侧 CodeGuide 面板");
  return markdown;
}

export class DecorationRenderer implements vscode.Disposable {
  private readonly types: Record<LocationRole, vscode.TextEditorDecorationType>;
  private readonly gutterTypes: Record<LocationRole, vscode.TextEditorDecorationType>;
  private disposed = false;

  constructor(extensionUri: vscode.Uri) {
    const marker = (name: string): vscode.Uri => vscode.Uri.file(path.join(extensionUri.fsPath, "media", `marker-${name}.svg`));
    const make = (role: LocationRole): vscode.TextEditorDecorationType => vscode.window.createTextEditorDecorationType({
      isWholeLine: true,
      backgroundColor: new vscode.ThemeColor(`codeguide.${role}.background`),
      borderColor: new vscode.ThemeColor(`codeguide.${role}.border`),
      borderStyle: "solid",
      borderWidth: "0 0 0 2px",
      borderRadius: "2px",
      overviewRulerColor: new vscode.ThemeColor(`codeguide.${role}.border`),
      overviewRulerLane: vscode.OverviewRulerLane.Right,
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed
    });
    this.types = {
      primary: make("primary"),
      secondary: make("secondary"),
      warning: make("warning")
    };
    const makeGutter = (markerName: string): vscode.TextEditorDecorationType => vscode.window.createTextEditorDecorationType({
      gutterIconPath: marker(markerName),
      gutterIconSize: "contain",
      rangeBehavior: vscode.DecorationRangeBehavior.ClosedClosed
    });
    this.gutterTypes = {
      primary: makeGutter("primary"),
      secondary: makeGutter("secondary"),
      warning: makeGutter("warning")
    };
  }

  clear(): void {
    if (this.disposed) return;
    for (const editor of vscode.window.visibleTextEditors) {
      for (const role of ROLE_ORDER) {
        editor.setDecorations(this.types[role], []);
        editor.setDecorations(this.gutterTypes[role], []);
      }
    }
  }

  apply(resolutions: LocationResolution[], stepNumber: number, totalSteps: number): void {
    this.clear();
    const resolved = resolutions.filter((item): item is ResolvedLocation => item.status === "resolved");
    for (const editor of vscode.window.visibleTextEditors) {
      const editorUri = editor.document.uri.toString();
      for (const role of ROLE_ORDER) {
        const options: vscode.DecorationOptions[] = resolved
          .filter((item) => item.uri.toString() === editorUri && item.location.role === role)
          .map((item) => ({
            range: item.range,
            hoverMessage: hoverFor(item.location, role, stepNumber, totalSteps)
          }));
        editor.setDecorations(this.types[role], options);
        // Gutter decorations use a zero-length range at the first line so a multi-line
        // highlight gets one clear marker instead of a dot on every covered line.
        const gutterOptions: vscode.DecorationOptions[] = resolved
          .filter((item) => item.uri.toString() === editorUri && item.location.role === role)
          .map((item) => ({ range: new vscode.Range(item.range.start.line, 0, item.range.start.line, 0) }));
        editor.setDecorations(this.gutterTypes[role], gutterOptions);
      }
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.clear();
    for (const role of ROLE_ORDER) {
      this.types[role].dispose();
      this.gutterTypes[role].dispose();
    }
    this.disposed = true;
  }
}
