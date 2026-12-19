import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseTourYaml } from "../src/core/parser";
import type { GuideTourPayload, Tour } from "../src/shared/types";
import { escapeHtml, renderErrorHtml, renderGuideHtml, renderMarkdown } from "../src/webview/html";

function sampleTour(): Tour {
  const result = parseTourYaml(readFileSync(path.resolve(__dirname, "../outputs/config.walk.yaml"), "utf8"), "config.walk.yaml");
  if (!result.ok) throw new Error("sample tour must parse");
  return result.tour;
}

function payload(tour: Tour): GuideTourPayload {
  return { kind: "tour", tour, stepIndex: 1, completedStepIds: ["entry"], completed: false, unresolved: [], images: {} };
}

describe("webview HTML security", () => {
  it("escapes HTML-significant characters", () => {
    expect(escapeHtml(`<img src="x" onerror='alert(1)'> &`)).toBe("&lt;img src=&quot;x&quot; onerror=&#39;alert(1)&#39;&gt; &amp;");
  });

  it("renders Markdown features while disabling raw HTML and links", () => {
    const html = renderMarkdown("**重点** 和 `code`\n\n<script>alert(1)</script>\n\n[链接](https://example.com) ![图片](https://example.com/a.png)");
    expect(html).toContain("<strong>重点</strong>");
    expect(html).toContain("<code>code</code>");
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toContain("<a ");
    expect(html).not.toContain("<img ");
    expect(html).toContain("&lt;script&gt;");
  });

  it("renders only images authorized through the host-provided resource map", () => {
    const html = renderMarkdown("![架构图](docs/architecture.png \"系统结构\")\n\n![外部图](https://example.com/a.png)", {
      "docs/architecture.png": "https://file+.vscode-resource.vscode-cdn.net/workspace/docs/architecture.png"
    });
    expect(html).toContain('<img class="cg-markdown-image" src="https://file+.vscode-resource.vscode-cdn.net/workspace/docs/architecture.png" alt="架构图" loading="lazy" decoding="async" title="系统结构">');
    expect(html).toContain("图片不可用");
    expect(html).toContain("外部图");
    expect(html.match(/<img /g)).toHaveLength(1);
  });

  it("escapes image alt text and title while keeping resolved resource URLs attribute-safe", () => {
    const html = renderMarkdown(`![a"><img src=x onerror=alert(1)>](docs/a.png 't" onerror=alert(2)')`, {
      "docs/a.png": "https://file+.vscode-resource.vscode-cdn.net/a.png?x=1&y=2"
    });
    expect(html).not.toContain('<img src=x');
    expect(html).toContain('alt="a&quot;&gt;&lt;img src=x onerror=alert(1)&gt;"');
    expect(html).toContain('src="https://file+.vscode-resource.vscode-cdn.net/a.png?x=1&amp;y=2"');
    expect(html).toContain('title="t&quot; onerror=alert(2)"');
  });

  it("supports workspace images in body, why and check fields", () => {
    const tour = sampleTour();
    const step = tour.steps[1];
    if (!step || !step.why || !step.check) throw new Error("missing sample fields");
    step.body = "![正文图](docs/body.png)";
    step.why.body = "![原因图](docs/why.svg)";
    step.check.question = "![问题图](docs/question.gif)";
    step.check.answer = "![答案图](docs/answer.webp)";
    const view = payload(tour);
    view.images = {
      "docs/body.png": "webview:/body.png",
      "docs/why.svg": "webview:/why.svg",
      "docs/question.gif": "webview:/question.gif",
      "docs/answer.webp": "webview:/answer.webp"
    };
    const html = renderGuideHtml(view, new Set(["config-loading:merge"]), false);
    expect(html).toContain('src="webview:/body.png"');
    expect(html).toContain('src="webview:/why.svg"');
    expect(html).toContain('src="webview:/question.gif"');
    expect(html).toContain('src="webview:/answer.webp"');
    expect(html).not.toContain("图片不可用");
  });

  it("escapes malicious values from every YAML field in the reading pane", () => {
    const tour = sampleTour();
    const step = tour.steps[1];
    if (!step) throw new Error("missing sample step");
    tour.title = `<img src=x onerror=alert("title")>`;
    step.title = `<script>alert("heading")</script>`;
    step.outlineTitle = `"><svg onload=alert("outline")>`;
    step.category = `<iframe src="https://evil">`;
    step.body = `正文 <script>alert("body")</script>\n\n[点我](javascript:alert(1)) ![图](https://evil/x.png)`;
    if (step.locations[0]) step.locations[0].file = `<img src=x onerror=alert("file")>.ts`;
    if (step.check) {
      step.check.question = `<img src=x onerror=alert("question")>`;
      step.check.answer = `<script>alert("answer")</script>`;
    }
    if (step.visual?.type === "facts" && step.visual.items[0]) {
      step.visual.items[0].value = `"><img src=x onerror=alert("fact")>`;
    }
    const html = renderGuideHtml(payload(tour), new Set(), false);
    expect(html).not.toMatch(/<img\b/i);
    expect(html).not.toMatch(/<script\b/i);
    expect(html).not.toMatch(/<iframe\b/i);
    expect(html).not.toMatch(/<svg\s+onload/i);
    expect(html).not.toContain("href=\"javascript:");
    expect(html).not.toContain("href=\"https://evil");
    expect(html).toContain("&lt;script&gt;alert(&quot;heading&quot;)&lt;/script&gt;");
    expect(html).toContain("&lt;img src=x onerror=alert(&quot;title&quot;)&gt;");
  });

  it("escapes stale location diagnostics and the reanchor identifier", () => {
    const tour = sampleTour();
    const view = payload(tour);
    view.unresolved = [{
      locationId: `x"><img src=x onerror=alert(1)>`,
      role: "primary",
      file: `<svg onload=alert(2)>.ts`,
      symbol: `<script>alert(3)</script>`,
      originalText: `const x = "<iframe>";`,
      code: "text-not-found",
      reason: `<img src=x onerror=alert(4)>`
    }];
    const html = renderGuideHtml(view, new Set(), false);
    expect(html).toContain("需要重新定位");
    expect(html).not.toMatch(/<img\b/i);
    expect(html).not.toMatch(/<iframe\b/i);
    expect(html).not.toMatch(/<svg\s+onload/i);
    expect(html).toContain("&lt;iframe&gt;");
    expect(html).toContain("data-location-id=\"x&quot;&gt;&lt;img src=x onerror=alert(1)&gt;\"");
  });

  it("renders the flow visual, collapsed checkpoint and current outline state", () => {
    const view = payload(sampleTour());
    const closed = renderGuideHtml(view, new Set(), false);
    expect(closed).toContain("优先级从左到右升高");
    expect(closed).toContain("停一下，想一想");
    expect(closed).toContain("aria-expanded=\"false\"");
    expect(closed).toContain("先看清配置的合并顺序");
    expect(closed).not.toContain("outline-popover open");
    const expanded = renderGuideHtml(view, new Set(["config-loading:merge"]), true);
    expect(expanded).toContain("outline-popover open");
    expect(expanded).toContain("aria-expanded=\"true\"");
    expect(expanded).toContain("answer md-content visible");
  });

  it("renders format errors without interpreting issue text as markup", () => {
    const html = renderErrorHtml({ kind: "error", title: "<b>title</b>", fileName: "bad.walk.yaml", issues: [{ file: "bad.walk.yaml", path: "steps[0].<script>", message: "<img src=x onerror=alert(1)>" }] });
    expect(html).toContain("修正格式后即可继续");
    expect(html).not.toMatch(/<img\b/i);
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });
});
