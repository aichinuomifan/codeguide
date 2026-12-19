import { parseDocument } from "yaml";
import {
  LOCATION_ROLES,
  VISUAL_TONES,
  type FactsVisual,
  type FlowVisual,
  type LocationRole,
  type Tour,
  type TourCheckBlock,
  type TourLocation,
  type TourStep,
  type TourValidationIssue,
  type TourVisual,
  type TourWhyBlock,
  type VisualTone
} from "../shared/types";

export type TourParseResult =
  | { ok: true; tour: Tour }
  | { ok: false; issues: TourValidationIssue[] };

const TOP_LEVEL_KEYS = [
  "schemaVersion",
  "id",
  "title",
  "subtitle",
  "estimatedMinutes",
  "scope",
  "steps"
] as const;
const STEP_KEYS = [
  "id",
  "group",
  "outlineTitle",
  "title",
  "category",
  "goal",
  "locations",
  "visual",
  "why",
  "check",
  "body"
] as const;
const LOCATION_KEYS = ["id", "role", "label", "at", "note"] as const;
const LOCATION_AT_KEYS = ["file", "symbol", "text"] as const;

type UnknownRecord = Record<string, unknown>;

class ValidationContext {
  readonly issues: TourValidationIssue[] = [];

  constructor(private readonly file: string) {}

  add(path: string, message: string): void {
    this.issues.push({ file: this.file, path: path || "$", message });
  }

  rejectUnknownKeys(value: UnknownRecord, allowed: readonly string[], path: string): void {
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) {
        this.add(path ? `${path}.${key}` : key, `不支持的字段 "${key}"`);
      }
    }
  }
}

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function typeName(value: unknown): string {
  if (value === null) return "null";
  if (Array.isArray(value)) return "数组";
  switch (typeof value) {
    case "string":
      return "字符串";
    case "number":
      return "数字";
    case "boolean":
      return "布尔值";
    case "object":
      return "对象";
    default:
      return typeof value;
  }
}

function readString(
  ctx: ValidationContext,
  obj: UnknownRecord,
  key: string,
  path: string,
  required: boolean,
  allowEmpty = false
): string | undefined {
  const fullPath = path ? `${path}.${key}` : key;
  const value = obj[key];
  if (value === undefined) {
    if (required) ctx.add(fullPath, `缺少必填字段 "${key}"（应为非空字符串）`);
    return undefined;
  }
  if (typeof value !== "string") {
    ctx.add(fullPath, `字段 "${key}" 应为字符串，实际是${typeName(value)}`);
    return undefined;
  }
  if (!allowEmpty && value.trim().length === 0) {
    ctx.add(fullPath, `字段 "${key}" 不能为空`);
    return undefined;
  }
  return value;
}

function readRecord(
  ctx: ValidationContext,
  obj: UnknownRecord,
  key: string,
  path: string
): UnknownRecord | undefined {
  const fullPath = path ? `${path}.${key}` : key;
  const value = obj[key];
  if (value === undefined) {
    ctx.add(fullPath, `缺少必填字段 "${key}"（应为对象）`);
    return undefined;
  }
  if (!isRecord(value)) {
    ctx.add(fullPath, `字段 "${key}" 应为对象，实际是${typeName(value)}`);
    return undefined;
  }
  return value;
}

function readOptionalRecord(
  ctx: ValidationContext,
  obj: UnknownRecord,
  key: string,
  path: string
): UnknownRecord | undefined {
  const value = obj[key];
  if (value === undefined) return undefined;
  if (!isRecord(value)) {
    ctx.add(`${path}.${key}`, `字段 "${key}" 应为对象，实际是${typeName(value)}`);
    return undefined;
  }
  return value;
}

function readTone(
  ctx: ValidationContext,
  obj: UnknownRecord,
  path: string
): VisualTone | undefined {
  const value = readString(ctx, obj, "tone", path, false);
  if (value === undefined) return undefined;
  if (!(VISUAL_TONES as readonly string[]).includes(value)) {
    ctx.add(`${path}.tone`, `未知的 tone "${value}"；允许值：${VISUAL_TONES.join("、")}`);
    return undefined;
  }
  return value as VisualTone;
}

function parseVisual(ctx: ValidationContext, value: UnknownRecord, path: string): TourVisual | undefined {
  const type = readString(ctx, value, "type", path, true);
  if (type === undefined) return undefined;

  if (type === "facts") {
    ctx.rejectUnknownKeys(value, ["type", "items"], path);
    const items = value.items;
    if (!Array.isArray(items)) {
      ctx.add(`${path}.items`, items === undefined ? "缺少必填字段 \"items\"（应为非空数组）" : `字段 "items" 应为数组，实际是${typeName(items)}`);
      return undefined;
    }
    if (items.length === 0) {
      ctx.add(`${path}.items`, "字段 \"items\" 至少需要包含一项");
      return undefined;
    }
    const parsedItems: FactsVisual["items"] = [];
    items.forEach((item, index) => {
      const itemPath = `${path}.items[${index}]`;
      if (!isRecord(item)) {
        ctx.add(itemPath, `列表项应为对象，实际是${typeName(item)}`);
        return;
      }
      ctx.rejectUnknownKeys(item, ["label", "value", "tone"], itemPath);
      const label = readString(ctx, item, "label", itemPath, true);
      const itemValue = readString(ctx, item, "value", itemPath, true);
      const tone = readTone(ctx, item, itemPath);
      if (label !== undefined && itemValue !== undefined) {
        parsedItems.push({ label: label.trim(), value: itemValue.trim(), ...(tone ? { tone } : {}) });
      }
    });
    const visual: FactsVisual = { type: "facts", items: parsedItems };
    return visual;
  }

  if (type === "flow") {
    ctx.rejectUnknownKeys(value, ["type", "caption", "result", "items"], path);
    const caption = readString(ctx, value, "caption", path, false);
    const result = readString(ctx, value, "result", path, false);
    const items = value.items;
    if (!Array.isArray(items)) {
      ctx.add(`${path}.items`, items === undefined ? "缺少必填字段 \"items\"（应为非空数组）" : `字段 "items" 应为数组，实际是${typeName(items)}`);
      return undefined;
    }
    if (items.length === 0) {
      ctx.add(`${path}.items`, "字段 \"items\" 至少需要包含一项");
      return undefined;
    }
    const parsedItems: FlowVisual["items"] = [];
    items.forEach((item, index) => {
      const itemPath = `${path}.items[${index}]`;
      if (!isRecord(item)) {
        ctx.add(itemPath, `列表项应为对象，实际是${typeName(item)}`);
        return;
      }
      ctx.rejectUnknownKeys(item, ["label", "tone"], itemPath);
      const label = readString(ctx, item, "label", itemPath, true);
      const tone = readTone(ctx, item, itemPath);
      if (label !== undefined) {
        parsedItems.push({ label: label.trim(), ...(tone ? { tone } : {}) });
      }
    });
    const visual: FlowVisual = {
      type: "flow",
      items: parsedItems,
      ...(caption !== undefined ? { caption: caption.trim() } : {}),
      ...(result !== undefined ? { result: result.trim() } : {})
    };
    return visual;
  }

  ctx.add(`${path}.type`, `不支持的 visual.type "${type}"；当前仅支持 facts 和 flow`);
  return undefined;
}

function parseWhy(ctx: ValidationContext, value: UnknownRecord, path: string): TourWhyBlock | undefined {
  ctx.rejectUnknownKeys(value, ["title", "body"], path);
  const title = readString(ctx, value, "title", path, true);
  const body = readString(ctx, value, "body", path, true);
  if (title === undefined || body === undefined) return undefined;
  return { title: title.trim(), body };
}

function parseCheck(ctx: ValidationContext, value: UnknownRecord, path: string): TourCheckBlock | undefined {
  ctx.rejectUnknownKeys(value, ["question", "answer"], path);
  const question = readString(ctx, value, "question", path, true);
  const answer = readString(ctx, value, "answer", path, true);
  if (question === undefined || answer === undefined) return undefined;
  return { question, answer };
}

function parseLocation(ctx: ValidationContext, raw: unknown, path: string): TourLocation | undefined {
  if (!isRecord(raw)) {
    ctx.add(path, `位置定义应为对象，实际是${typeName(raw)}`);
    return undefined;
  }
  ctx.rejectUnknownKeys(raw, LOCATION_KEYS, path);

  const id = readString(ctx, raw, "id", path, true);
  const roleRaw = readString(ctx, raw, "role", path, true);
  let role: LocationRole | undefined;
  if (roleRaw !== undefined) {
    if (!(LOCATION_ROLES as readonly string[]).includes(roleRaw)) {
      ctx.add(`${path}.role`, `未知的 role "${roleRaw}"；允许值：${LOCATION_ROLES.join("、")}`);
    } else {
      role = roleRaw as LocationRole;
    }
  }
  const label = readString(ctx, raw, "label", path, true);
  const note = readString(ctx, raw, "note", path, false, true);
  const at = readRecord(ctx, raw, "at", path);

  let file: string | undefined;
  let symbol: string | undefined;
  let text: string | undefined;
  if (at) {
    const atPath = `${path}.at`;
    ctx.rejectUnknownKeys(at, LOCATION_AT_KEYS, atPath);
    const fileValue = readString(ctx, at, "file", atPath, true);
    file = fileValue?.trim();
    symbol = readString(ctx, at, "symbol", atPath, false)?.trim();
    // Preserve the recorded selection exactly. Matching normalizes whitespace.
    text = readString(ctx, at, "text", atPath, true);
  }

  if (id === undefined || role === undefined || label === undefined || file === undefined || text === undefined) {
    return undefined;
  }
  return {
    id: id.trim(),
    role,
    label: label.trim(),
    file,
    ...(symbol ? { symbol } : {}),
    text,
    ...(note !== undefined && note.trim().length > 0 ? { note } : {})
  };
}

function parseStep(ctx: ValidationContext, raw: unknown, index: number, seenStepIds: Map<string, number>): TourStep | undefined {
  const path = `steps[${index}]`;
  if (!isRecord(raw)) {
    ctx.add(path, `步骤应为对象，实际是${typeName(raw)}`);
    return undefined;
  }
  ctx.rejectUnknownKeys(raw, STEP_KEYS, path);

  const id = readString(ctx, raw, "id", path, true)?.trim();
  if (id !== undefined) {
    const firstIndex = seenStepIds.get(id);
    if (firstIndex !== undefined) {
      ctx.add(`${path}.id`, `重复的步骤 ID "${id}"（首次出现在 steps[${firstIndex}]）`);
    } else {
      seenStepIds.set(id, index);
    }
  }
  const title = readString(ctx, raw, "title", path, true)?.trim();
  const group = readString(ctx, raw, "group", path, false)?.trim() ?? "导览步骤";
  const outlineTitle = readString(ctx, raw, "outlineTitle", path, false)?.trim() ?? title ?? "导览步骤";
  const category = readString(ctx, raw, "category", path, false)?.trim();
  const goal = readString(ctx, raw, "goal", path, false)?.trim();
  const body = readString(ctx, raw, "body", path, false, true) ?? "";

  const rawLocations = raw.locations;
  const locations: TourLocation[] = [];
  if (rawLocations === undefined) {
    ctx.add(`${path}.locations`, "缺少必填字段 \"locations\"（应为非空数组）");
  } else if (!Array.isArray(rawLocations)) {
    ctx.add(`${path}.locations`, `字段 "locations" 应为数组，实际是${typeName(rawLocations)}`);
  } else if (rawLocations.length === 0) {
    ctx.add(`${path}.locations`, "步骤至少需要一个位置");
  } else {
    const seenLocationIds = new Map<string, number>();
    rawLocations.forEach((rawLocation, locIndex) => {
      const locPath = `${path}.locations[${locIndex}]`;
      const location = parseLocation(ctx, rawLocation, locPath);
      if (location) {
        const firstLocIndex = seenLocationIds.get(location.id);
        if (firstLocIndex !== undefined) {
          ctx.add(`${locPath}.id`, `同一步骤内出现重复的位置 ID "${location.id}"（首次出现在 locations[${firstLocIndex}]）`);
        } else {
          seenLocationIds.set(location.id, locIndex);
        }
        locations.push(location);
      }
    });
  }

  let visual: TourVisual | undefined;
  const rawVisual = readOptionalRecord(ctx, raw, "visual", path);
  if (rawVisual) visual = parseVisual(ctx, rawVisual, `${path}.visual`);

  let why: TourWhyBlock | undefined;
  const rawWhy = readOptionalRecord(ctx, raw, "why", path);
  if (rawWhy) why = parseWhy(ctx, rawWhy, `${path}.why`);

  let check: TourCheckBlock | undefined;
  const rawCheck = readOptionalRecord(ctx, raw, "check", path);
  if (rawCheck) check = parseCheck(ctx, rawCheck, `${path}.check`);

  if (id === undefined || title === undefined) return undefined;
  return {
    id,
    group,
    outlineTitle,
    title,
    ...(category ? { category } : {}),
    ...(goal ? { goal } : {}),
    locations,
    ...(visual ? { visual } : {}),
    ...(why ? { why } : {}),
    ...(check ? { check } : {}),
    body
  };
}

function validateTour(raw: unknown, fileName: string): TourParseResult {
  const ctx = new ValidationContext(fileName);
  if (!isRecord(raw)) {
    ctx.add("$", `导览根节点应为对象，实际是${typeName(raw)}`);
    return { ok: false, issues: ctx.issues };
  }
  ctx.rejectUnknownKeys(raw, TOP_LEVEL_KEYS, "");

  const version = raw.schemaVersion;
  if (version === undefined) {
    ctx.add("schemaVersion", "缺少必填字段 \"schemaVersion\"；当前格式版本为 1");
  } else if (version !== 1) {
    ctx.add("schemaVersion", `不兼容的导览格式版本 ${JSON.stringify(version)}；当前仅支持 schemaVersion: 1`);
  }

  const id = readString(ctx, raw, "id", "", true)?.trim();
  const title = readString(ctx, raw, "title", "", true)?.trim();
  const subtitle = readString(ctx, raw, "subtitle", "", false, true)?.trim();
  const estimatedMinutesRaw = raw.estimatedMinutes;
  let estimatedMinutes: number | undefined;
  if (estimatedMinutesRaw !== undefined) {
    if (typeof estimatedMinutesRaw !== "number" || !Number.isFinite(estimatedMinutesRaw) || estimatedMinutesRaw <= 0) {
      ctx.add("estimatedMinutes", `字段 "estimatedMinutes" 应为大于 0 的数字，实际是${typeName(estimatedMinutesRaw)}`);
    } else {
      estimatedMinutes = estimatedMinutesRaw;
    }
  }

  let scopeKind: "project" | undefined;
  const scope = readRecord(ctx, raw, "scope", "");
  if (scope) {
    ctx.rejectUnknownKeys(scope, ["kind"], "scope");
    const kind = readString(ctx, scope, "kind", "scope", true)?.trim();
    if (kind !== undefined) {
      if (kind !== "project") {
        ctx.add("scope.kind", `不支持的导览范围 kind "${kind}"；第一版仅支持 project`);
      } else {
        scopeKind = "project";
      }
    }
  }

  const steps: TourStep[] = [];
  const rawSteps = raw.steps;
  if (rawSteps === undefined) {
    ctx.add("steps", "缺少必填字段 \"steps\"（应为非空数组）");
  } else if (!Array.isArray(rawSteps)) {
    ctx.add("steps", `字段 "steps" 应为数组，实际是${typeName(rawSteps)}`);
  } else if (rawSteps.length === 0) {
    ctx.add("steps", "导览至少需要包含一个步骤");
  } else {
    const seenStepIds = new Map<string, number>();
    rawSteps.forEach((rawStep, index) => {
      const step = parseStep(ctx, rawStep, index, seenStepIds);
      if (step) steps.push(step);
    });
  }

  if (ctx.issues.length > 0 || id === undefined || title === undefined || scopeKind === undefined) {
    return { ok: false, issues: ctx.issues };
  }
  const tour: Tour = {
    schemaVersion: 1,
    id,
    title,
    ...(subtitle ? { subtitle } : {}),
    ...(estimatedMinutes !== undefined ? { estimatedMinutes } : {}),
    scope: { kind: scopeKind },
    steps
  };
  return { ok: true, tour };
}

/**
 * Parses and validates one tour document. This function never throws for bad user input.
 */
export function parseTourYaml(source: string, fileName = "<tour>"): TourParseResult {
  try {
    const document = parseDocument(source, {
      prettyErrors: true,
      strict: true,
      uniqueKeys: true
    });
    if (document.errors.length > 0) {
      const issues: TourValidationIssue[] = document.errors.map((error) => {
        const position = error.linePos?.[0];
        return {
          file: fileName,
          path: "$",
          message: `YAML 语法错误：${error.message.split("\n")[0]}`,
          ...(position ? { line: position.line, column: position.col } : {})
        };
      });
      return { ok: false, issues };
    }
    const raw: unknown = document.toJS({ maxAliasCount: 100 });
    return validateTour(raw, fileName);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      issues: [{ file: fileName, path: "$", message: `无法解析导览：${message}` }]
    };
  }
}

export function formatValidationIssue(issue: TourValidationIssue): string {
  const position = issue.line !== undefined
    ? `:${issue.line}${issue.column !== undefined ? `:${issue.column}` : ""}`
    : "";
  return `${issue.file}${position} · ${issue.path} · ${issue.message}`;
}

export function isWalkthroughFileName(fileName: string): boolean {
  return /\.walk\.ya?ml$/i.test(fileName.replace(/\\/g, "/"));
}
