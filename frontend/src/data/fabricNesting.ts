import {
  FabricType,
  NestingConfig,
  NestingInputJson,
  NestingOutputJson,
  PlacedPiece,
  Point2D,
} from "../types/ppnest";

export const FABRIC_TYPE_OPTIONS: {
  value: FabricType;
  label: string;
  ruleNote: string;
}[] = [
  {
    value: "one-way",
    label: "Vải 1 chiều",
    ruleNote: "Khóa hướng 0° theo chiều tuyết/hoa văn",
  },
  {
    value: "striped",
    label: "Vải sọc",
    ruleNote: "Canh bước sọc theo trục Y, giới hạn xoay 0°/180°",
  },
  {
    value: "textured",
    label: "Vải vân",
    ruleNote: "Cho phép xoay 0°/180° giữ đồng bộ thớ vân",
  },
  {
    value: "wash",
    label: "Vải dùng cho wash",
    ruleNote: "Cộng bù co rút +2.5% kích thước & biên an toàn",
  },
];

const PIECE_COLORS = [
  "#2563EB",
  "#0D9488",
  "#D97706",
  "#7C3AED",
  "#DB2777",
  "#059669",
  "#4F46E5",
  "#EA580C",
  "#0284C7",
  "#65A30D",
  "#E11D48",
  "#9333EA",
  "#0891B2",
  "#CA8A04",
  "#16A34A",
  "#C026D3",
];

function computePolygonBounds(polygon: Point2D[]): {
  minX: number;
  minY: number;
  width: number;
  height: number;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const pt of polygon) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }

  return {
    minX,
    minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

function computePolygonArea(polygon: Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < polygon.length; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % polygon.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) / 2;
}

function extractPiecePolygonMm(
  piece: NestingInputJson["pieces"][number]
): Point2D[] {
  if (Array.isArray(piece.vertices) && piece.vertices.length >= 3) {
    return piece.vertices.map(([x, y]) => ({ x, y }));
  }
  if (typeof piece.radius === "number" && piece.radius > 0) {
    const pts: Point2D[] = [];
    const steps = 24;
    for (let i = 0; i < steps; i++) {
      const angle = (2 * Math.PI * i) / steps;
      pts.push({
        x: piece.radius + piece.radius * Math.cos(angle),
        y: piece.radius + piece.radius * Math.sin(angle),
      });
    }
    return pts;
  }
  if (Array.isArray(piece.polygon) && piece.polygon.length >= 3) {
    return piece.polygon.map((p) => ({ x: p.x * 10, y: p.y * 10 }));
  }
  return [
    { x: 0, y: 0 },
    { x: 100, y: 0 },
    { x: 100, y: 100 },
    { x: 0, y: 100 },
  ];
}

export function toSolverJson(input: NestingInputJson): string {
  const pieces = input.pieces.map((piece) => {
    if (piece.vertices || piece.radius || !piece.polygon) return piece;
    const { polygon: _polygonCm, ...rest } = piece;
    return {
      ...rest,
      vertices: extractPiecePolygonMm(piece).map(({ x, y }) => [x, y]),
    };
  });
  return JSON.stringify({ ...input, pieces });
}

interface RustPlacementEntry {
  set_id: number;
  piece_id: string;
  vertices?: [number, number][];
  center?: [number, number];
}

export function buildOutputFromRustPlacements(
  input: NestingInputJson,
  config: NestingConfig,
  rawPlacements: RustPlacementEntry[],
  elapsedMs: number
): NestingOutputJson {
  const sheetLengthMm = Math.max(1000, input.L ?? 6000);
  const fabricWidthMm = Math.max(400, input.W ?? 1500);

  const pieceMetaMap = new Map<
    string,
    { color: string; radius?: number; name: string }
  >();
  input.pieces.forEach((p, idx) => {
    pieceMetaMap.set(p.id, {
      color: PIECE_COLORS[idx % PIECE_COLORS.length],
      radius: p.radius,
      name: p.name || p.id,
    });
  });

  let maxX = 0;
  const visualPlacements: PlacedPiece[] = rawPlacements.map((entry, idx) => {
    const meta = pieceMetaMap.get(entry.piece_id) ?? {
      color: PIECE_COLORS[idx % PIECE_COLORS.length],
      name: entry.piece_id,
    };

    let polygon: Point2D[] = [];
    if (Array.isArray(entry.vertices) && entry.vertices.length >= 3) {
      polygon = entry.vertices.map(([x, y]) => ({ x, y }));
    } else if (Array.isArray(entry.center) && typeof meta.radius === "number") {
      const [cx, cy] = entry.center;
      const r = meta.radius;
      for (let i = 0; i < 24; i++) {
        const a = (2 * Math.PI * i) / 24;
        polygon.push({
          x: cx + r * Math.cos(a),
          y: cy + r * Math.sin(a),
        });
      }
    }

    const bounds =
      polygon.length > 0
        ? computePolygonBounds(polygon)
        : { minX: 0, minY: 0, width: 10, height: 10 };
    const areaCm2 =
      polygon.length >= 3
        ? Number((computePolygonArea(polygon) / 100).toFixed(1))
        : 0;

    if (bounds.minX + bounds.width > maxX) {
      maxX = bounds.minX + bounds.width;
    }

    const setIdx = Math.max(0, (entry.set_id || 1) - 1);
    const setColor = PIECE_COLORS[setIdx % PIECE_COLORS.length];

    return {
      id: `R-${entry.set_id}-${entry.piece_id}-${idx}`,
      pieceId: entry.piece_id,
      name: `Bộ ${entry.set_id} • ${meta.name}`,
      x: Number(bounds.minX.toFixed(2)),
      y: Number(bounds.minY.toFixed(2)),
      width: Number(bounds.width.toFixed(2)),
      height: Number(bounds.height.toFixed(2)),
      rotation: 0,
      polygon,
      areaCm2,
      color: setColor,
    };
  });

  const usedAreaCm2 = visualPlacements.reduce((sum, p) => sum + p.areaCm2, 0);
  const sheetAreaCm2 = Math.max(1, (sheetLengthMm / 10) * (fabricWidthMm / 10));
  const utilizationPercent = Number(
    Math.min(99.99, (usedAreaCm2 / sheetAreaCm2) * 100).toFixed(2)
  );

  return {
    orderCode: input.orderCode || "PPNEST",
    fabricType: config.fabricType,
    fabricWidthCm: fabricWidthMm / 10,
    totalLengthCm: Number((maxX / 10).toFixed(2)),
    utilizationPercent,
    totalPiecesPlaced: visualPlacements.length,
    executionTimeMs: Math.round(elapsedMs),
    threadsUsed: config.threads,
    placements: visualPlacements.map((p) => ({
      id: p.id,
      pieceId: p.pieceId,
      name: p.name,
      x: p.x,
      y: p.y,
      rotation: p.rotation,
      polygon: p.polygon,
    })),
    visualPlacements,
  };
}
