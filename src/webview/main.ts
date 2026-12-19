import type { GuidePayload, HostToWebviewMessage, WebviewToHostMessage } from "../shared/types";
import { renderLoadingHtml, renderPayloadHtml } from "./html";
import "./style.css";

interface WebviewApi {
  postMessage(message: WebviewToHostMessage): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): WebviewApi;

const vscode = acquireVsCodeApi();
const rootElement = document.getElementById("root");
if (!rootElement) throw new Error("CodeGuide webview root is missing");
const root: HTMLElement = rootElement;

const expandedChecks = new Set<string>();
let payload: GuidePayload | undefined;
let outlineOpen = false;
let navigationLocked = false;

function post(message: WebviewToHostMessage): void {
  vscode.postMessage(message);
}

function render(): void {
  navigationLocked = false;
  root.innerHTML = payload ? renderPayloadHtml(payload, expandedChecks, outlineOpen) : renderLoadingHtml();
  if (payload) document.title = payload.kind === "error" ? "CodeGuide · 格式错误" : `CodeGuide · ${payload.tour.title}`;
}

function setOutline(open: boolean): void {
  outlineOpen = open;
  const popover = root.querySelector<HTMLElement>("#outlinePopover");
  const toggle = root.querySelector<HTMLElement>("#outlineToggle");
  if (popover) {
    popover.classList.toggle("open", open);
    popover.setAttribute("aria-hidden", String(!open));
  }
  if (toggle) {
    toggle.classList.toggle("active", open);
    toggle.setAttribute("aria-expanded", String(open));
  }
  if (open) {
    requestAnimationFrame(() => {
      root.querySelector<HTMLElement>(".outline-item.current")?.scrollIntoView({ block: "nearest" });
    });
  }
}

function toggleCheck(button: HTMLElement): void {
  if (!payload || payload.kind !== "tour") return;
  const card = button.closest<HTMLElement>(".check-card");
  const answer = card?.querySelector<HTMLElement>(".answer");
  if (!card || !answer) return;
  const step = payload.tour.steps[payload.stepIndex];
  if (!step) return;
  const key = `${payload.tour.id}:${step.id}`;
  const open = !answer.classList.contains("visible");
  answer.classList.toggle("visible", open);
  answer.setAttribute("aria-hidden", String(!open));
  card.classList.toggle("open", open);
  button.classList.toggle("open", open);
  button.setAttribute("aria-expanded", String(open));
  const label = button.querySelector<HTMLElement>(".reveal-label");
  if (label) label.textContent = open ? "收起答案" : "显示答案";
  if (open) expandedChecks.add(key);
  else expandedChecks.delete(key);
}

function navigate(message: WebviewToHostMessage): void {
  if (navigationLocked) return;
  navigationLocked = true;
  post(message);
  window.setTimeout(() => { navigationLocked = false; }, 450);
}

root.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-action]") : null;
  if (!target || (target instanceof HTMLButtonElement && target.disabled)) return;
  const action = target.dataset.action;
  switch (action) {
    case "outline-toggle":
      setOutline(!outlineOpen);
      break;
    case "outline-close":
      setOutline(false);
      root.querySelector<HTMLElement>("#outlineToggle")?.focus();
      break;
    case "toggle-check":
      toggleCheck(target);
      break;
    case "go-step": {
      const index = Number(target.dataset.stepIndex);
      if (Number.isInteger(index)) {
        setOutline(false);
        navigate({ type: "goTo", index });
      }
      break;
    }
    case "previous":
      navigate({ type: "previous" });
      break;
    case "next":
      navigate({ type: "next" });
      break;
    case "reanchor": {
      const locationId = target.dataset.locationId;
      if (locationId) {
        target.setAttribute("disabled", "disabled");
        const label = target.querySelector<HTMLElement>("span");
        if (label) label.textContent = "请在上方源码编辑器中选择代码…";
        post({ type: "reanchor", locationId });
        window.setTimeout(() => {
          target.removeAttribute("disabled");
          if (label && label.isConnected) label.textContent = "用当前选区重新定位";
        }, 2600);
      }
      break;
    }
  }
});

window.addEventListener("keydown", (event) => {
  if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
  if (event.key === "Escape") {
    if (outlineOpen) {
      event.preventDefault();
      setOutline(false);
      root.querySelector<HTMLElement>("#outlineToggle")?.focus();
    }
    return;
  }
  if (event.key.toLowerCase() === "o") {
    event.preventDefault();
    setOutline(!outlineOpen);
    return;
  }
  if (outlineOpen || !payload || payload.kind !== "tour") return;
  if (event.key === "ArrowRight") {
    event.preventDefault();
    if (!payload.completed) navigate({ type: "next" });
  } else if (event.key === "ArrowLeft") {
    event.preventDefault();
    if (payload.stepIndex > 0) navigate({ type: "previous" });
  }
});

window.addEventListener("message", (event: MessageEvent<unknown>) => {
  const message = event.data as Partial<HostToWebviewMessage> | null;
  if (!message || message.type !== "render" || !message.payload) return;
  payload = message.payload;
  if (payload.kind === "error") outlineOpen = false;
  render();
});

render();
post({ type: "ready" });
