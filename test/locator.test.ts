import { describe, expect, it } from "vitest";
import {
  locateInDocument,
  resolveInsideRoot,
  type CodeSymbol,
  type DocumentSnapshot,
  type TextRange
} from "../src/core/locator";

function range(startLine: number, startCharacter: number, endLine: number, endCharacter: number): TextRange {
  return { start: { line: startLine, character: startCharacter }, end: { line: endLine, character: endCharacter } };
}

function symbol(name: string, symbolRange: TextRange, children?: CodeSymbol[]): CodeSymbol {
  return { name, range: symbolRange, ...(children ? { children } : {}) };
}

describe("locateInDocument", () => {
  it("tracks a target after the whole file shifts down", () => {
    const document: DocumentSnapshot = {
      text: "\n\n// new header\nconst before = 1;\nconst answer = compute();\n"
    };
    const result = locateInDocument({ file: "a.ts", text: "const answer = compute();" }, document);
    expect(result).toEqual({
      status: "resolved",
      range: range(4, 0, 4, 25),
      via: "file",
      symbolFound: false
    });
  });

  it("finds a function that moved to another place in the file", () => {
    const text = [
      "export function unrelated() {",
      "  return 1;",
      "}",
      "",
      "export function moved() {",
      "  const target = loadValue();",
      "  return target;",
      "}",
      ""
    ].join("\n");
    const document: DocumentSnapshot = {
      text,
      symbols: [
        symbol("unrelated", range(0, 0, 2, 1)),
        symbol("moved", range(4, 0, 7, 1))
      ]
    };
    const result = locateInDocument({ file: "a.ts", symbol: "moved", text: "const target = loadValue();" }, document);
    expect(result.status).toBe("resolved");
    if (result.status !== "resolved") return;
    expect(result.via).toBe("symbol");
    expect(result.range).toEqual(range(5, 2, 5, 29));
  });

  it("maps a multi-line selection through indentation changes", () => {
    const document: DocumentSnapshot = {
      text: [
        "function load() {",
        "\tconst value = compute(",
        "\t\tfirstArgument,",
        "\t\tsecondArgument,",
        "\t);",
        "  return value;",
        "}"
      ].join("\n")
    };
    const recorded = [
      "const value = compute(",
      "    firstArgument,",
      "    secondArgument,",
      ");"
    ].join("\n");
    const result = locateInDocument({ file: "load.ts", text: recorded }, document);
    expect(result.status).toBe("resolved");
    if (result.status !== "resolved") return;
    expect(result.range).toEqual(range(1, 1, 4, 3));
  });

  it("returns every candidate when a duplicate fragment is ambiguous", () => {
    const document: DocumentSnapshot = { text: "if (ready) {\n  return null;\n}\nif (done) {\n  return null;\n}\n" };
    const result = locateInDocument({ file: "a.ts", text: "return null;" }, document);
    expect(result.status).toBe("unresolved");
    if (result.status !== "unresolved") return;
    expect(result.code).toBe("ambiguous");
    expect(result.reason).toContain("2 处");
    expect(result.candidates).toEqual([range(1, 2, 1, 14), range(4, 2, 4, 14)]);
  });

  it("reports a missing file", () => {
    const result = locateInDocument({ file: "missing.ts", text: "anything" }, undefined);
    expect(result.status).toBe("unresolved");
    if (result.status !== "unresolved") return;
    expect(result.code).toBe("file-missing");
    expect(result.reason).toContain("missing.ts");
  });

  it("falls back to the whole file when the recorded symbol was renamed but text is unique", () => {
    const document: DocumentSnapshot = {
      text: "export function renamed() {\n  return uniqueValue();\n}\n",
      symbols: [symbol("renamed", range(0, 0, 2, 1))]
    };
    const result = locateInDocument({ file: "a.ts", symbol: "oldName", text: "return uniqueValue();" }, document);
    expect(result.status).toBe("resolved");
    if (result.status !== "resolved") return;
    expect(result.via).toBe("file");
    expect(result.symbolFound).toBe(false);
    expect(result.range).toEqual(range(1, 2, 1, 23));
  });

  it("reports stale text when the recorded fragment was deleted", () => {
    const document: DocumentSnapshot = {
      text: "export function load() {\n  return replacement();\n}\n",
      symbols: [symbol("load", range(0, 0, 2, 1))]
    };
    const result = locateInDocument({ file: "a.ts", symbol: "load", text: "return original();" }, document);
    expect(result.status).toBe("unresolved");
    if (result.status !== "unresolved") return;
    expect(result.code).toBe("text-not-found");
    expect(result.reason).toContain("符号 \"load\"");
  });

  it("supports nested symbol paths and ignores identical text outside the symbol", () => {
    const lines = [
      "function outside() {",
      "  return sharedCall();",
      "}",
      "class ConfigLoader {",
      "  load() {",
      "    return sharedCall();",
      "  }",
      "}",
      ""
    ].join("\n");
    const document: DocumentSnapshot = {
      text: lines,
      symbols: [
        symbol("outside", range(0, 0, 2, 1)),
        symbol("ConfigLoader", range(3, 0, 7, 1), [symbol("load", range(4, 2, 6, 3))])
      ]
    };
    const result = locateInDocument({ file: "loader.ts", symbol: "ConfigLoader.load", text: "return sharedCall();" }, document);
    expect(result.status).toBe("resolved");
    if (result.status !== "resolved") return;
    expect(result.via).toBe("symbol");
    expect(result.range).toEqual(range(5, 4, 5, 24));
  });

  it("falls back to file-wide matching when the language has no symbol provider", () => {
    const result = locateInDocument({ file: "plain.txt", symbol: "ignored", text: "target line" }, { text: "first\ntarget line\nlast\n", symbols: [] });
    expect(result.status).toBe("resolved");
    if (result.status !== "resolved") return;
    expect(result.via).toBe("file");
    expect(result.symbolFound).toBe(false);
    expect(result.range).toEqual(range(1, 0, 1, 11));
  });

  it("ignores an identical fragment outside an existing target symbol", () => {
    const document: DocumentSnapshot = {
      text: "function target() {\n  return old();\n}\nfunction other() {\n  return old();\n}\n",
      symbols: [symbol("target", range(0, 0, 2, 1)), symbol("other", range(3, 0, 5, 1))]
    };
    const result = locateInDocument({ file: "a.ts", symbol: "target", text: "return old();" }, document);
    expect(result.status).toBe("resolved");
    if (result.status !== "resolved") return;
    expect(result.range.start.line).toBe(1);
  });
});

describe("resolveInsideRoot", () => {
  const root = "/workspace/project";

  it("accepts nested relative paths", () => {
    expect(resolveInsideRoot(root, "src/config/loader.ts")).toEqual({ ok: true, fsPath: "/workspace/project/src/config/loader.ts" });
  });

  it.each(["../secret.txt", "src/../../secret.txt", "/etc/passwd", "C:/Windows/system.ini"])('rejects escaping path %s', (candidate) => {
    expect(resolveInsideRoot(root, candidate).ok).toBe(false);
  });

  it("allows a filename that merely starts with two dots", () => {
    expect(resolveInsideRoot(root, "src/..config.ts").ok).toBe(true);
  });
});
