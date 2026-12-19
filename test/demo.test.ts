import { readFileSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { locateInDocument } from "../src/core/locator";
import { parseTourYaml } from "../src/core/parser";

const root = path.resolve(__dirname, "..");
const demoRoot = path.join(root, "examples/config-pipeline");

describe("examples/config-pipeline acceptance fixture", () => {
  it("contains an exact copy of the supported sample format", () => {
    expect(readFileSync(path.join(demoRoot, "config.walk.yaml"), "utf8"))
      .toBe(readFileSync(path.join(root, "outputs/config.walk.yaml"), "utf8"));
  });

  it("locates every one of the 13 recorded ranges in the demo sources", () => {
    const tourResult = parseTourYaml(readFileSync(path.join(demoRoot, "config.walk.yaml"), "utf8"), "config.walk.yaml");
    expect(tourResult.ok).toBe(true);
    if (!tourResult.ok) return;
    let count = 0;
    for (const step of tourResult.tour.steps) {
      for (const location of step.locations) {
        const source = readFileSync(path.join(demoRoot, location.file), "utf8");
        const result = locateInDocument({ file: location.file, ...(location.symbol ? { symbol: location.symbol } : {}), text: location.text }, { text: source, symbols: [] });
        expect(result.status, `${step.id}/${location.id}`).toBe("resolved");
        count++;
      }
    }
    expect(count).toBe(13);
  });

  it("keeps every TypeScript demo source syntactically valid", () => {
    const files = [
      "src/cli.ts",
      "src/config/loader.ts",
      "src/config/schema.ts",
      "src/server.ts",
      "tests/config.test.ts"
    ];
    for (const relative of files) {
      const source = readFileSync(path.join(demoRoot, relative), "utf8");
      const output = ts.transpileModule(source, {
        fileName: relative,
        reportDiagnostics: true,
        compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, isolatedModules: true }
      });
      const syntaxErrors = (output.diagnostics ?? []).filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
      expect(syntaxErrors, relative).toEqual([]);
    }
  });
});
