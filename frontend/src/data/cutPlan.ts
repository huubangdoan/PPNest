import type {
  CutPlan, Direction, Marker, OrderData, PlanSettings, PlanSummary, SizeCounts,
} from "../types/cutting";
import { areaOf, boundsOf } from "./cutGeometry.ts";
import {
  actualCounts,
  inspectPlan,
  MAX_LAYERS_LIMIT,
  MAX_TABLE_LENGTH_MM,
} from "./cutValidation.ts";
import type { PlanIssue } from "./cutValidation.ts";

export {
  inspectPlan,
  inspectMarker,
  MAX_LAYERS_LIMIT,
  MAX_TABLE_LENGTH_MM,
} from "./cutValidation.ts";

const SIZE_SEQUENCE = ["XS", "S", "M", "L", "XL", "XXL"];

export const DIRECTION_OPTIONS = [
  { value: "one-way", label: "Tất cả 1 chiều" },
  { value: "per-set", label: "Mỗi bộ 1 chiều" },
  { value: "free", label: "Tự do (0° hoặc 180°)" },
] as const;

const LONGEST_AUTO_RUN_SEC = 600;
const AUTO_SINGLE_MARKER_SEC = 60;

export function runSecondsOf(settings: PlanSettings): number {
  if (!settings.autoStop) return Math.max(1, Math.round(settings.timeLimitSec));
  return settings.mode === "plan"
    ? LONGEST_AUTO_RUN_SEC
    : AUTO_SINGLE_MARKER_SEC;
}

export const DEFAULT_MAX_LAYERS = MAX_LAYERS_LIMIT;
export const DEFAULT_TABLE_LENGTH_MM = MAX_TABLE_LENGTH_MM;

export function narrowestFabricWidth(data: OrderData): number {
  const heights = data.pieces
    .filter((piece) => data.order[piece.size] > 0)
    .map((piece) => {
      const { minY, maxY } = boundsOf(piece.vertices);
      return maxY - minY;
    });
  return heights.reduce((widest, height) => Math.max(widest, height), 0);
}

export function fabricWidthError(data: OrderData): string | null {
  if (!Number.isFinite(data.W) || data.W <= 0) {
    return "Nhập khổ vải lớn hơn 0 mm.";
  }
  const narrowest = narrowestFabricWidth(data);
  if (data.W >= narrowest) return null;
  return `Khổ vải cần ít nhất ${formatNumber(Math.ceil(narrowest))} mm để vừa chi tiết lớn nhất.`;
}

export function limitFieldError(
  key: "maxLayers" | "maxSets" | "maxLength",
  value: number | null
): string | null {
  if (value === null) return null;
  if (
    key === "maxLayers" &&
    (!Number.isInteger(value) || value < 1 || value > MAX_LAYERS_LIMIT)
  ) {
    return "Chỉ nhập số nguyên từ 1 đến 80.";
  }
  if (
    key === "maxLength" &&
    (!Number.isFinite(value) || value <= 0 || value > MAX_TABLE_LENGTH_MM)
  ) {
    return "Chỉ nhập từ 1 đến 8.000 mm (8 m).";
  }
  return null;
}

export const DEFAULT_SETTINGS: PlanSettings = {
  mode: "plan",
  direction: "per-set",
  rotations: {},
  setDirections: {},
  maxLayers: DEFAULT_MAX_LAYERS,
  maxSets: null,
  maxLength: DEFAULT_TABLE_LENGTH_MM,
  minGapMm: 0,
  ratio: null,
  timeLimitSec: 60,
  autoStop: true,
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
  const autoStop =
    raw?.autoStop ?? (raw?.timeLimitSec === undefined && !raw?.runUntil);
  const gapValue = Number(raw?.minGapMm);
  const minGapMm =
    Number.isFinite(gapValue) && gapValue >= 0
      ? gapValue
      : DEFAULT_SETTINGS.minGapMm;
  return {
    ...DEFAULT_SETTINGS,
    ...raw,
    rotations: { ...(raw?.rotations ?? {}) },
    setDirections: { ...(raw?.setDirections ?? {}) },
    minGapMm,
    timeLimitSec,
    autoStop,
    runUntil,
  };
}

export function directionLabelOf(
  direction?: Direction | null
): string | null {
  if (!direction) return null;
  return (
    DIRECTION_OPTIONS.find((option) => option.value === direction)?.label ??
    null
  );
}

export function describeRunSettings(
  settings?: PlanSettings | null
): string[] {
  if (!settings) return [];
  const norm = normalizeSettings(settings);
  const tags: string[] = [];
  const dirLabel = directionLabelOf(norm.direction);
  if (dirLabel) tags.push(dirLabel);
  if ((norm.minGapMm ?? 0) > 0) {
    tags.push(
      `hở ${formatNumber(norm.minGapMm, Number.isInteger(norm.minGapMm) ? 0 : 1)} mm`
    );
  }
  if (norm.maxLength !== null) {
    tags.push(`bàn ${formatNumber(norm.maxLength)} mm`);
  }
  if (norm.maxSets !== null) {
    tags.push(`≤ ${norm.maxSets} bộ`);
  }
  if (norm.maxLayers !== null) {
    tags.push(`≤ ${norm.maxLayers} lớp`);
  }
  tags.push(
    norm.autoStop
      ? "tự dừng"
      : norm.runUntil
        ? `hẹn ${norm.runUntil}`
        : formatDurationVi(norm.timeLimitSec)
  );
  return tags;
}

function sortedEntries(record?: Record<string, number> | null) {
  return Object.entries(record ?? {}).sort(([a], [b]) => a.localeCompare(b));
}

export function settingsSignature(settings: PlanSettings): string {
  const norm = normalizeSettings(settings);
  return JSON.stringify({
    mode: norm.mode,
    direction: norm.direction,
    rotations: sortedEntries(norm.rotations),
    setDirections: sortedEntries(norm.setDirections),
    maxLayers: norm.maxLayers,
    maxSets: norm.maxSets,
    maxLength: norm.maxLength,
    minGapMm: norm.minGapMm,
    ratio: norm.ratio ? sortedEntries(norm.ratio) : null,
    time: norm.autoStop ? "auto" : (norm.runUntil ?? norm.timeLimitSec),
  });
}

export function settingsForOpenedOrder(
  saved?: Partial<PlanSettings> | null
): PlanSettings {
  const settings = normalizeSettings(saved);
  return {
    ...settings,
    maxLayers: Math.min(settings.maxLayers ?? DEFAULT_MAX_LAYERS, MAX_LAYERS_LIMIT),
    maxLength: Math.min(settings.maxLength ?? DEFAULT_TABLE_LENGTH_MM, MAX_TABLE_LENGTH_MM),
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
    setCount: sumOf(Object.values(actualCounts(marker))),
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
    for (const [size, count] of Object.entries(actualCounts(marker))) {
      if (count === 0) continue;
      produced[size] = (produced[size] ?? 0) + count * layers;
      fabricBySize[size] =
        (fabricBySize[size] ?? 0) +
        (area > 0 ? (lengthMm * layers * (areaBySize[size] ?? 0)) / area : 0);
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

interface PlanEvaluation {
  figures: PlanFigures[];
  issues: PlanIssue[][];
  recommendedIndex: number;
}

interface EvaluationCacheEntry {
  data: OrderData;
  settingsKey: string;
  result: PlanEvaluation;
}

const evaluationCache = new WeakMap<CutPlan[], EvaluationCacheEntry>();

export function evaluatePlans(
  plans: CutPlan[],
  data: OrderData,
  settings: PlanSettings
): PlanEvaluation {
  const settingsKey = settingsSignature(settings);
  const cached = evaluationCache.get(plans);
  if (cached && cached.data === data && cached.settingsKey === settingsKey) {
    return cached.result;
  }
  const figures = plans.map(plan => measurePlan(plan, data.W));
  const issues = plans.map(plan => inspectPlan(plan, data, settings));
  let recommendedIndex = -1;
  figures.forEach((item, index) => {
    if (issues[index].length || !Number.isFinite(item.efficiency)) return;
    if (recommendedIndex < 0 || item.efficiency > figures[recommendedIndex].efficiency) {
      recommendedIndex = index;
    }
  });
  const result: PlanEvaluation = { figures, issues, recommendedIndex };
  evaluationCache.set(plans, { data, settingsKey, result });
  return result;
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
  const { W, order } = parsed;
  const pieces = Array.isArray(parsed.pieces)
    ? parsed.pieces.map((piece) =>
        typeof piece.size === "number"
          ? { ...piece, size: String(piece.size) }
          : piece
      )
    : [];
  if (typeof W !== "number" || W <= 0) throw new Error("Thiếu khổ vải W");
  if (!order || typeof order !== "object")
    throw new Error("Thiếu số lượng đơn hàng (order)");
  if (pieces.length === 0)
    throw new Error("Thiếu bộ rập (pieces)");
  const broken = pieces.find(
    (piece) =>
      typeof piece.id !== "string" ||
      typeof piece.size !== "string" ||
      !Number.isInteger(piece.quantity) ||
      piece.quantity < 1 ||
      !Array.isArray(piece.vertices) ||
      piece.vertices.length < 3 ||
      piece.vertices.some(vertex =>
        !Array.isArray(vertex) || vertex.length !== 2 || !vertex.every(Number.isFinite)
      ) || areaOf(piece.vertices) <= 0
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
    source: entered === null ? "phần mềm đề xuất" : "giới hạn đã đặt",
  }));
}
