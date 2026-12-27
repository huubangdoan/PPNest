export type SizeCounts = Record<string, number>;

export type Vertex = [number, number];

export type Direction = "one-way" | "per-set" | "free";

export type PieceAngle = 0 | 180;

export interface OrderPiece {
  id: string;
  size: string;
  quantity: number;
  vertices: Vertex[];
}

export interface OrderData {
  W: number;
  order: SizeCounts;
  pieces: OrderPiece[];
}

export interface MarkerPlacement {
  set_id: number;
  size: string;
  piece_id: string;
  angle: PieceAngle;
  vertices: Vertex[];
  locked?: boolean;
}

export interface Marker {
  marker_id: number;
  counts: SizeCounts;
  spreads: number[];
  placements: MarkerPlacement[];
}

export interface CutPlan {
  name: string;
  markers: Marker[];
  foundAfterSec?: number;
}

export interface PlanSettings {
  mode: "plan" | "marker";
  direction: Direction;
  rotations: Record<string, PieceAngle>;
  setDirections?: Record<string, PieceAngle>;
  maxLayers: number | null;
  maxSets: number | null;
  maxLength: number | null;
  minGapMm: number;
  ratio: SizeCounts | null;
  timeLimitSec: number;
  autoStop?: boolean;
  runUntil?: string | null;
}

export interface PlanSummary {
  efficiency: number;
  markerCount: number;
  fabricMeters: number;
  productCount: number;
}

export interface PlanResult {
  runId?: string;
  settings: PlanSettings;
  plans: CutPlan[];
  recommendedIndex: number;
  elapsedSec: number;
  summary: PlanSummary | null;
  completedAtMs?: number;
}

export interface CutOrderRunSummary {
  runId: string;
  settings: PlanSettings;
  summary: PlanSummary;
  completedAtMs: number;
  elapsedSec: number;
}

export interface CutOrder {
  id: string;
  title: string;
  customer: string;
  folder?: string;
  sortOrder?: number;
  data: OrderData;
  fileOrder?: SizeCounts;
  fileWidth?: number;
  result?: PlanResult | null;
  resultHistory?: PlanResult[];
  markerResult?: PlanResult | null;
  updatedAtMs: number;
}

export interface CutOrderEntry {
  id: string;
  title: string;
  customer: string;
  folder?: string;
  sortOrder?: number;
  width: number;
  order: SizeCounts;
  pieceCount: number;
  settings?: PlanSettings | null;
  summary: PlanSummary | null;
  runs?: CutOrderRunSummary[];
  completedAtMs?: number | null;
  updatedAtMs: number;
}
