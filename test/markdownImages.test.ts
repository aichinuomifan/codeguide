import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { collectTourImageSources, normalizeLocalImageSource } from "../src/core/markdownImages";
import { parseTourYaml } from "../src/core/parser";

describe("workspace-local Markdown images", () => {
  it("collects images from every Webview Markdown field and ignores raw HTML and notes", () => {
    const source = readFileSync(path.resolve(__dirname, "../outputs/config.walk.yaml"), "utf8");
    const parsed = parseTourYaml(source, "config.walk.yaml");
    if (!parsed.ok) throw new Error("sample must parse");
    const step = parsed.tour.steps[1];
    if (!step || !step.why || !step.check) throw new Error("missing sample fields");
    step.body = "![正文](docs/body.png)\n\n<img src=\"docs/raw.png\">\n\n![重复](docs/body.png)";
    step.why.body = "原因 ![SVG](docs/why.svg)";
    step.check.question = "问题 ![GIF](docs/question.gif)";
    step.check.answer = "答案 ![WebP](docs/answer.webp)";
    if (step.locations[0]) step.locations[0].note = "悬浮 ![note](docs/note.png)";
    expect(collectTourImageSources(parsed.tour)).toEqual([
      "docs/body.png",
      "docs/why.svg",
      "docs/question.gif",
      "docs/answer.webp"
    ]);
  });

  it.each([
    ["docs/diagram.png", "docs/diagram.png"],
    ["docs/my%20diagram.svg", "docs/my diagram.svg"],
    ["./assets/flow.JPG", "assets/flow.JPG"],
    ["docs/截图.webp", "docs/截图.webp"]
  ])("accepts local image source %s", (input, expected) => {
    expect(normalizeLocalImageSource(input)).toEqual({ ok: true, relativePath: expected });
  });

  it.each([
    "https://example.com/a.png",
    "http://example.com/a.png",
    "data:image/png;base64,AAAA",
    "file:///tmp/a.png",
    "/tmp/a.png",
    "C:/images/a.png",
    "//example.com/a.png",
    "../secret.png",
    "docs/../../secret.png",
    "docs/%2e%2e/%2e%2e/secret.png",
    "docs/diagram.html",
    "docs/diagram.js",
    "docs/diagram.png%00.html",
    "docs/%E0%A4%A.png",
    ""
  ])("rejects unsafe or unsupported image source %s", (input) => {
    expect(normalizeLocalImageSource(input).ok).toBe(false);
  });
});
