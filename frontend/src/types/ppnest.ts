import { CutOrderEntry } from "./cutting";

export type WorkspaceId =
  "dashboard" | "cutting" | "nesting" | "orders" | "digitizer";

export type FabricType = "one-way" | "striped" | "textured" | "wash";

export interface Point2D {
  x: number;
  y: number;
}

export interface PatternPieceInput {
  id: string;
  name?: string;
  quantity: number;
  polygon?: Point2D[];
  vertices?: [number, number][];
  radius?: number;
  allowRotate?: boolean;
}

export interface NestingInputJson {
  orderCode?: string;
  L?: number;
  W?: number;
  fabricWidthCm?: number;
  pieces: PatternPieceInput[];
}

export interface NestingConfig {
  timeLimitSec: number;
  threads: number;
  fabricType: FabricType;
  fabricWidthCm: number;
  marginCm: number;
}

export interface PlacedPiece {
  id: string;
  pieceId: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  polygon: Point2D[];
  areaCm2: number;
  color: string;
}

export interface NestingOutputJson {
  orderCode: string;
  fabricType: FabricType;
  fabricWidthCm: number;
  totalLengthCm: number;
  utilizationPercent: number;
  totalPiecesPlaced: number;
  executionTimeMs: number;
  threadsUsed: number;
  placements: {
    id: string;
    pieceId: string;
    name: string;
    x: number;
    y: number;
    rotation: number;
    polygon: Point2D[];
  }[];
  visualPlacements: PlacedPiece[];
}

export type OrderStatus = "pending" | "processing" | "completed";

export interface OrderNote {
  timeMs: number;
  actor: string;
  action: string;
}

export interface OrderFile {
  name: string;
  sourcePath: string | null;
  patternCount: number | null;
  updatedAtMs: number;
  input: NestingInputJson | null;
  output: NestingOutputJson | null;
}

export interface OrderItem {
  id: string;
  title: string;
  customer: string;
  fabricType?: FabricType;
  files: OrderFile[];
  notes: OrderNote[];
  cutting?: CutOrderEntry;
}
