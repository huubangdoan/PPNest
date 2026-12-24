import {
  FabricType,
  NestingConfig,
  NestingInputJson,
  NestingOutputJson,
  OrderItem,
  PatternImageSample,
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

export const SAMPLE_NESTING_INPUTS: {
  key: string;
  label: string;
  data: NestingInputJson;
}[] = [
  {
    key: "shirt",
    label: "Áo Sơ Mi Nam (Size M)",
    data: {
      orderCode: "ORD-2026-001",
      fabricWidthCm: 150,
      pieces: [
        {
          id: "P-FRONT",
          name: "Thân trước",
          quantity: 2,
          allowRotate: false,
          polygon: [
            { x: 0, y: 0 },
            { x: 28, y: 0 },
            { x: 30, y: 22 },
            { x: 26, y: 45 },
            { x: 28, y: 72 },
            { x: 0, y: 72 },
          ],
        },
        {
          id: "P-BACK",
          name: "Thân sau",
          quantity: 1,
          allowRotate: false,
          polygon: [
            { x: 0, y: 0 },
            { x: 48, y: 0 },
            { x: 46, y: 24 },
            { x: 44, y: 74 },
            { x: 4, y: 74 },
            { x: 2, y: 24 },
          ],
        },
        {
          id: "P-SLEEVE",
          name: "Tay áo",
          quantity: 2,
          allowRotate: true,
          polygon: [
            { x: 8, y: 0 },
            { x: 28, y: 0 },
            { x: 36, y: 20 },
            { x: 30, y: 60 },
            { x: 6, y: 60 },
            { x: 0, y: 20 },
          ],
        },
        {
          id: "P-COLLAR",
          name: "Cổ áo",
          quantity: 2,
          allowRotate: true,
          polygon: [
            { x: 0, y: 2 },
            { x: 42, y: 0 },
            { x: 44, y: 10 },
            { x: 2, y: 10 },
          ],
        },
        {
          id: "P-POCKET",
          name: "Túi ngực",
          quantity: 2,
          allowRotate: true,
          polygon: [
            { x: 0, y: 0 },
            { x: 14, y: 0 },
            { x: 14, y: 14 },
            { x: 7, y: 17 },
            { x: 0, y: 14 },
          ],
        },
      ],
    },
  },
  {
    key: "trousers",
    label: "Quần Tây Công Sở (Size 31)",
    data: {
      orderCode: "ORD-2026-002",
      fabricWidthCm: 150,
      pieces: [
        {
          id: "T-FRONT",
          name: "Thân trước quần",
          quantity: 2,
          allowRotate: false,
          polygon: [
            { x: 2, y: 0 },
            { x: 29, y: 0 },
            { x: 32, y: 26 },
            { x: 24, y: 98 },
            { x: 6, y: 98 },
            { x: 0, y: 26 },
          ],
        },
        {
          id: "T-BACK",
          name: "Thân sau quần",
          quantity: 2,
          allowRotate: false,
          polygon: [
            { x: 4, y: 0 },
            { x: 34, y: 0 },
            { x: 37, y: 28 },
            { x: 27, y: 100 },
            { x: 6, y: 100 },
            { x: 0, y: 28 },
          ],
        },
        {
          id: "T-WAIST",
          name: "Cạp quần",
          quantity: 2,
          allowRotate: true,
          polygon: [
            { x: 0, y: 0 },
            { x: 46, y: 0 },
            { x: 46, y: 9 },
            { x: 0, y: 9 },
          ],
        },
        {
          id: "T-POCKET",
          name: "Lót túi",
          quantity: 2,
          allowRotate: true,
          polygon: [
            { x: 0, y: 0 },
            { x: 18, y: 0 },
            { x: 18, y: 24 },
            { x: 6, y: 26 },
            { x: 0, y: 18 },
          ],
        },
      ],
    },
  },
  {
    key: "jacket",
    label: "Áo Khoác Denim Wash",
    data: {
      orderCode: "ORD-2026-003",
      fabricWidthCm: 145,
      pieces: [
        {
          id: "J-FRONT",
          name: "Thân trước khoác",
          quantity: 2,
          allowRotate: false,
          polygon: [
            { x: 0, y: 0 },
            { x: 30, y: 0 },
            { x: 32, y: 66 },
            { x: 0, y: 66 },
          ],
        },
        {
          id: "J-BACK",
          name: "Thân sau khoác",
          quantity: 1,
          allowRotate: false,
          polygon: [
            { x: 0, y: 0 },
            { x: 52, y: 0 },
            { x: 50, y: 68 },
            { x: 2, y: 68 },
          ],
        },
        {
          id: "J-SLEEVE",
          name: "Tay áo khoác",
          quantity: 2,
          allowRotate: true,
          polygon: [
            { x: 6, y: 0 },
            { x: 32, y: 0 },
            { x: 38, y: 22 },
            { x: 30, y: 62 },
            { x: 6, y: 62 },
            { x: 0, y: 22 },
          ],
        },
        {
          id: "J-YOKE",
          name: "Cầu vai",
          quantity: 1,
          allowRotate: true,
          polygon: [
            { x: 0, y: 4 },
            { x: 48, y: 4 },
            { x: 50, y: 16 },
            { x: 0, y: 16 },
          ],
        },
      ],
    },
  },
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

function transformPolygon(
  polygon: Point2D[],
  scale: number,
  rotationDeg: number
): Point2D[] {
  const scaled = polygon.map((p) => ({ x: p.x * scale, y: p.y * scale }));
  const bounds = computePolygonBounds(scaled);
  const normalized = scaled.map((p) => ({
    x: p.x - bounds.minX,
    y: p.y - bounds.minY,
  }));

  if (rotationDeg === 90) {
    return normalized.map((p) => ({ x: bounds.height - p.y, y: p.x }));
  }
  if (rotationDeg === 180) {
    return normalized.map((p) => ({
      x: bounds.width - p.x,
      y: bounds.height - p.y,
    }));
  }
  return normalized;
}

function extractPiecePolygonMm(piece: NestingInputJson["pieces"][number]): Point2D[] {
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

export function runMockNesting(
  input: NestingInputJson,
  config: NestingConfig
): NestingOutputJson {
  const scaleFactor = config.fabricType === "wash" ? 1.025 : 1;
  const sheetLengthMm = Math.max(1000, input.L ?? 6000);
  const fabricWidthMm = Math.max(400, input.W ?? 1500);
  const gap = Math.max(1, config.marginCm * 10);
  const stripePitch = config.fabricType === "striped" ? 40 : 0;

  const singleSet: {
    pieceId: string;
    name: string;
    polygon: Point2D[];
    rotation: number;
    width: number;
    height: number;
    areaCm2: number;
    color: string;
  }[] = [];

  input.pieces.forEach((piece) => {
    const count = Math.max(1, Math.min(40, piece.quantity || 1));
    const basePolygon = extractPiecePolygonMm(piece);
    const displayName = piece.name || piece.id;

    for (let i = 0; i < count; i++) {
      let rotation = 0;
      if (config.fabricType !== "one-way" && piece.allowRotate !== false) {
        if (config.fabricType === "striped" || config.fabricType === "textured") {
          rotation = i % 2 === 1 ? 180 : 0;
        } else {
          rotation = i % 2 === 1 ? 90 : 0;
        }
      }

      const poly = transformPolygon(basePolygon, scaleFactor, rotation);
      const b = computePolygonBounds(poly);
      if (b.height > fabricWidthMm - gap * 2 && rotation === 90) {
        const fallbackPoly = transformPolygon(basePolygon, scaleFactor, 0);
        const fb = computePolygonBounds(fallbackPoly);
        singleSet.push({
          pieceId: piece.id,
          name: `${displayName} #${i + 1}`,
          polygon: fallbackPoly,
          rotation: 0,
          width: fb.width,
          height: fb.height,
          areaCm2: Number((computePolygonArea(fallbackPoly) / 100).toFixed(1)),
          color: PIECE_COLORS[0],
        });
      } else {
        singleSet.push({
          pieceId: piece.id,
          name: `${displayName} #${i + 1}`,
          polygon: poly,
          rotation,
          width: b.width,
          height: b.height,
          areaCm2: Number((computePolygonArea(poly) / 100).toFixed(1)),
          color: PIECE_COLORS[0],
        });
      }
    }
  });

  singleSet.sort((a, b) => b.height - a.height);

  const visualPlacements: PlacedPiece[] = [];
  let cursorX = gap;
  let cursorY = gap;
  let columnWidth = 0;
  let setIndex = 0;

  while (setIndex < 40 && visualPlacements.length < 360) {
    let nextCursorX = cursorX;
    let nextCursorY = cursorY;
    let nextColumnWidth = columnWidth;
    const setPlaced: PlacedPiece[] = [];
    let fitsAll = true;

    for (let idx = 0; idx < singleSet.length; idx++) {
      const item = singleSet[idx];
      if (stripePitch > 0) {
        nextCursorY = Math.ceil(nextCursorY / stripePitch) * stripePitch;
      }

      if (nextCursorY + item.height + gap > fabricWidthMm) {
        nextCursorX += nextColumnWidth + gap;
        nextCursorY = gap;
        if (stripePitch > 0) {
          nextCursorY = Math.ceil(nextCursorY / stripePitch) * stripePitch;
        }
        nextColumnWidth = 0;
      }

      if (nextCursorX + item.width + gap > sheetLengthMm) {
        fitsAll = false;
        break;
      }

      const translatedPoly = item.polygon.map((pt) => ({
        x: Number((pt.x + nextCursorX).toFixed(2)),
        y: Number((pt.y + nextCursorY).toFixed(2)),
      }));

      setPlaced.push({
        id: `S${setIndex + 1}-${item.pieceId}-${idx}`,
        pieceId: item.pieceId,
        name: `Bộ ${setIndex + 1} • ${item.name}`,
        x: Number(nextCursorX.toFixed(2)),
        y: Number(nextCursorY.toFixed(2)),
        width: Number(item.width.toFixed(2)),
        height: Number(item.height.toFixed(2)),
        rotation: item.rotation,
        polygon: translatedPoly,
        areaCm2: item.areaCm2,
        color: PIECE_COLORS[setIndex % PIECE_COLORS.length],
      });

      nextCursorY += item.height + gap;
      if (item.width > nextColumnWidth) {
        nextColumnWidth = item.width;
      }
    }

    if (!fitsAll) {
      if (setIndex === 0 && setPlaced.length > 0) {
        visualPlacements.push(...setPlaced);
        cursorX = nextCursorX;
        cursorY = nextCursorY;
        columnWidth = nextColumnWidth;
      }
      break;
    }

    visualPlacements.push(...setPlaced);
    cursorX = nextCursorX;
    cursorY = nextCursorY;
    columnWidth = nextColumnWidth;
    setIndex += 1;
  }

  const totalLengthCm = Number(((cursorX + columnWidth + gap) / 10).toFixed(2));
  const usedAreaCm2 = visualPlacements.reduce((sum, p) => sum + p.areaCm2, 0);
  const sheetAreaCm2 = Math.max(1, (sheetLengthMm / 10) * (fabricWidthMm / 10));
  const utilizationPercent = Number(
    Math.min(98.5, (usedAreaCm2 / sheetAreaCm2) * 100).toFixed(1)
  );

  const threadBoost = Math.max(1, config.threads);
  const simulatedMs = Math.round(
    Math.min(config.timeLimitSec * 1000, 1200 / Math.sqrt(threadBoost) + visualPlacements.length * 12)
  );

  return {
    orderCode: input.orderCode || "PPNEST",
    fabricType: config.fabricType,
    fabricWidthCm: fabricWidthMm / 10,
    totalLengthCm,
    utilizationPercent,
    totalPiecesPlaced: visualPlacements.length,
    executionTimeMs: simulatedMs,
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
    Math.min(99.9, (usedAreaCm2 / sheetAreaCm2) * 100).toFixed(1)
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

export const MOCK_ORDERS: OrderItem[] = [
  {
    id: "ORD-2026-001",
    title: "Áo Sơ Mi Nam Dài Tay",
    customer: "May Mặc Việt Tiến",
    fabricType: "striped",
    fabricWidthCm: 150,
    pieceCount: 9,
    utilizationPercent: 84.6,
    status: "completed",
    updatedAt: "24/12/2026 09:15",
    inputJson: SAMPLE_NESTING_INPUTS[0].data,
    timeline: [
      { time: "09:15", actor: "Minh (Kỹ thuật)", action: "Hoàn tất xếp vải 84.6% trên khổ 150cm" },
      { time: "08:50", actor: "Hệ thống", action: "Nhập JSON rập từ bộ phận CAD" },
    ],
  },
  {
    id: "ORD-2026-002",
    title: "Quần Tây Công Sở Slimfit",
    customer: "An Phước Garment",
    fabricType: "textured",
    fabricWidthCm: 150,
    pieceCount: 8,
    utilizationPercent: 86.2,
    status: "completed",
    updatedAt: "23/12/2026 16:40",
    inputJson: SAMPLE_NESTING_INPUTS[1].data,
    timeline: [
      { time: "16:40", actor: "Minh (Kỹ thuật)", action: "Xuất JSON sơ đồ cắt cho máy cắt tự động" },
      { time: "15:20", actor: "Lan (Đơn hàng)", action: "Tạo đơn hàng mới" },
    ],
  },
  {
    id: "ORD-2026-003",
    title: "Áo Khoác Denim Wash Enzyme",
    customer: "Khu Công Nghiệp Tân Bình",
    fabricType: "wash",
    fabricWidthCm: 145,
    pieceCount: 6,
    utilizationPercent: null,
    status: "pending",
    updatedAt: "23/12/2026 14:10",
    inputJson: SAMPLE_NESTING_INPUTS[2].data,
    timeline: [
      { time: "14:10", actor: "Hùng (Quản lý)", action: "Ghi chú cộng bù co rút wash 2.5%" },
    ],
  },
  {
    id: "ORD-2026-004",
    title: "Váy Nhung 1 Chiều Thu Đông",
    customer: "Ninomaxx",
    fabricType: "one-way",
    fabricWidthCm: 140,
    pieceCount: 9,
    utilizationPercent: null,
    status: "processing",
    updatedAt: "22/12/2026 11:05",
    inputJson: { ...SAMPLE_NESTING_INPUTS[0].data, orderCode: "ORD-2026-004", fabricWidthCm: 140 },
    timeline: [
      { time: "11:05", actor: "Minh (Kỹ thuật)", action: "Đang kiểm tra khóa góc xoay 0° cho vải nhung" },
    ],
  },
];

export const PATTERN_IMAGE_SAMPLES: PatternImageSample[] = [
  {
    id: "IMG-SAMPLE-01",
    title: "Bản chụp rập giấy Áo Sơ Mi (A0)",
    description: "Ảnh chụp bàn số hóa gồm thân trước, thân sau, tay áo và cổ áo",
    imageWidth: 640,
    imageHeight: 400,
    pieces: [
      {
        id: "DIG-01",
        name: "Thân trước sơ mi",
        areaCm2: 1984.5,
        perimeterCm: 198.2,
        widthCm: 30,
        heightCm: 72,
        vertexCount: 6,
        polygon: SAMPLE_NESTING_INPUTS[0].data.pieces[0].polygon ?? [],
        bboxOnImage: { x: 36, y: 36, w: 140, h: 280 },
        similarMatches: [
          {
            id: "LIB-104",
            code: "RP-SM-104",
            name: "Thân trước Sơ mi Regular M",
            category: "Áo sơ mi",
            similarityPercent: 96.4,
            areaCm2: 1962.0,
            perimeterCm: 195.8,
            boundingBoxCm: "29.5 x 71.5",
            polygon: SAMPLE_NESTING_INPUTS[0].data.pieces[0].polygon ?? [],
          },
          {
            id: "LIB-088",
            code: "RP-SM-088",
            name: "Thân trước Sơ mi Slim L",
            category: "Áo sơ mi",
            similarityPercent: 89.1,
            areaCm2: 2110.4,
            perimeterCm: 204.0,
            boundingBoxCm: "31.5 x 74.0",
            polygon: SAMPLE_NESTING_INPUTS[0].data.pieces[0].polygon ?? [],
          },
        ],
      },
      {
        id: "DIG-02",
        name: "Tay áo dài",
        areaCm2: 1580.0,
        perimeterCm: 168.4,
        widthCm: 36,
        heightCm: 60,
        vertexCount: 6,
        polygon: SAMPLE_NESTING_INPUTS[0].data.pieces[2].polygon ?? [],
        bboxOnImage: { x: 215, y: 50, w: 155, h: 245 },
        similarMatches: [
          {
            id: "LIB-211",
            code: "RP-TAY-211",
            name: "Tay áo sơ mi chuẩn M",
            category: "Tay áo",
            similarityPercent: 94.8,
            areaCm2: 1565.0,
            perimeterCm: 166.9,
            boundingBoxCm: "35.5 x 59.5",
            polygon: SAMPLE_NESTING_INPUTS[0].data.pieces[2].polygon ?? [],
          },
          {
            id: "LIB-199",
            code: "RP-TAY-199",
            name: "Tay áo khoác nhẹ",
            category: "Tay áo",
            similarityPercent: 82.3,
            areaCm2: 1712.0,
            perimeterCm: 176.2,
            boundingBoxCm: "38.0 x 62.0",
            polygon: SAMPLE_NESTING_INPUTS[2].data.pieces[2].polygon ?? [],
          },
        ],
      },
      {
        id: "DIG-03",
        name: "Túi ngực vát đáy",
        areaCm2: 217.0,
        perimeterCm: 58.6,
        widthCm: 14,
        heightCm: 17,
        vertexCount: 5,
        polygon: SAMPLE_NESTING_INPUTS[0].data.pieces[4].polygon ?? [],
        bboxOnImage: { x: 420, y: 80, w: 130, h: 150 },
        similarMatches: [
          {
            id: "LIB-305",
            code: "RP-TUI-305",
            name: "Túi ngực tiêu chuẩn 14x17",
            category: "Chi tiết phụ",
            similarityPercent: 98.2,
            areaCm2: 216.5,
            perimeterCm: 58.4,
            boundingBoxCm: "14.0 x 17.0",
            polygon: SAMPLE_NESTING_INPUTS[0].data.pieces[4].polygon ?? [],
          },
        ],
      },
    ],
  },
];
