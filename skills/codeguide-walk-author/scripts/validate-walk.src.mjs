#!/usr/bin/env node
// Maintenance source. The portable executable is validate-walk.cjs, which bundles
// the third-party `yaml` parser so this skill needs no node_modules at runtime.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { parseDocument } from "yaml";

const TOP_KEYS = ["schemaVersion", "id", "title", "subtitle", "estimatedMinutes", "scope", "steps"];
const STEP_KEYS = ["id", "group", "outlineTitle", "title", "category", "goal", "locations", "visual", "why", "check", "body"];
const LOCATION_KEYS = ["id", "role", "label", "at", "note"];
const AT_KEYS = ["file", "symbol", "text"];
const ROLES = ["primary", "secondary", "warning"];
const TONES = ["neutral", "blue", "teal", "amber"];
const TS_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);

class Report {
  constructor() {
    this.errors = [];
    this.warnings = [];
    this.notes = [];
  }

  error(code, subject, message) {
    this.errors.push({ code, subject, message });
  }

  warn(code, subject, message) {
    this.warnings.push({ code, subject, message });
  }

  note(code, subject, message) {
    this.notes.push({ code, subject, message });
  }
}

function isRecord(value) {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function typeName(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

class Validator {
  constructor(report) {
    this.report = report;
  }

  fail(code, subject, message) {
    this.report.error(code, subject, message);
  }

  rejectUnknown(obj, allowed, subject) {
    for (const key of Object.keys(obj)) {
      if (!allowed.includes(key)) {
        this.fail("schema.unknown-field", `${subject}.${key}`, `Unsupported field "${key}". CodeGuide v0.1.0 rejects unknown fields.`);
      }
    }
  }

  string(obj, key, subject, { required = false, allowEmpty = false } = {}) {
    const pathName = subject ? `${subject}.${key}` : key;
    const value = obj[key];
    if (value === undefined) {
      if (required) this.fail("schema.missing-field", pathName, `Missing required string field "${key}".`);
      return undefined;
    }
    if (typeof value !== "string") {
      this.fail("schema.type", pathName, `Expected string, received ${typeName(value)}.`);
      return undefined;
    }
    if (!allowEmpty && value.trim().length === 0) {
      this.fail("schema.empty", pathName, `Field "${key}" must not be empty.`);
      return undefined;
    }
    return value;
  }

  object(obj, key, subject, required = true) {
    const pathName = subject ? `${subject}.${key}` : key;
    const value = obj[key];
    if (value === undefined) {
      if (required) this.fail("schema.missing-field", pathName, `Missing required object field "${key}".`);
      return undefined;
    }
    if (!isRecord(value)) {
      this.fail("schema.type", pathName, `Expected object, received ${typeName(value)}.`);
      return undefined;
    }
    return value;
  }

  tone(obj, subject) {
    const value = this.string(obj, "tone", subject);
    if (value === undefined) return undefined;
    if (!TONES.includes(value)) {
      this.fail("schema.enum", `${subject}.tone`, `Unknown tone "${value}". Allowed: ${TONES.join(", ")}.`);
      return undefined;
    }
    return value;
  }
}

function parseAndValidate(source, fileName, report) {
  let doc;
  try {
    doc = parseDocument(source, { prettyErrors: true, strict: true, uniqueKeys: true });
  } catch (error) {
    report.error("yaml.exception", fileName, `Unable to parse YAML: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
  if (doc.errors.length > 0) {
    for (const error of doc.errors) {
      const pos = error.linePos?.[0];
      const where = pos ? ` at ${pos.line}:${pos.col}` : "";
      report.error("yaml.syntax", fileName, `${error.message.split("\n")[0]}${where}`);
    }
    return undefined;
  }

  let raw;
  try {
    raw = doc.toJS({ maxAliasCount: 100 });
  } catch (error) {
    report.error("yaml.materialize", fileName, `Unable to materialize YAML: ${error instanceof Error ? error.message : String(error)}`);
    return undefined;
  }
  return validateTour(raw, report);
}

function validateTour(raw, report) {
  const v = new Validator(report);
  if (!isRecord(raw)) {
    v.fail("schema.root", "$", `Tour root must be an object, received ${typeName(raw)}.`);
    return undefined;
  }
  v.rejectUnknown(raw, TOP_KEYS, "$");

  if (raw.schemaVersion === undefined) {
    v.fail("schema.missing-field", "schemaVersion", "Missing required schemaVersion. Current format is schemaVersion: 1.");
  } else if (raw.schemaVersion !== 1) {
    v.fail("schema.version", "schemaVersion", `Incompatible format version ${JSON.stringify(raw.schemaVersion)}. CodeGuide v0.1.0 supports only numeric 1.`);
  }
  const id = v.string(raw, "id", "", { required: true })?.trim();
  const title = v.string(raw, "title", "", { required: true })?.trim();
  const subtitle = v.string(raw, "subtitle", "", { allowEmpty: true })?.trim();
  let estimatedMinutes;
  if (raw.estimatedMinutes !== undefined) {
    if (typeof raw.estimatedMinutes !== "number" || !Number.isFinite(raw.estimatedMinutes) || raw.estimatedMinutes <= 0) {
      v.fail("schema.number", "estimatedMinutes", `estimatedMinutes must be a finite number greater than 0, received ${typeName(raw.estimatedMinutes)}.`);
    } else {
      estimatedMinutes = raw.estimatedMinutes;
    }
  }

  const scope = v.object(raw, "scope", "", true);
  let scopeKind;
  if (scope) {
    v.rejectUnknown(scope, ["kind"], "scope");
    const kind = v.string(scope, "kind", "scope", { required: true })?.trim();
    if (kind !== undefined && kind !== "project") {
      v.fail("schema.scope", "scope.kind", `Unsupported scope.kind "${kind}". v0.1.0 supports only project.`);
    } else if (kind === "project") {
      scopeKind = kind;
    }
  }

  const steps = [];
  if (raw.steps === undefined) {
    v.fail("schema.missing-field", "steps", "Missing required steps array.");
  } else if (!Array.isArray(raw.steps)) {
    v.fail("schema.type", "steps", `steps must be an array, received ${typeName(raw.steps)}.`);
  } else if (raw.steps.length === 0) {
    v.fail("schema.empty", "steps", "A tour must contain at least one step.");
  } else {
    const seenStepIds = new Map();
    raw.steps.forEach((rawStep, index) => {
      const step = validateStep(v, rawStep, index, seenStepIds);
      if (step) steps.push(step);
    });
  }

  if (report.errors.length > 0 || !id || !title || !scopeKind) return undefined;
  return { schemaVersion: 1, id, title, subtitle, estimatedMinutes, scope: { kind: scopeKind }, steps };
}

function validateStep(v, raw, index, seenStepIds) {
  const subject = `steps[${index}]`;
  if (!isRecord(raw)) {
    v.fail("schema.type", subject, `Step must be an object, received ${typeName(raw)}.`);
    return undefined;
  }
  v.rejectUnknown(raw, STEP_KEYS, subject);
  const id = v.string(raw, "id", subject, { required: true })?.trim();
  if (id !== undefined) {
    if (seenStepIds.has(id)) {
      v.fail("schema.duplicate-step-id", `${subject}.id`, `Duplicate step ID "${id}" (first used at steps[${seenStepIds.get(id)}]).`);
    } else {
      seenStepIds.set(id, index);
    }
  }
  const title = v.string(raw, "title", subject, { required: true })?.trim();
  const group = v.string(raw, "group", subject)?.trim() ?? "导览步骤";
  const outlineTitle = v.string(raw, "outlineTitle", subject)?.trim() ?? title ?? "导览步骤";
  const category = v.string(raw, "category", subject)?.trim();
  const goal = v.string(raw, "goal", subject)?.trim();
  const body = v.string(raw, "body", subject, { allowEmpty: true }) ?? "";

  const locations = [];
  if (raw.locations === undefined) {
    v.fail("schema.missing-field", `${subject}.locations`, "Missing required locations array.");
  } else if (!Array.isArray(raw.locations)) {
    v.fail("schema.type", `${subject}.locations`, `locations must be an array, received ${typeName(raw.locations)}.`);
  } else if (raw.locations.length === 0) {
    v.fail("schema.empty", `${subject}.locations`, "A step must contain at least one location.");
  } else {
    const seenLocationIds = new Map();
    raw.locations.forEach((rawLocation, locIndex) => {
      const location = validateLocation(v, rawLocation, `${subject}.locations[${locIndex}]`, seenLocationIds, locIndex);
      if (location) locations.push(location);
    });
  }

  const visualRaw = v.object(raw, "visual", subject, false);
  const visual = visualRaw ? validateVisual(v, visualRaw, `${subject}.visual`) : undefined;
  const whyRaw = v.object(raw, "why", subject, false);
  let why;
  if (whyRaw) {
    v.rejectUnknown(whyRaw, ["title", "body"], `${subject}.why`);
    const whyTitle = v.string(whyRaw, "title", `${subject}.why`, { required: true })?.trim();
    const whyBody = v.string(whyRaw, "body", `${subject}.why`, { required: true });
    if (whyTitle && whyBody) why = { title: whyTitle, body: whyBody };
  }
  const checkRaw = v.object(raw, "check", subject, false);
  let check;
  if (checkRaw) {
    v.rejectUnknown(checkRaw, ["question", "answer"], `${subject}.check`);
    const question = v.string(checkRaw, "question", `${subject}.check`, { required: true });
    const answer = v.string(checkRaw, "answer", `${subject}.check`, { required: true });
    if (question && answer) check = { question, answer };
  }

  if (!id || !title) return undefined;
  return { id, title, group, outlineTitle, category, goal, body, locations, visual, why, check };
}

function validateLocation(v, raw, subject, seenIds, index) {
  if (!isRecord(raw)) {
    v.fail("schema.type", subject, `Location must be an object, received ${typeName(raw)}.`);
    return undefined;
  }
  v.rejectUnknown(raw, LOCATION_KEYS, subject);
  const id = v.string(raw, "id", subject, { required: true })?.trim();
  if (id !== undefined) {
    if (seenIds.has(id)) {
      v.fail("schema.duplicate-location-id", `${subject}.id`, `Duplicate location ID "${id}" in this step (first used at locations[${seenIds.get(id)}]).`);
    } else {
      seenIds.set(id, index);
    }
  }
  const role = v.string(raw, "role", subject, { required: true });
  if (role !== undefined && !ROLES.includes(role)) {
    v.fail("schema.enum", `${subject}.role`, `Unknown role "${role}". Allowed: ${ROLES.join(", ")}.`);
  }
  const label = v.string(raw, "label", subject, { required: true })?.trim();
  const note = v.string(raw, "note", subject, { allowEmpty: true });
  const at = v.object(raw, "at", subject, true);
  let file;
  let symbol;
  let text;
  if (at) {
    const atSubject = `${subject}.at`;
    v.rejectUnknown(at, AT_KEYS, atSubject);
    file = v.string(at, "file", atSubject, { required: true })?.trim();
    symbol = v.string(at, "symbol", atSubject)?.trim();
    text = v.string(at, "text", atSubject, { required: true });
  }
  if (!id || role === undefined || !ROLES.includes(role) || !label || !file || text === undefined) return undefined;
  return { id, role, label, file, symbol, text, note };
}

function validateVisual(v, raw, subject) {
  const type = v.string(raw, "type", subject, { required: true });
  if (type === "facts") {
    v.rejectUnknown(raw, ["type", "items"], subject);
    if (!Array.isArray(raw.items) || raw.items.length === 0) {
      v.fail("schema.items", `${subject}.items`, raw.items === undefined ? "Missing required non-empty items array." : "items must be a non-empty array.");
      return undefined;
    }
    raw.items.forEach((item, index) => {
      const itemSubject = `${subject}.items[${index}]`;
      if (!isRecord(item)) {
        v.fail("schema.type", itemSubject, `Fact card must be an object, received ${typeName(item)}.`);
        return;
      }
      v.rejectUnknown(item, ["label", "value", "tone"], itemSubject);
      v.string(item, "label", itemSubject, { required: true });
      v.string(item, "value", itemSubject, { required: true });
      v.tone(item, itemSubject);
    });
    return { type };
  }
  if (type === "flow") {
    v.rejectUnknown(raw, ["type", "caption", "result", "items"], subject);
    v.string(raw, "caption", subject);
    v.string(raw, "result", subject);
    if (!Array.isArray(raw.items) || raw.items.length === 0) {
      v.fail("schema.items", `${subject}.items`, raw.items === undefined ? "Missing required non-empty items array." : "items must be a non-empty array.");
      return undefined;
    }
    raw.items.forEach((item, index) => {
      const itemSubject = `${subject}.items[${index}]`;
      if (!isRecord(item)) {
        v.fail("schema.type", itemSubject, `Flow node must be an object, received ${typeName(item)}.`);
        return;
      }
      v.rejectUnknown(item, ["label", "tone"], itemSubject);
      v.string(item, "label", itemSubject, { required: true });
      v.tone(item, itemSubject);
    });
    return { type };
  }
  if (type !== undefined) v.fail("schema.enum", `${subject}.type`, `Unsupported visual.type "${type}". Allowed: facts, flow.`);
  return undefined;
}

function computeLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10) starts.push(i + 1);
  return starts;
}

function offsetToPosition(lineStarts, offset) {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    if (lineStarts[middle] <= offset) low = middle + 1;
    else high = middle - 1;
  }
  const line = Math.max(0, high);
  return { line, character: offset - lineStarts[line] };
}

function positionToOffset(lineStarts, textLength, position) {
  const line = Math.max(0, Math.min(lineStarts.length - 1, position.line));
  const lineStart = lineStarts[line];
  const lineEnd = Math.max(lineStart, (lineStarts[line + 1] ?? textLength) - 1);
  return Math.max(lineStart, Math.min(lineEnd, lineStart + Math.max(0, position.character)));
}

function normalizeWithOffsets(source) {
  let text = "";
  const starts = [];
  const ends = [];
  let i = 0;
  while (i < source.length) {
    if (/\s/.test(source[i])) {
      let end = i + 1;
      while (end < source.length && /\s/.test(source[end])) end++;
      text += " ";
      starts.push(i);
      ends.push(end);
      i = end;
    } else {
      text += source[i];
      starts.push(i);
      ends.push(i + 1);
      i++;
    }
  }
  return { text, starts, ends };
}

function normalizedNeedle(source) {
  return normalizeWithOffsets(source).text.trim();
}

function findWholeFileMatches(source, needle) {
  const normalized = normalizeWithOffsets(source);
  const matches = [];
  let from = 0;
  while (from <= normalized.text.length - needle.length) {
    const index = normalized.text.indexOf(needle, from);
    if (index < 0) break;
    const start = normalized.starts[index];
    const end = normalized.ends[index + needle.length - 1];
    if (start !== undefined && end !== undefined) matches.push({ start, end });
    from = index + 1;
  }
  return matches;
}

function findSymbolRanges(symbols, symbolPath) {
  if (!Array.isArray(symbols) || symbols.length === 0) return [];
  const parts = symbolPath.split(".").map((part) => part.trim()).filter(Boolean);
  if (parts.length === 0) return [];
  const found = [];
  const walk = (nodes, partIndex) => {
    if (!Array.isArray(nodes)) return;
    for (const node of nodes) {
      if (!node || typeof node.name !== "string" || !node.range) continue;
      if (node.name === symbolPath || node.qualifiedName === symbolPath) found.push(node.range);
      if (node.name === parts[partIndex]) {
        if (partIndex === parts.length - 1) found.push(node.range);
        else walk(node.children, partIndex + 1);
      }
    }
  };
  walk(symbols, 0);
  const seen = new Set();
  return found.filter((range) => {
    const key = JSON.stringify(range);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function resolveWorkspaceFile(rootDir, relativeFile, report, subject) {
  const normalized = relativeFile.replace(/\\/g, "/");
  if (normalized.includes("\0") || normalized.startsWith("/") || /^[A-Za-z]:\//.test(normalized)) {
    report.error("path.outside-workspace", subject, `at.file must be a relative path inside the workspace root: ${relativeFile}`);
    return undefined;
  }
  const resolvedRoot = path.resolve(rootDir);
  const absolute = path.resolve(resolvedRoot, ...normalized.split("/").filter(Boolean));
  const relative = path.relative(resolvedRoot, absolute);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    report.error("path.outside-workspace", subject, `at.file escapes the allowed workspace root: ${relativeFile}`);
    return undefined;
  }
  let realRoot;
  let realTarget;
  try {
    realRoot = fs.realpathSync(resolvedRoot);
    realTarget = fs.realpathSync(absolute);
  } catch {
    report.error("file.missing", subject, `Referenced file does not exist: ${relativeFile}`);
    return undefined;
  }
  const realRelative = path.relative(realRoot, realTarget);
  if (!realRelative || realRelative === ".." || realRelative.startsWith(`..${path.sep}`) || path.isAbsolute(realRelative)) {
    report.error("path.symlink-escape", subject, `Referenced file resolves outside the workspace root through a symlink: ${relativeFile}`);
    return undefined;
  }
  try {
    if (!fs.statSync(realTarget).isFile()) {
      report.error("file.not-file", subject, `Referenced path is not a regular file: ${relativeFile}`);
      return undefined;
    }
    return { absolute, relative: relative.split(path.sep).join("/") };
  } catch {
    report.error("file.missing", subject, `Referenced file cannot be read: ${relativeFile}`);
    return undefined;
  }
}

async function tryLoadTypeScript() {
  try {
    const requireFromCwd = createRequire(path.join(process.cwd(), "package.json"));
    const modulePath = requireFromCwd.resolve("typescript");
    const loaded = await import(pathToFileURL(modulePath).href);
    return loaded.default ?? loaded;
  } catch {
    return undefined;
  }
}

function extractTypeScriptSymbols(ts, filePath, text) {
  const sourceFile = ts.createSourceFile(filePath, text, ts.ScriptTarget.Latest, true);
  const lineStarts = computeLineStarts(text);
  const rangeOf = (node) => ({
    start: offsetToPosition(lineStarts, node.getStart(sourceFile)),
    end: offsetToPosition(lineStarts, node.getEnd())
  });
  const nameOf = (node) => (node.name ? node.name.getText(sourceFile).replace(/^["']|["']$/g, "") : undefined);
  const childrenOf = (members, prefix) => {
    const result = [];
    for (const member of members ?? []) {
      if (ts.isConstructorDeclaration(member)) {
        result.push({ name: "constructor", qualifiedName: [...prefix, "constructor"].join("."), range: rangeOf(member), children: [] });
      } else if (ts.isMethodDeclaration(member) || ts.isPropertyDeclaration(member) || ts.isGetAccessorDeclaration(member) || ts.isSetAccessorDeclaration(member)) {
        const name = nameOf(member);
        if (name) result.push({ name, qualifiedName: [...prefix, name].join("."), range: rangeOf(member), children: [] });
      }
    }
    return result;
  };
  const topLevel = [];
  const add = (name, node, children = [], prefix = []) => {
    if (name) topLevel.push({ name, qualifiedName: [...prefix, name].join("."), range: rangeOf(node), children });
  };
  for (const statement of sourceFile.statements) {
    if (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement) || ts.isInterfaceDeclaration(statement) || ts.isEnumDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) {
      const name = nameOf(statement);
      const children = ts.isClassDeclaration(statement) ? childrenOf(statement.members, [name]) : [];
      add(name, statement, children);
    } else if (ts.isVariableStatement(statement)) {
      for (const decl of statement.declarationList.declarations) {
        // VS Code's TypeScript symbol provider spans the whole variable statement,
        // including `export const`, so a selected declaration line is inside the symbol.
        if (ts.isIdentifier(decl.name)) add(decl.name.text, statement, []);
      }
    } else if (ts.isModuleDeclaration(statement) && ts.isIdentifier(statement.name)) {
      const name = statement.name.text;
      const nested = [];
      if (statement.body && ts.isModuleBlock(statement.body)) {
        for (const inner of statement.body.statements) {
          if (ts.isFunctionDeclaration(inner) || ts.isClassDeclaration(inner) || ts.isInterfaceDeclaration(inner) || ts.isTypeAliasDeclaration(inner)) {
            const innerName = nameOf(inner);
            if (innerName) nested.push({ name: innerName, qualifiedName: `${name}.${innerName}`, range: rangeOf(inner), children: ts.isClassDeclaration(inner) ? childrenOf(inner.members, [name, innerName]) : [] });
          }
        }
      }
      add(name, statement, nested);
    }
  }
  return topLevel;
}

function loadExternalSymbols(file) {
  if (!file) return {};
  const absolute = path.resolve(file);
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(absolute, "utf8"));
  } catch (error) {
    throw new Error(`Unable to read symbol index ${absolute}: ${error instanceof Error ? error.message : String(error)}`);
  }
  let index = parsed?.files ?? parsed;
  if (!isRecord(index)) throw new Error("Symbol index must be an object mapping relative file paths to CodeSymbol arrays, or { files: { ... } }.");
  const normalized = {};
  for (const [relative, symbols] of Object.entries(index)) {
    if (!Array.isArray(symbols)) throw new Error(`Symbol index entry "${relative}" must be an array.`);
    normalized[relative.replace(/\\/g, "/").replace(/^\.\//, "")] = symbols;
  }
  return normalized;
}

async function validateAnchors(tour, rootDir, externalSymbols, report) {
  const ts = await tryLoadTypeScript();
  const fileCache = new Map();
  const symbolCache = new Map();
  let locationCount = 0;

  for (const step of tour.steps) {
    for (const location of step.locations) {
      locationCount++;
      const subject = `steps[${step.id}].locations[${location.id}]`;
      const resolved = resolveWorkspaceFile(rootDir, location.file, report, subject);
      if (!resolved) continue;
      let text;
      if (fileCache.has(resolved.absolute)) {
        text = fileCache.get(resolved.absolute);
      } else {
        try {
          text = fs.readFileSync(resolved.absolute, "utf8");
          fileCache.set(resolved.absolute, text);
        } catch {
          report.error("file.unreadable", subject, `Unable to read ${resolved.relative}.`);
          continue;
        }
      }

      const needle = normalizedNeedle(location.text);
      if (!needle) {
        report.error("anchor.empty-text", subject, "at.text contains only whitespace.");
        continue;
      }
      const matches = findWholeFileMatches(text, needle);
      if (matches.length === 0) {
        report.error("anchor.text-not-found", subject, `at.text does not occur in ${resolved.relative} after whitespace normalization.`);
        continue;
      }
      if (matches.length > 1) {
        report.error("anchor.ambiguous-file", subject, `at.text occurs ${matches.length} times in ${resolved.relative}. Choose a longer or more distinctive continuous snippet so it is unique in the whole file.`);
        continue;
      }

      if (!location.symbol) {
        report.note("anchor.file-unique", subject, `${resolved.relative}: unique whole-file match; no symbol scope requested.`);
        continue;
      }

      let symbols;
      let symbolSource = "unavailable";
      if (Object.prototype.hasOwnProperty.call(externalSymbols, resolved.relative)) {
        symbols = externalSymbols[resolved.relative];
        symbolSource = "provided";
      } else if (ts && TS_EXTENSIONS.has(path.extname(resolved.relative).toLowerCase())) {
        if (!symbolCache.has(resolved.absolute)) symbolCache.set(resolved.absolute, extractTypeScriptSymbols(ts, resolved.absolute, text));
        symbols = symbolCache.get(resolved.absolute);
        symbolSource = "typescript";
      }

      if (symbolSource === "unavailable") {
        report.warn("anchor.symbol-unverified", subject, `at.text is unique in ${resolved.relative}, but symbol "${location.symbol}" could not be checked offline. Supply --symbols <index.json> and confirm in VS Code.`);
        continue;
      }
      const ranges = findSymbolRanges(symbols, location.symbol);
      if (ranges.length === 0) {
        report.note("anchor.file-fallback", subject, `${resolved.relative}: symbol "${location.symbol}" was not found by the offline index; CodeGuide will fall back to the unique whole-file match.`);
        continue;
      }
      const lineStarts = computeLineStarts(text);
      const match = matches[0];
      const inside = ranges.some((range) => {
        if (!range?.start || !range?.end) return false;
        const scopeStart = positionToOffset(lineStarts, text.length, range.start);
        const scopeEnd = positionToOffset(lineStarts, text.length, range.end);
        return match.start >= scopeStart && match.end <= scopeEnd;
      });
      if (!inside) {
        report.error("anchor.outside-symbol", subject, `at.text is unique in ${resolved.relative}, but it lies outside symbol "${location.symbol}". CodeGuide searches only inside a found symbol and will mark this location stale.`);
      } else {
        report.note("anchor.symbol-unique", subject, `${resolved.relative}: unique whole-file match is inside symbol "${location.symbol}" (${symbolSource} symbol index).`);
      }
    }
  }
  return locationCount;
}

function parseArgs(argv) {
  const options = { tour: undefined, root: undefined, symbols: undefined, json: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--root") options.root = argv[++i];
    else if (arg === "--symbols") options.symbols = argv[++i];
    else if (arg.startsWith("-")) throw new Error(`Unknown option: ${arg}`);
    else if (options.tour === undefined) options.tour = arg;
    else throw new Error(`Unexpected positional argument: ${arg}`);
  }
  return options;
}

function usage() {
  return `CodeGuide walk validator (v0.1.0)

Usage:
  node scripts/validate-walk.cjs <tour.walk.yaml> [options]

Options:
  --root <dir>       Workspace root used to resolve at.file. Default: directory containing the tour.
  --symbols <file>   Optional JSON map of relative file paths to CodeSymbol[] ranges.
                     For TypeScript/JavaScript, symbols are extracted automatically when the
                     "typescript" package is resolvable from the current working directory.
  --json             Print a machine-readable report.
  -h, --help         Show this help.

Exit code 0 means no errors. Warnings require manual symbol-scope confirmation.
`;
}

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    console.error("Run with --help for usage.");
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    process.stdout.write(usage());
    return;
  }
  if (!options.tour) {
    console.error("Missing tour file. Run with --help for usage.");
    process.exitCode = 2;
    return;
  }

  const report = new Report();
  const tourPath = path.resolve(options.tour);
  const rootDir = path.resolve(options.root ?? path.dirname(tourPath));
  let source;
  try {
    source = fs.readFileSync(tourPath, "utf8");
  } catch (error) {
    report.error("tour.unreadable", tourPath, `Unable to read tour file: ${error instanceof Error ? error.message : String(error)}`);
  }
  let externalSymbols = {};
  try {
    externalSymbols = loadExternalSymbols(options.symbols);
  } catch (error) {
    report.error("symbols.invalid", options.symbols ?? "", error instanceof Error ? error.message : String(error));
  }

  let tour;
  let locationCount = 0;
  if (source !== undefined) {
    tour = parseAndValidate(source, path.basename(tourPath), report);
    if (tour && !report.errors.some((item) => item.code.startsWith("schema.") || item.code.startsWith("yaml."))) {
      locationCount = await validateAnchors(tour, rootDir, externalSymbols, report);
    }
  }
  const ok = report.errors.length === 0;
  const result = {
    ok,
    validator: "codeguide-walk-author/validate-walk",
    codeguideFormat: "schemaVersion 1 / project",
    tourFile: tourPath,
    workspaceRoot: rootDir,
    title: tour?.title,
    tourId: tour?.id,
    stepCount: tour?.steps.length ?? 0,
    locationCount,
    errors: report.errors,
    warnings: report.warnings,
    notes: report.notes
  };

  if (options.json) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } else {
    console.log(`CodeGuide walk validation · ${tourPath}`);
    console.log(`Workspace root: ${rootDir}`);
    if (tour) console.log(`Tour: ${tour.title} (${tour.id}) · ${tour.steps.length} steps · ${locationCount} locations`);
    for (const item of report.errors) console.log(`ERROR [${item.code}] ${item.subject}: ${item.message}`);
    for (const item of report.warnings) console.log(`WARN  [${item.code}] ${item.subject}: ${item.message}`);
    for (const item of report.notes) console.log(`OK    [${item.code}] ${item.subject}: ${item.message}`);
    console.log(`Result: ${ok ? "PASS" : "FAIL"} · ${report.errors.length} error(s), ${report.warnings.length} warning(s), ${report.notes.length} confirmed anchor check(s)`);
  }
  process.exitCode = ok ? 0 : 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exitCode = 1;
});
