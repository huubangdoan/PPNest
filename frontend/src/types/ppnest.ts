export type WorkspaceId = "dashboard" | "nesting" | "orders" | "digitizer";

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

export interface OrderTimelineEntry {
  time: string;
  actor: string;
  action: string;
}

export interface OrderItem {
  id: string;
  title: string;
  customer: string;
  fabricType: FabricType;
  fabricWidthCm: number;
  pieceCount: number;
  utilizationPercent: number | null;
  status: OrderStatus;
  updatedAt: string;
  inputJson: NestingInputJson;
  cachedOutput?: NestingOutputJson;
  timeline: OrderTimelineEntry[];
}

export interface SimilarPieceMatch {
  id: string;
  code: string;
  name: string;
  category: string;
  similarityPercent: number;
  areaCm2: number;
  perimeterCm: number;
  boundingBoxCm: string;
  polygon: Point2D[];
}

export interface DigitizedPiece {
  id: string;
  name: string;
  areaCm2: number;
  perimeterCm: number;
  widthCm: number;
  heightCm: number;
  vertexCount: number;
  polygon: Point2D[];
  bboxOnImage: { x: number; y: number; w: number; h: number };
  similarMatches: SimilarPieceMatch[];
}

export interface PatternImageSample {
  id: string;
  title: string;
  description: string;
  imageWidth: number;
  imageHeight: number;
  pieces: DigitizedPiece[];
}
