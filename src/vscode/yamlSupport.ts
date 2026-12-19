import * as vscode from "vscode";
import { isWalkthroughFileName, parseTourYaml } from "../core/parser";

const FIELD_COMPLETIONS: Array<{ label: string; detail: string; insertText: string }> = [
  { label: "schemaVersion", detail: "导览格式版本，当前固定为 1", insertText: "schemaVersion: 1" },
  { label: "id", detail: "导览的唯一标识", insertText: "id: " },
  { label: "title", detail: "导览标题", insertText: "title: " },
  { label: "subtitle", detail: "导览副标题", insertText: "subtitle: " },
  { label: "estimatedMinutes", detail: "预计阅读时长（分钟）", insertText: "estimatedMinutes: " },
  { label: "scope", detail: "导览作用范围", insertText: "scope:\n  kind: project" },
  { label: "steps", detail: "按播放顺序排列的步骤", insertText: "steps:" },
  { label: "group", detail: "悬浮大纲中的分组名称", insertText: "group: " },
  { label: "outlineTitle", detail: "悬浮大纲中显示的短标题", insertText: "outlineTitle: " },
  { label: "category", detail: "步骤分类", insertText: "category: " },
  { label: "goal", detail: "这一步要学会什么", insertText: "goal: " },
  { label: "locations", detail: "需要高亮和讲解的代码位置", insertText: "locations:" },
  { label: "role", detail: "primary、secondary 或 warning", insertText: "role: " },
  { label: "label", detail: "悬浮摘要标题", insertText: "label: " },
  { label: "at", detail: "file、symbol、text 定位锚点", insertText: "at:\n  file: " },
  { label: "file", detail: "相对工作区目录的文件路径", insertText: "file: " },
  { label: "symbol", detail: "普通或嵌套符号路径，例如 ConfigLoader.load", insertText: "symbol: " },
  { label: "text", detail: "要定位的代码片段，支持多行", insertText: "text: |-\n  " },
  { label: "note", detail: "悬浮时显示的 Markdown 解释", insertText: "note: >-\n  " },
  { label: "visual", detail: "可选的 facts 或 flow 图示", insertText: "visual:\n  type: facts" },
  { label: "why", detail: "为什么这样设计", insertText: "why:\n  title: " },
  { label: "check", detail: "默认折叠的理解检查题", insertText: "check:\n  question: " },
  { label: "body", detail: "步骤正文 Markdown", insertText: "body: |\n  " },
  { label: "items", detail: "图示卡片的条目列表", insertText: "items:" },
  { label: "value", detail: "facts 卡片显示的值", insertText: "value: " },
  { label: "tone", detail: "neutral、blue、teal 或 amber", insertText: "tone: " },
  { label: "caption", detail: "flow 链路的说明", insertText: "caption: " },
  { label: "result", detail: "flow 链路最终写入的结果名", insertText: "result: " },
  { label: "question", detail: "检查题问题", insertText: "question: " },
  { label: "answer", detail: "检查题答案", insertText: "answer: " }
];

const ENUM_COMPLETIONS: Array<{ label: string; detail: string }> = [
  { label: "primary", detail: "当前步骤的重点范围" },
  { label: "secondary", detail: "与重点关联的其他位置" },
  { label: "warning", detail: "容易忽略的细节" },
  { label: "facts", detail: "标签和值组成的卡片网格" },
  { label: "flow", detail: "从左到右的优先级链路" },
  { label: "neutral", detail: "中性色调" },
  { label: "blue", detail: "蓝色强调" },
  { label: "teal", detail: "青绿色强调" },
  { label: "amber", detail: "琥珀色强调" },
  { label: "project", detail: "当前版本支持的导览范围" }
];

function isWalkthroughDocument(document: vscode.TextDocument): boolean {
  return isWalkthroughFileName(document.uri.path);
}

export class WalkthroughYamlSupport implements vscode.Disposable {
  private readonly diagnostics = vscode.languages.createDiagnosticCollection("codeguide");
  private readonly disposables: vscode.Disposable[] = [];

  constructor() {
    this.disposables.push(
      this.diagnostics,
      vscode.workspace.onDidOpenTextDocument((document) => this.validate(document)),
      vscode.workspace.onDidChangeTextDocument((event) => this.validate(event.document)),
      vscode.workspace.onDidCloseTextDocument((document) => this.diagnostics.delete(document.uri)),
      vscode.languages.registerCompletionItemProvider(
        [{ pattern: "**/*.walk.yaml" }, { pattern: "**/*.walk.yml" }],
        {
          provideCompletionItems: () => this.provideCompletions()
        },
        ":", " ", "-"
      )
    );
    for (const document of vscode.workspace.textDocuments) this.validate(document);
  }

  private provideCompletions(): vscode.CompletionItem[] {
    const fields = FIELD_COMPLETIONS.map((field) => {
      const item = new vscode.CompletionItem(field.label, vscode.CompletionItemKind.Property);
      item.detail = "CodeGuide";
      item.documentation = field.detail;
      item.insertText = new vscode.SnippetString(field.insertText.replace(/\\n/g, "\n"));
      item.sortText = `1_${field.label}`;
      return item;
    });
    const values = ENUM_COMPLETIONS.map((value) => {
      const item = new vscode.CompletionItem(value.label, vscode.CompletionItemKind.EnumMember);
      item.detail = "CodeGuide 允许值";
      item.documentation = value.detail;
      item.sortText = `2_${value.label}`;
      return item;
    });
    return [...fields, ...values];
  }

  private validate(document: vscode.TextDocument): void {
    if (!isWalkthroughDocument(document)) return;
    const result = parseTourYaml(document.getText(), document.uri.path.split("/").pop() ?? document.uri.toString());
    if (result.ok) {
      this.diagnostics.set(document.uri, []);
      return;
    }
    const diagnostics = result.issues.map((issue) => {
      const line = Math.max(0, Math.min(document.lineCount - 1, (issue.line ?? 1) - 1));
      const textLine = document.lineAt(line);
      const start = Math.min(textLine.text.length, Math.max(0, (issue.column ?? 1) - 1));
      const end = issue.line !== undefined ? Math.min(textLine.text.length, Math.max(start + 1, textLine.text.length)) : Math.max(start + 1, textLine.text.length);
      const range = new vscode.Range(line, start, line, Math.min(end, textLine.text.length));
      const diagnostic = new vscode.Diagnostic(range, `${issue.path}：${issue.message}`, vscode.DiagnosticSeverity.Error);
      diagnostic.source = "CodeGuide";
      diagnostic.code = issue.path;
      return diagnostic;
    });
    this.diagnostics.set(document.uri, diagnostics);
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
  }
}
