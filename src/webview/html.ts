import MarkdownIt from "markdown-it";
import type {
  GuideErrorPayload,
  GuidePayload,
  GuideTourPayload,
  TourCheckBlock,
  TourStep,
  TourVisual,
  TourWhyBlock,
  UnresolvedLocationView
} from "../shared/types";

const markdown = new MarkdownIt({
  html: false,
  breaks: false,
  linkify: false,
  typographer: false
});
// Links and raw HTML remain disabled. Images are rendered only when the extension host
// has authorized the local workspace file and supplied a Webview resource URI.
markdown.disable(["link", "autolink", "linkify", "html_inline", "html_block"]);

interface MarkdownEnvironment {
  images?: Record<string, string>;
}

markdown.renderer.rules.image = (tokens, index, _options, environment) => {
  const token = tokens[index];
  if (!token) return "";
  const source = token.attrGet("src") ?? "";
  const alt = token.content || source;
  const resources = (environment as MarkdownEnvironment | undefined)?.images ?? {};
  const resolved = resources[source];
  if (!resolved) {
    return `<span class="cg-image-unavailable" role="img" aria-label="图片不可用：${escapeHtml(alt)}"><span class="cg-image-unavailable-label">图片不可用</span><span class="cg-image-unavailable-detail">${escapeHtml(alt)}</span></span>`;
  }
  const title = token.attrGet("title");
  return `<img class="cg-markdown-image" src="${escapeHtml(resolved)}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async"${title ? ` title="${escapeHtml(title)}"` : ""}>`;
};

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderMarkdown(source: string, images: Record<string, string> = {}): string {
  return markdown.render(source, { images });
}

export function renderInlineMarkdown(source: string, images: Record<string, string> = {}): string {
  return markdown.renderInline(source, { images });
}

const ICON_ATTRS = 'class="cg-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"';

const ICONS = {
  list: `<svg ${ICON_ATTRS}><path d="M9 6.5h11M9 12h11M9 17.5h11"/><circle cx="4.5" cy="6.5" r=".8" fill="currentColor" stroke="none"/><circle cx="4.5" cy="12" r=".8" fill="currentColor" stroke="none"/><circle cx="4.5" cy="17.5" r=".8" fill="currentColor" stroke="none"/></svg>`,
  more: `<svg ${ICON_ATTRS}><circle cx="5.5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="18.5" cy="12" r="1.2" fill="currentColor" stroke="none"/></svg>`,
  close: `<svg ${ICON_ATTRS}><path d="m6 6 12 12M18 6 6 18"/></svg>`,
  check: `<svg ${ICON_ATTRS}><path d="m5 12.5 4.2 4.2L19 7"/></svg>`,
  arrowRight: `<svg ${ICON_ATTRS}><path d="M4.5 12h14M13 6.5l5.5 5.5-5.5 5.5"/></svg>`,
  arrowLeft: `<svg ${ICON_ATTRS}><path d="M19.5 12h-14M11 6.5 5.5 12l5.5 5.5"/></svg>`,
  chevronDown: `<svg ${ICON_ATTRS}><path d="m6 9 6 6 6-6"/></svg>`,
  tool: `<svg ${ICON_ATTRS}><path d="M14.5 6.5a3.8 3.8 0 0 0 4.9 4.9l-8.3 8.3a2.3 2.3 0 0 1-3.2-3.2z"/><path d="m14.5 6.5.9-.9a3.8 3.8 0 0 1 4.9 4.9l-.9.9"/></svg>`,
  warning: `<svg ${ICON_ATTRS}><path d="M12 3.5 21 19H3z"/><path d="M12 9v4.2"/><circle cx="12" cy="16" r=".8" fill="currentColor" stroke="none"/></svg>`,
  reanchor: `<svg ${ICON_ATTRS}><circle cx="12" cy="12" r="6.5"/><circle cx="12" cy="12" r="2"/><path d="M12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3"/></svg>`
};

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

function fileBadge(filePath: string): string {
  const name = filePath.split("/").pop() ?? filePath;
  if (/\.(ts|tsx)$/i.test(name)) return `<span class="file-badge ts">TS</span>`;
  if (/\.(js|jsx)$/i.test(name)) return `<span class="file-badge js">JS</span>`;
  if (/\.py$/i.test(name)) return `<span class="file-badge py">PY</span>`;
  return `<span class="file-badge generic">◇</span>`;
}

function toneClass(tone: string | undefined, fallback = "neutral"): string {
  return `tone-${tone ?? fallback}`;
}

function renderLocationChip(step: TourStep): string {
  const primary = step.locations.find((location) => location.role === "primary") ?? step.locations[0];
  if (!primary) return "";
  return `<div class="location-chip">${fileBadge(primary.file)}<span class="loc-path">${escapeHtml(primary.file)}</span>${primary.symbol ? `<span class="loc-sep">›</span><span class="loc-symbol">${escapeHtml(primary.symbol)}</span>` : ""}</div>`;
}

function renderVisual(visual: TourVisual): string {
  if (visual.type === "facts") {
    return `<div class="rule-grid" role="list">${visual.items.map((item) => `
      <div class="rule-item ${toneClass(item.tone)}" role="listitem">
        <span class="rule-label">${escapeHtml(item.label)}</span>
        <span class="rule-value">${escapeHtml(item.value)}</span>
      </div>`).join("")}
    </div>`;
  }
  return `<div class="flow-card">
    <div class="flow-caption"><span>${visual.caption ? `<span class="pulse-dot"></span>${escapeHtml(visual.caption)}` : "优先级链路"}</span>${visual.result ? `<code>${escapeHtml(visual.result)}</code>` : ""}</div>
    <div class="flow-chain">${visual.items.map((item, index) => `${index > 0 ? `<span class="flow-arrow" aria-hidden="true">→</span>` : ""}<span class="flow-node ${toneClass(item.tone)}">${escapeHtml(item.label)}</span>`).join("")}</div>
    <div class="flow-scale"><span>低</span><span class="scale-line"></span><span>高 · 后写入者覆盖</span></div>
  </div>`;
}

function renderWhy(why: TourWhyBlock, images: Record<string, string>): string {
  return `<section class="why-card" aria-label="为什么">
    <div class="why-head"><span class="why-icon">?</span><span>${escapeHtml(why.title)}</span></div>
    <div class="md-content why-copy">${renderMarkdown(why.body, images)}</div>
  </section>`;
}

function renderCheck(check: TourCheckBlock, key: string, expanded: Set<string>, images: Record<string, string>): string {
  const open = expanded.has(key);
  return `<section class="check-card ${open ? "open" : ""}" aria-label="检查理解">
    <div class="check-head"><span class="check-spark">✦</span><span>停一下，想一想</span><span class="check-tag">检查理解</span></div>
    <div class="check-question">${renderInlineMarkdown(check.question, images)}</div>
    <button class="reveal-btn ${open ? "open" : ""}" type="button" data-action="toggle-check" aria-expanded="${open}">
      <span class="reveal-label">${open ? "收起答案" : "显示答案"}</span>${ICONS.chevronDown}
    </button>
    <div class="answer md-content ${open ? "visible" : ""}" aria-hidden="${!open}">${renderMarkdown(check.answer, images)}</div>
  </section>`;
}

function renderStale(payload: GuideTourPayload, unresolved: UnresolvedLocationView[]): string {
  if (unresolved.length === 0) return "";
  const step = payload.tour.steps[payload.stepIndex];
  return `<section class="stale-card" role="alert">
    <div class="stale-head"><span class="stale-icon">${ICONS.warning}</span><strong>需要重新定位</strong><span class="stale-count">${unresolved.length} 个位置</span></div>
    <p class="stale-lead">CodeGuide 不会猜测最近行号，也不会高亮错误代码。请在源码编辑器中选择新的代码片段，再重新锚定。</p>
    ${unresolved.map((item) => `<div class="stale-item">
      <div class="stale-id"><span>步骤 <code>${escapeHtml(step?.id ?? "")}</code></span><span>位置 <code>${escapeHtml(item.locationId)}</code></span></div>
      <div class="stale-file">${fileBadge(item.file)}<code>${escapeHtml(item.file)}</code>${item.symbol ? `<span>›</span><code>${escapeHtml(item.symbol)}</code>` : ""}</div>
      <div class="stale-reason">${escapeHtml(item.reason)}</div>
      <pre class="stale-snippet"><code>${escapeHtml(item.originalText)}</code></pre>
      <button class="reanchor-btn" type="button" data-action="reanchor" data-location-id="${escapeHtml(item.locationId)}">${ICONS.reanchor}<span>用当前选区重新定位</span></button>
    </div>`).join("")}
  </section>`;
}

function renderBrand(stateText: string): string {
  return `<div class="brand">
    <span class="brand-logo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 4.5h9l3 3v12H6z"/><path d="m9 12 2 2 4-4"/></svg></span>
    <span class="brand-name">CodeGuide</span>
    <span class="brand-state"><i></i>${escapeHtml(stateText)}</span>
  </div>`;
}

function renderOutline(payload: GuideTourPayload, outlineOpen: boolean): string {
  const { tour, stepIndex, completedStepIds, completed } = payload;
  const completedSet = new Set(completedStepIds);
  const doneCount = completed ? tour.steps.length : tour.steps.filter((step) => completedSet.has(step.id)).length;
  let lastGroup = "";
  let items = "";
  tour.steps.forEach((step, index) => {
    if (step.group !== lastGroup) {
      items += `<div class="outline-group-label">${escapeHtml(step.group)}</div>`;
      lastGroup = step.group;
    }
    const current = index === stepIndex && !completed;
    const done = completed || (completedSet.has(step.id) && !current);
    const stateIcon = done ? ICONS.check : current ? `<span class="current-pulse"></span>` : `<span class="upcoming-dot">○</span>`;
    items += `<button class="outline-item ${current ? "current" : ""} ${done ? "done" : ""}" type="button" data-action="go-step" data-step-index="${index}" ${current ? 'aria-current="step"' : ""}>
      <span class="outline-num">${pad(index + 1)}</span>
      <span class="outline-copy"><span class="outline-item-title">${escapeHtml(step.outlineTitle)}</span><span class="outline-item-kicker">${escapeHtml(step.category ?? step.group)}</span></span>
      <span class="outline-state">${stateIcon}</span>
    </button>`;
  });
  return `<div class="outline-popover ${outlineOpen ? "open" : ""}" id="outlinePopover" role="dialog" aria-label="悬浮大纲" aria-hidden="${!outlineOpen}">
    <div class="outline-head">
      <div class="outline-title-wrap"><span class="outline-glyph">${ICONS.list}</span><div><div class="outline-title">悬浮大纲</div><div class="outline-subtitle">${stepIndex + 1} / ${tour.steps.length} · 已完成 ${doneCount} 步</div></div></div>
      <button class="outline-close" type="button" data-action="outline-close" title="关闭大纲" aria-label="关闭大纲">${ICONS.close}</button>
    </div>
    <div class="outline-list">${items}</div>
    <div class="outline-foot"><span><strong>提示</strong>　点击步骤直接跳转</span><span><kbd>O</kbd> 打开 / 关闭</span></div>
  </div>`;
}

export function renderGuideHtml(payload: GuideTourPayload, expandedChecks: Set<string>, outlineOpen: boolean): string {
  const { tour, stepIndex, completed, unresolved } = payload;
  const step = tour.steps[stepIndex];
  if (!step) return renderErrorHtml({ kind: "error", title: tour.title, fileName: tour.id, issues: [{ file: tour.id, path: "steps", message: "当前步骤不存在，导览可能刚刚被修改。" }] });
  const total = tour.steps.length;
  const checkKey = `${tour.id}:${step.id}`;
  const isLast = stepIndex === total - 1;
  const nextLabel = completed ? "已完成" : isLast ? "完成导览" : "下一步";
  const nextIcon = completed ? ICONS.check : ICONS.arrowRight;
  const dots = tour.steps.map((item, index) => {
    const current = index === stepIndex && !completed;
    const done = completed || (payload.completedStepIds.includes(item.id) && !current);
    return `<button class="footer-dot ${done ? "done" : ""} ${current ? "current" : ""}" type="button" data-action="go-step" data-step-index="${index}" aria-label="第 ${index + 1} 步：${escapeHtml(item.outlineTitle)}" title="${escapeHtml(item.outlineTitle)}"></button>`;
  }).join("");
  const images = payload.images;
  const body = renderMarkdown(step.body, images);
  return `<div class="cg-root" data-step-id="${escapeHtml(step.id)}" data-tour-id="${escapeHtml(tour.id)}">
    <header class="guide-top">
      ${renderBrand(completed ? "已完成" : "导览中")}
      <div class="guide-tools">
        <button class="tool-btn ${outlineOpen ? "active" : ""}" id="outlineToggle" type="button" data-action="outline-toggle" aria-expanded="${outlineOpen}" aria-controls="outlinePopover" title="悬浮大纲 (O)">${ICONS.list}<span class="tool-label">大纲</span></button>
        <button class="tool-btn" type="button" title="CodeGuide" aria-label="CodeGuide">${ICONS.more}</button>
      </div>
    </header>
    <div class="guide-progress">
      <div class="progress-copy"><span class="tour-name"><span class="book-glyph">▤</span><span>正在阅读&nbsp; <strong>${escapeHtml(tour.title)}</strong></span></span><span class="progress-count"><b>${pad(stepIndex + 1)}</b> / ${pad(total)}</span></div>
      <progress class="progress-native" max="${total}" value="${stepIndex + 1}" aria-label="导览进度：第 ${stepIndex + 1} 步，共 ${total} 步"></progress>
    </div>
    <main class="guide-body" id="guideBody" tabindex="-1">
      ${renderStale(payload, unresolved)}
      <div class="step-meta"><span class="step-pill">STEP ${pad(stepIndex + 1)} / ${pad(total)}</span><span class="meta-sep"></span><span class="step-category">${escapeHtml(step.category ?? step.group)}</span></div>
      <h1 class="step-heading">${escapeHtml(step.title)}</h1>
      ${renderLocationChip(step)}
      ${body.trim().length > 0 ? `<div class="md-content lead-content">${body}</div>` : ""}
      ${step.visual ? renderVisual(step.visual) : ""}
      ${step.why ? renderWhy(step.why, images) : ""}
      ${step.check ? renderCheck(step.check, checkKey, expandedChecks, images) : ""}
      ${completed ? `<div class="completion-card" role="status"><span class="completion-check">${ICONS.check}</span><div><strong>导览完成</strong><p>你已经走完《${escapeHtml(tour.title)}》的全部 ${total} 步。可以点击大纲回看任意一步，或停止导览。</p></div></div>` : ""}
    </main>
    <footer class="guide-footer">
      <button class="nav-btn prev" type="button" data-action="previous" ${stepIndex === 0 ? "disabled" : ""}>${ICONS.arrowLeft}<span>上一步</span></button>
      <div class="footer-steps" aria-label="导览步骤">${dots}</div>
      <button class="nav-btn next" type="button" data-action="next" ${completed ? "disabled" : ""}><span>${nextLabel}</span>${nextIcon}</button>
    </footer>
    ${renderOutline(payload, outlineOpen)}
  </div>`;
}

export function renderErrorHtml(payload: GuideErrorPayload): string {
  const issues = payload.issues.map((issue) => {
    const position = issue.line !== undefined ? `:${issue.line}${issue.column !== undefined ? `:${issue.column}` : ""}` : "";
    return `<li class="issue-item"><div class="issue-path"><code>${escapeHtml(issue.path)}</code>${position ? `<span>${escapeHtml(position)}</span>` : ""}</div><div class="issue-message">${escapeHtml(issue.message)}</div></li>`;
  }).join("");
  return `<div class="cg-root error-root">
    <header class="guide-top">${renderBrand("格式有误")}<div class="guide-tools"><span class="error-chip">无法播放</span></div></header>
    <main class="error-body">
      <div class="error-hero"><span class="error-icon">${ICONS.warning}</span><div><div class="error-kicker">导览文件校验失败</div><h1>修正格式后即可继续</h1></div></div>
      <p class="error-lead"><code>${escapeHtml(payload.fileName)}</code> 当前无法播放《${escapeHtml(payload.title)}》。已有阅读进度仍然保留；文件修正并保存后，CodeGuide 会自动恢复当前步骤。</p>
      <div class="error-section-title">发现 ${payload.issues.length} 个问题</div>
      <ul class="issue-list">${issues}</ul>
    </main>
  </div>`;
}

export function renderLoadingHtml(): string {
  return `<div class="cg-root loading-root"><div class="loading-card"><span class="loading-logo">✦</span><span>正在载入 CodeGuide…</span></div></div>`;
}

export function renderPayloadHtml(payload: GuidePayload, expandedChecks: Set<string>, outlineOpen: boolean): string {
  return payload.kind === "error" ? renderErrorHtml(payload) : renderGuideHtml(payload, expandedChecks, outlineOpen);
}

