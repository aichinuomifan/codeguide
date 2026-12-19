import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { formatValidationIssue, parseTourYaml } from "../src/core/parser";

function minimalTour(): string {
  return `schemaVersion: 1
id: sample
title: 示例导览
scope:
  kind: project
steps:
  - id: first
    title: 第一步
    locations:
      - id: target
        role: primary
        label: 看这里
        at:
          file: src/a.ts
          text: const answer = 42;
`;
}

describe("parseTourYaml", () => {
  it("parses the complete acceptance tour in outputs/config.walk.yaml", () => {
    const source = readFileSync(path.resolve(__dirname, "../outputs/config.walk.yaml"), "utf8");
    const result = parseTourYaml(source, "config.walk.yaml");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.tour.title).toBe("配置是怎样生效的");
    expect(result.tour.steps.map((step) => step.id)).toEqual(["entry", "merge", "schema", "consume", "tests"]);
    const merge = result.tour.steps[1];
    expect(merge?.locations.map((location) => location.role)).toEqual(["primary", "secondary", "warning"]);
    expect(merge?.visual?.type).toBe("flow");
    expect(merge?.check?.answer).toContain("默认值会反过来覆盖文件配置");
    expect(merge?.locations[0]?.text).toContain("readEnvOverrides(process.env)");
  });

  it("returns line information for YAML syntax errors without throwing", () => {
    const result = parseTourYaml("schemaVersion: 1\nsteps: [\n  - id: broken\n", "bad.walk.yaml");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]?.file).toBe("bad.walk.yaml");
    expect(result.issues[0]?.path).toBe("$");
    expect(result.issues[0]?.message).toContain("YAML 语法错误");
    expect(result.issues[0]?.line).toBeGreaterThan(0);
  });

  it("reports missing fields with their path", () => {
    const result = parseTourYaml(minimalTour().replace("    title: 第一步\n", ""), "missing.walk.yaml");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ file: "missing.walk.yaml", path: "steps[0].title", message: expect.stringContaining("缺少必填字段") })
    ]));
  });

  it("rejects duplicate step IDs", () => {
    const source = minimalTour() + `  - id: first
    title: 重复步骤
    locations:
      - id: target
        role: primary
        label: 再看这里
        at:
          file: src/a.ts
          text: const answer = 42;
`;
    const result = parseTourYaml(source, "duplicate.walk.yaml");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "steps[1].id", message: expect.stringContaining("重复的步骤 ID") })
    ]));
  });

  it("rejects an empty steps array", () => {
    const source = "schemaVersion: 1\nid: empty\ntitle: 空导览\nscope:\n  kind: project\nsteps: []\n";
    const result = parseTourYaml(source, "empty.walk.yaml");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.some((issue) => issue.path === "steps" && issue.message.includes("至少需要包含一个步骤"))).toBe(true);
  });

  it("rejects unknown roles with the allowed values in the message", () => {
    const result = parseTourYaml(minimalTour().replace("role: primary", "role: danger"), "role.walk.yaml");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "steps[0].locations[0].role", message: expect.stringContaining("primary、secondary、warning") })
    ]));
  });

  it("explains incompatible schema versions", () => {
    const result = parseTourYaml(minimalTour().replace("schemaVersion: 1", "schemaVersion: 2"), "future.walk.yaml");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]?.path).toBe("schemaVersion");
    expect(result.issues[0]?.message).toContain("不兼容的导览格式版本");
  });

  it("rejects unknown fields instead of silently ignoring typos", () => {
    const result = parseTourYaml(minimalTour().replace("title: 第一步", "title: 第一步\n    titel: 拼写错误"), "typo.walk.yaml");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ path: "steps[0].titel", message: "不支持的字段 \"titel\"" })
    ]));
  });

  it("validates visual cards, tones, why blocks and checks", () => {
    const source = minimalTour().replace("    locations:\n", `    visual:
      type: facts
      items:
        - label: 类型
          value: number
          tone: purple
    why:
      title: 原因
    check:
      question: 问题是什么？
    locations:
`);
    const result = parseTourYaml(source, "nested.walk.yaml");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    const paths = result.issues.map((issue) => issue.path);
    expect(paths).toContain("steps[0].visual.items[0].tone");
    expect(paths).toContain("steps[0].why.body");
    expect(paths).toContain("steps[0].check.answer");
  });

  it("formats issues with file, location, field and reason", () => {
    const text = formatValidationIssue({ file: "a.walk.yaml", line: 12, column: 4, path: "steps[0].id", message: "不能为空" });
    expect(text).toBe("a.walk.yaml:12:4 · steps[0].id · 不能为空");
  });
});
