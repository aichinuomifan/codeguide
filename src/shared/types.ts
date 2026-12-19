export const LOCATION_ROLES = ["primary", "secondary", "warning"] as const;
export type LocationRole = (typeof LOCATION_ROLES)[number];

export const VISUAL_TONES = ["neutral", "blue", "teal", "amber"] as const;
export type VisualTone = (typeof VISUAL_TONES)[number];

export interface TourLocation {
  id: string;
  role: LocationRole;
  label: string;
  file: string;
  symbol?: string;
  text: string;
  note?: string;
}

export interface FactVisualItem {
  label: string;
  value: string;
  tone?: VisualTone;
}

export interface FactsVisual {
  type: "facts";
  items: FactVisualItem[];
}

export interface FlowVisualItem {
  label: string;
  tone?: VisualTone;
}

export interface FlowVisual {
  type: "flow";
  caption?: string;
  result?: string;
  items: FlowVisualItem[];
}

export type TourVisual = FactsVisual | FlowVisual;

export interface TourWhyBlock {
  title: string;
  body: string;
}

export interface TourCheckBlock {
  question: string;
  answer: string;
}

export interface TourStep {
  id: string;
  group: string;
  outlineTitle: string;
  title: string;
  category?: string;
  goal?: string;
  locations: TourLocation[];
  visual?: TourVisual;
  why?: TourWhyBlock;
  check?: TourCheckBlock;
  body: string;
}

export interface TourScope {
  kind: "project";
}

export interface Tour {
  schemaVersion: 1;
  id: string;
  title: string;
  subtitle?: string;
  estimatedMinutes?: number;
  scope: TourScope;
  steps: TourStep[];
}

export interface TourValidationIssue {
  file: string;
  path: string;
  message: string;
  line?: number;
  column?: number;
}

export interface UnresolvedLocationView {
  locationId: string;
  role: LocationRole;
  file: string;
  symbol?: string;
  originalText: string;
  code: "path-outside-workspace" | "file-missing" | "symbol-not-found" | "text-not-found" | "ambiguous";
  reason: string;
}

export interface GuideTourPayload {
  kind: "tour";
  tour: Tour;
  stepIndex: number;
  completedStepIds: string[];
  completed: boolean;
  unresolved: UnresolvedLocationView[];
  images: Record<string, string>;
}

export interface GuideErrorPayload {
  kind: "error";
  title: string;
  fileName: string;
  issues: TourValidationIssue[];
}

export type GuidePayload = GuideTourPayload | GuideErrorPayload;

export type HostToWebviewMessage = {
  type: "render";
  payload: GuidePayload;
};

export type WebviewToHostMessage =
  | { type: "ready" }
  | { type: "next" }
  | { type: "previous" }
  | { type: "goTo"; index: number }
  | { type: "reanchor"; locationId: string };
