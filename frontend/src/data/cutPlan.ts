import {
  CutPlan,
  Marker,
  MarkerPlacement,
  OrderData,
  PlanSettings,
  PlanSummary,
  SizeCounts,
} from "../types/cutting";
import { areaOf, boundsOf, polygonsOverlap, TOLERANCE_MM } from "./cutGeometry";

const SIZE_SEQUENCE = ["XS", "S", "M", "L", "XL", "XXL"];

export const DIRECTION_OPTIONS = [
  { value: "one-way", label: "Tất cả 1 chiều" },
  { value: "per-set", label: "Mỗi bộ 1 chiều" },
  { value: "free", label: "Tự do (0° hoặc 180°)" },
] as const;

export const DEFAULT_SETTINGS: PlanSettings = {
  mode: "plan",
  direction: "per-set",
  rotations: {},
  setDirections: {},
  maxLayers: null,
  maxSets: null,
  maxLength: null,
  ratio: null,
  timeLimitSec: 60,
  runUntil: null,
};

export interface SetSlot {
  setId: number;
  label: string;
}

const MAX_DISPLAYED_SET_SLOTS = 24;
const DEFAULT_PLAN_SET_SLOTS = 6;
const RUN_UNTIL_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function normalizeSettings(
  raw?: Partial<PlanSettings> | null
): PlanSettings {
  const timeValue = Number(raw?.timeLimitSec);
  const timeLimitSec =
    Number.isFinite(timeValue) && timeValue >= 1
      ? Math.round(timeValue)
      : DEFAULT_SETTINGS.timeLimitSec;
  const runUntil =
    typeof raw?.runUntil === "string" && RUN_UNTIL_PATTERN.test(raw.runUntil)
      ? raw.runUntil
      : null;
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    rotations: { ...(raw?.rotations ?? {}) },
    setDirections: { ...(raw?.setDirections ?? {}) },
    timeLimitSec,
    runUntil,
  };
}

export function resolveRunUntilMs(
  runUntil: string | null | undefined,
  nowMs = Date.now()
): number | null {
  if (!runUntil) return null;
  const match = RUN_UNTIL_PATTERN.exec(runUntil.trim());
  if (!match) return null;
  const target = new Date(nowMs);
  target.setHours(Number(match[1]), Number(match[2]), 0, 0);
  if (target.getTime() <= nowMs) {
    target.setDate(target.getDate() + 1);
  }
  return target.getTime();
}

export function computePerFileTimeSec(
  deadlineMs: number,
  remainingFiles: number,
  nowMs = Date.now()
): number {
  const remainingSec = Math.floor((deadlineMs - nowMs) / 1000);
  if (remainingSec <= 0 || remainingFiles <= 0) return 0;
  return Math.max(1, Math.floor(remainingSec / remainingFiles));
}

export function formatDurationVi(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = seconds % 60;
  if (hours > 0) {
    return minutes > 0 ? `${hours} giờ ${minutes} phút` : `${hours} giờ`;
  }
  if (minutes > 0) {
    return secs > 0 ? `${minutes} phút ${secs} giây` : `${minutes} phút`;
  }
  return `${secs} giây`;
}

export function listSetSlots(
  data: OrderData,
  settings: PlanSettings,
  extraCount = 0
): SetSlot[] {
  const sizes = orderedSizes(data.order);
  const ratioSum = settings.ratio
    ? sumOf(sizes.map((size) => settings.ratio?.[size] ?? 0))
    : 0;
  if (settings.mode === "marker" && settings.ratio && ratioSum > 0) {
    const slots: SetSlot[] = [];
    let setId = 0;
    for (const size of sizes) {
      const count = settings.ratio[size] ?? 0;
      for (let copy = 0; copy < count; copy++) {
        setId += 1;
        slots.push({ setId, label: `Bộ ${setId} (Cỡ ${size})` });
      }
    }
    return slots;
  }
  const highestConfigured = Math.max(
    0,
    ...Object.keys(settings.setDirections ?? {}).map((key) => Number(key) || 0)
  );
  const totalOrderSets = Math.max(1, sumOf(Object.values(data.order)));
  const maxAllowed = Math.min(
    MAX_DISPLAYED_SET_SLOTS,
    settings.maxSets ?? totalOrderSets
  );
  const baseCount =
    settings.maxSets ??
    Math.min(DEFAULT_PLAN_SET_SLOTS, totalOrderSets) + extraCount;
  const count = Math.min(
    Math.max(1, maxAllowed),
    Math.max(baseCount, highestConfigured, 1)
  );
  return Array.from({ length: count }, (_, index) => {
    const setId = index + 1;
    return { setId, label: `Bộ ${setId}` };
  });
}

export interface MarkerFigures {
  lengthMm: number;
  areaBySize: SizeCounts;
  area: number;
  efficiency: number;
  layers: number;
  setCount: number;
}

export interface PlanFigures {
  markers: MarkerFigures[];
  markerCount: number;
  spreadCount: number;
  fabricMeters: number;
  wasteMeters: number;
  efficiency: number;
  productCount: number;
  produced: SizeCounts;
  averageUse: number;
  useBySize: SizeCounts;
  largestSpread: number;
  largestSetCount: number;
  longestMarkerMm: number;
}

export interface MarkerIssue {
  kind: "overlap" | "outside" | "missing" | "too-long";
  message: string;
  placementIndexes: number[];
}

export function sortSizes(sizes: string[]): string[] {
  const rank = (size: string) => {
    const index = SIZE_SEQUENCE.indexOf(size);
    return index < 0 ? SIZE_SEQUENCE.length : index;
  };
  return [...sizes].sort(
    (a, b) => rank(a) - rank(b) || a.localeCompare(b, "en", { numeric: true })
  );
}

export function orderedSizes(order: SizeCounts): string[] {
  return sortSizes(Object.keys(order).filter((size) => order[size] > 0));
}

export function sumOf(values: number[]): number {
  return values.reduce((sum, value) => sum + value, 0);
}

export function formatNumber(value: number, digits = 0): string {
  return value.toLocaleString("en-US", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function markerFabricMeters({ lengthMm, layers }: MarkerFigures) {
  return (lengthMm * layers) / 1000;
}

export function measureMarker(marker: Marker, width: number): MarkerFigures {
  const areaBySize: SizeCounts = {};
  let lengthMm = 0;
  for (const placement of marker.placements) {
    areaBySize[placement.size] =
      (areaBySize[placement.size] ?? 0) + areaOf(placement.vertices);
    lengthMm = Math.max(lengthMm, boundsOf(placement.vertices).maxX);
  }
  const area = sumOf(Object.values(areaBySize));
  return {
    lengthMm,
    areaBySize,
    area,
    efficiency: lengthMm > 0 ? (area / (lengthMm * width)) * 100 : 0,
    layers: sumOf(marker.spreads),
    setCount: sumOf(Object.values(marker.counts)),
  };
}

export function measurePlan(plan: CutPlan, width: number): PlanFigures {
  const markers = plan.markers.map((marker) => measureMarker(marker, width));
  const produced: SizeCounts = {};
  const fabricBySize: SizeCounts = {};
  let fabricMm = 0;
  let usedArea = 0;
  plan.markers.forEach((marker, index) => {
    const { layers, lengthMm, area, areaBySize } = markers[index];
    fabricMm += lengthMm * layers;
    usedArea += area * layers;
    for (const [size, count] of Object.entries(marker.counts)) {
      if (count === 0) continue;
      produced[size] = (produced[size] ?? 0) + count * layers;
      fabricBySize[size] =
        (fabricBySize[size] ?? 0) +
        (lengthMm * layers * (areaBySize[size] ?? 0)) / area;
    }
  });
  const productCount = sumOf(Object.values(produced));
  return {
    markers,
    markerCount: plan.markers.length,
    spreadCount: sumOf(plan.markers.map((marker) => marker.spreads.length)),
    fabricMeters: fabricMm / 1000,
    wasteMeters: (fabricMm - usedArea / width) / 1000,
    efficiency: fabricMm > 0 ? (usedArea / (fabricMm * width)) * 100 : 0,
    productCount,
    produced,
    averageUse: productCount > 0 ? fabricMm / 1000 / productCount : 0,
    useBySize: Object.fromEntries(
      Object.keys(produced).map((size) => [
        size,
        fabricBySize[size] / 1000 / produced[size],
      ])
    ),
    largestSpread: Math.max(
      0,
      ...plan.markers.flatMap((marker) => marker.spreads)
    ),
    largestSetCount: Math.max(0, ...markers.map((marker) => marker.setCount)),
    longestMarkerMm: Math.max(0, ...markers.map((marker) => marker.lengthMm)),
  };
}

export function summarizePlan(figures: PlanFigures): PlanSummary {
  return {
    efficiency: figures.efficiency,
    markerCount: figures.markerCount,
    fabricMeters: figures.fabricMeters,
    productCount: figures.productCount,
  };
}

function placementsBySet(marker: Marker): Map<number, MarkerPlacement[]> {
  const sets = new Map<number, MarkerPlacement[]>();
  for (const placement of marker.placements) {
    const known = sets.get(placement.set_id);
    if (known) known.push(placement);
    else sets.set(placement.set_id, [placement]);
  }
  return sets;
}

export function findMissingPieces(
  placements: MarkerPlacement[],
  data: OrderData,
  size: string
): string[] {
  const missing: string[] = [];
  const wanted = new Map<string, number>();
  for (const piece of data.pieces) {
    if (piece.size !== size) continue;
    wanted.set(piece.id, (wanted.get(piece.id) ?? 0) + piece.quantity);
  }
  for (const [pieceId, quantity] of wanted) {
    const placed = placements.filter((p) => p.piece_id === pieceId).length;
    for (let count = placed; count < quantity; count++) missing.push(pieceId);
  }
  return missing;
}

export function inspectMarker(
  marker: Marker,
  data: OrderData,
  maxLength: number | null
): MarkerIssue[] {
  const issues: MarkerIssue[] = [];
  const { placements } = marker;
  const bounds = placements.map((placement) => boundsOf(placement.vertices));
  for (const [setId, pieces] of placementsBySet(marker)) {
    const missing = findMissingPieces(pieces, data, pieces[0].size);
    if (missing.length === 0) continue;
    issues.push({
      kind: "missing",
      message: `Bộ ${setId} cỡ ${pieces[0].size} thiếu ${missing.join(", ")}`,
      placementIndexes: [],
    });
  }
  placements.forEach((placement, index) => {
    const { minX, minY, maxY } = bounds[index];
    const outside =
      minX < -TOLERANCE_MM ||
      minY < -TOLERANCE_MM ||
      maxY > data.W + TOLERANCE_MM;
    if (outside) {
      issues.push({
        kind: "outside",
        message: `${placement.piece_id} cỡ ${placement.size} nằm ngoài khổ vải`,
        placementIndexes: [index],
      });
    }
    for (let other = index + 1; other < placements.length; other++) {
      if (polygonsOverlap(placement.vertices, placements[other].vertices)) {
        issues.push({
          kind: "overlap",
          message: `${placement.piece_id} cỡ ${placement.size} chồng lên ${placements[other].piece_id} cỡ ${placements[other].size}`,
          placementIndexes: [index, other],
        });
      }
    }
  });
  const length = Math.max(0, ...bounds.map((bound) => bound.maxX));
  if (maxLength !== null && length > maxLength + TOLERANCE_MM) {
    issues.push({
      kind: "too-long",
      message: `Sơ đồ dài ${formatNumber(length)} mm, vượt chiều dài bàn cắt ${formatNumber(maxLength)} mm`,
      placementIndexes: [],
    });
  }
  return issues;
}

export function inspectPlan(
  plan: CutPlan,
  data: OrderData,
  settings: PlanSettings
): string[] {
  const issues = plan.markers.flatMap((marker) => {
    const setCount = sumOf(Object.values(marker.counts));
    const messages = inspectMarker(marker, data, settings.maxLength).map(
      (issue) => issue.message
    );
    if (settings.maxSets !== null && setCount > settings.maxSets) {
      messages.push(`có ${setCount} bộ, vượt giới hạn ${settings.maxSets}`);
    }
    const highest = Math.max(...marker.spreads);
    if (settings.maxLayers !== null && highest > settings.maxLayers) {
      messages.push(
        `có bàn ${highest} lớp, vượt giới hạn ${settings.maxLayers}`
      );
    }
    return messages.map((message) => `Sơ đồ ${marker.marker_id}: ${message}`);
  });
  if (settings.mode === "marker") return issues;
  const { produced } = measurePlan(plan, data.W);
  for (const size of sortSizes([
    ...new Set([...Object.keys(data.order), ...Object.keys(produced)]),
  ])) {
    const made = produced[size] ?? 0;
    const wanted = data.order[size] ?? 0;
    if (made !== wanted) {
      issues.push(`Cỡ ${size} cắt được ${made}, đơn đặt ${wanted}`);
    }
  }
  return issues;
}

export function toResultFile(plan: CutPlan) {
  return {
    markers: plan.markers.map(({ marker_id, spreads }) => ({
      marker_id,
      spreads,
    })),
    placements: plan.markers.flatMap(({ marker_id, placements }) =>
      placements.map(({ set_id, size, piece_id, vertices }) => ({
        marker_id,
        set_id,
        size,
        piece_id,
        vertices,
      }))
    ),
  };
}

export function parseOrderData(text: string): OrderData {
  let parsed: Partial<OrderData> | null;
  try {
    parsed = JSON.parse(text) as Partial<OrderData> | null;
  } catch {
    throw new Error("Tệp không phải JSON hợp lệ");
  }
  if (!parsed || typeof parsed !== "object")
    throw new Error("Tệp không có dữ liệu đơn hàng");
  const { W, order, pieces } = parsed;
  if (typeof W !== "number" || W <= 0) throw new Error("Thiếu khổ vải W");
  if (!order || typeof order !== "object")
    throw new Error("Thiếu số lượng đơn hàng (order)");
  if (!Array.isArray(pieces) || pieces.length === 0)
    throw new Error("Thiếu bộ rập (pieces)");
  const broken = pieces.find(
    (piece) =>
      typeof piece.id !== "string" ||
      typeof piece.size !== "string" ||
      !Number.isInteger(piece.quantity) ||
      piece.quantity < 1 ||
      !Array.isArray(piece.vertices) ||
      piece.vertices.length < 3
  );
  if (broken)
    throw new Error(
      `Chi tiết ${String(broken.id)} thiếu cỡ, số lượng hoặc tọa độ`
    );
  for (const [size, count] of Object.entries(order)) {
    if (!Number.isInteger(count) || count < 0) {
      throw new Error(`Số lượng cỡ ${size} phải là số nguyên không âm`);
    }
  }
  const sizes = orderedSizes(order);
  if (sizes.length === 0) throw new Error("Đơn hàng không có sản phẩm nào");
  const withoutPattern = sizes.filter(
    (size) => !pieces.some((piece) => piece.size === size)
  );
  if (withoutPattern.length > 0) {
    throw new Error(`Chưa có rập cho cỡ ${withoutPattern.join(", ")}`);
  }
  return { W, order, pieces };
}

export function findIncompleteSizes(data: OrderData): string[] {
  const sizes = orderedSizes(data.order);
  const allIds = [
    ...new Set(
      data.pieces.filter((p) => sizes.includes(p.size)).map((piece) => piece.id)
    ),
  ];
  return sizes.flatMap((size) => {
    const missing = allIds.filter(
      (id) =>
        !data.pieces.some((piece) => piece.size === size && piece.id === id)
    );
    return missing.length > 0
      ? [`Cỡ ${size} không có ${missing.join(", ")}`]
      : [];
  });
}

export function listIndicators(
  plan: CutPlan,
  figures: PlanFigures,
  elapsedSec: number
): { label: string; values: string[] }[] {
  const perMarker = (describe: (marker: MarkerFigures) => string) =>
    figures.markers.map(
      (marker, index) =>
        `Sơ đồ ${plan.markers[index].marker_id}: ${describe(marker)}`
    );
  return [
    { label: "Số lượng sơ đồ", values: [`${figures.markerCount} sơ đồ`] },
    { label: "Số bàn trải", values: [`${figures.spreadCount} bàn`] },
    {
      label: "Chiều dài từng sơ đồ",
      values: perMarker(
        ({ lengthMm }) => `${formatNumber(lengthMm / 1000, 2)} m`
      ),
    },
    {
      label: "Hiệu suất từng sơ đồ",
      values: perMarker(({ efficiency }) => `${formatNumber(efficiency, 2)}%`),
    },
    {
      label: "Tổng lượng vải sử dụng",
      values: [`${formatNumber(figures.fabricMeters, 2)} m`],
    },
    {
      label: "Định mức (m/sản phẩm)",
      values: [
        `Bình quân: ${formatNumber(figures.averageUse, 3)}`,
        ...sortSizes(Object.keys(figures.useBySize)).map(
          (size) => `${size}: ${formatNumber(figures.useBySize[size], 3)}`
        ),
      ],
    },
    {
      label: "Lượng vải thừa",
      values: [`${formatNumber(figures.wasteMeters, 2)} m`],
    },
    {
      label: "Thời gian xử lý",
      values: [`${formatNumber(elapsedSec / 60, 2)} phút`],
    },
  ];
}

export function listLimits(settings: PlanSettings, figures: PlanFigures) {
  const limits = [
    {
      label: "Số lớp tối đa trên một bàn trải",
      entered: settings.maxLayers,
      proposed: figures.largestSpread,
      unit: "lớp",
    },
    {
      label: "Số bộ tối đa trên một sơ đồ",
      entered: settings.maxSets,
      proposed: figures.largestSetCount,
      unit: "bộ",
    },
    {
      label: "Chiều dài bàn cắt",
      entered: settings.maxLength,
      proposed: Math.ceil(figures.longestMarkerMm),
      unit: "mm",
    },
  ];
  return limits.map(({ label, entered, proposed, unit }) => ({
    label,
    value: `${formatNumber(entered ?? proposed)} ${unit}`,
    source: entered === null ? "phần mềm đề xuất" : "bạn nhập",
  }));
}
