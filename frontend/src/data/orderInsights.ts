import { CutOrderEntry, CutOrderRunSummary } from "../types/cutting";
import { FabricType, OrderFile, OrderItem, OrderStatus } from "../types/ppnest";
import {
  describeRunSettings,
  directionLabelOf,
  formatNumber,
  orderedSizes,
  sumOf,
} from "./cutPlan";
import { FABRIC_TYPE_OPTIONS } from "./fabricNesting";

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  completed: "Đã xếp",
  processing: "Đang xếp dở",
  pending: "Chờ xếp",
};

export const ORDER_STATUSES: OrderStatus[] = [
  "pending",
  "processing",
  "completed",
];

export const EFFICIENCY_TARGET = 80;

export interface OrderSummary {
  status: OrderStatus;
  averageUtilization: number | null;
  nestedFileCount: number;
  fileCount: number;
  placedPieceCount: number;
  fabricLabel: string | null;
  directionLabel: string | null;
  utilizationLabel: string;
  progressLabel: string;
  facts: string[];
  settingsTags: string[];
  updatedAtMs: number;
  completedAtMs: number | null;
  fabricMeters: number | null;
  wasteMeters: number | null;
  productCount: number;
  remainingFileCount: number;
  markerCount: number;
}

export interface EfficiencyEntry {
  order: OrderItem;
  summary: OrderSummary;
  utilization: number;
  deltaFromTarget: number;
  fabricMeters: number | null;
  wasteMeters: number | null;
}

export interface DashboardInsight {
  id: string;
  tone: "alert" | "positive" | "neutral";
  headline: string;
  detail: string;
  metric: string;
  actionLabel: string;
  targetOrderId?: string;
  filterStatus?: OrderStatus;
}

export interface DashboardAnalytics {
  summaries: Map<string, OrderSummary>;
  counts: {
    total: number;
    completed: number;
    processing: number;
    pending: number;
  };
  averageUtilization: number | null;
  minUtilization: { order: OrderItem; value: number } | null;
  maxUtilization: { order: OrderItem; value: number } | null;
  belowTargetCount: number;
  totalFabricMeters: number;
  totalWasteMeters: number;
  wasteRatePercent: number | null;
  totalMarkersOrFiles: number;
  distinctFileCount: number;
  totalCompletedRuns: number;
  pendingProducts: number;
  remainingFiles: number;
  rankedEfficiency: EfficiencyEntry[];
  insights: DashboardInsight[];
}

export interface RecentActivity {
  orderTitle: string;
  actor: string;
  action: string;
  timeMs: number;
}

export function fabricLabelOf(fabricType: FabricType): string {
  return (
    FABRIC_TYPE_OPTIONS.find((option) => option.value === fabricType)?.label ??
    fabricType
  );
}

export function formatPercent(percent: number | null): string {
  return percent === null ? "—" : `${percent.toFixed(2)}%`;
}

export function formatDateTime(timeMs: number): string {
  return new Date(timeMs).toLocaleString("vi-VN", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function averageOf(values: number[]): number | null {
  if (values.length === 0) return null;
  return values.reduce((sum, value) => sum + value, 0) / values.length;
}

export function averageUtilizationByFile(
  entries: { fileKey: string; utilization: number }[]
): { average: number | null; fileCount: number } {
  const groups = new Map<string, number[]>();
  for (const entry of entries) {
    const key = entry.fileKey.trim().toLowerCase();
    const list = groups.get(key);
    if (list) list.push(entry.utilization);
    else groups.set(key, [entry.utilization]);
  }
  const groupAverages = [...groups.values()].map(
    (values) => values.reduce((sum, v) => sum + v, 0) / values.length
  );
  return {
    average: averageOf(groupAverages),
    fileCount: groups.size,
  };
}

export function fabricTypeOf(order: OrderItem): FabricType | null {
  const newestNestedFile = order.files
    .filter((file) => file.output !== null)
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs)[0];
  return newestNestedFile?.output?.fabricType ?? order.fabricType ?? null;
}

export function summarizeCutRun(
  { order }: CutOrderEntry,
  run: CutOrderRunSummary
): OrderSummary {
  const sizes = orderedSizes(order);
  const productCount = sumOf(sizes.map((size) => order[size]));
  const settingTags = describeRunSettings(run.settings);
  return {
    status: "completed",
    averageUtilization: run.summary.efficiency,
    nestedFileCount: 1,
    fileCount: 1,
    placedPieceCount: 0,
    fabricLabel: null,
    directionLabel: directionLabelOf(run.settings?.direction),
    utilizationLabel: "Hiệu suất đơn",
    progressLabel: `${run.summary.markerCount} sơ đồ, ${formatNumber(run.summary.fabricMeters, 1)} m vải`,
    facts: [
      `${formatNumber(productCount)} sản phẩm`,
      sizes.map((size) => `${size} ${order[size]}`).join(", "),
      ...settingTags,
    ],
    settingsTags: settingTags,
    updatedAtMs: run.completedAtMs,
    completedAtMs: run.completedAtMs,
    fabricMeters: run.summary.fabricMeters,
    wasteMeters: run.summary.fabricMeters * (1 - run.summary.efficiency / 100),
    productCount,
    remainingFileCount: 0,
    markerCount: run.summary.markerCount,
  };
}

function summarizeCutOrder({
  order,
  settings,
  summary,
  runs,
  completedAtMs,
  updatedAtMs,
}: CutOrderEntry): OrderSummary {
  const sizes = orderedSizes(order);
  const productCount = sumOf(sizes.map((size) => order[size]));
  const hasRuns = Array.isArray(runs) && runs.length > 0;
  const latestRun = hasRuns
    ? [...runs].sort((a, b) => b.completedAtMs - a.completedAtMs)[0]
    : null;
  const activeSettings = latestRun?.settings ?? settings ?? null;
  const activeSummary = latestRun?.summary ?? summary;
  const averageUtilization = hasRuns
    ? averageOf(runs.map((run) => run.summary.efficiency))
    : (activeSummary?.efficiency ?? null);
  const activeCompletedAt = latestRun?.completedAtMs ?? (activeSummary ? (completedAtMs ?? updatedAtMs) : null);
  const settingTags = describeRunSettings(activeSettings);
  return {
    status: activeSummary ? "completed" : "pending",
    averageUtilization,
    nestedFileCount: activeSummary ? 1 : 0,
    fileCount: 1,
    placedPieceCount: 0,
    fabricLabel: null,
    directionLabel: directionLabelOf(activeSettings?.direction),
    utilizationLabel: "Hiệu suất đơn",
    progressLabel: activeSummary
      ? hasRuns && runs.length > 1
        ? `${runs.length} kết quả · mới nhất ${activeSummary.markerCount} sơ đồ, ${formatNumber(activeSummary.fabricMeters, 1)} m vải`
        : `${activeSummary.markerCount} sơ đồ, ${formatNumber(activeSummary.fabricMeters, 1)} m vải`
      : "Chưa lập kế hoạch cắt",
    facts: [
      `${formatNumber(productCount)} sản phẩm`,
      sizes.map((size) => `${size} ${order[size]}`).join(", "),
      ...settingTags,
    ],
    settingsTags: settingTags,
    updatedAtMs: activeCompletedAt ?? updatedAtMs,
    completedAtMs: activeCompletedAt,
    fabricMeters: activeSummary ? activeSummary.fabricMeters : null,
    wasteMeters: activeSummary
      ? activeSummary.fabricMeters * (1 - activeSummary.efficiency / 100)
      : null,
    productCount,
    remainingFileCount: 0,
    markerCount: activeSummary?.markerCount ?? 0,
  };
}

export function summarizeOrder(order: OrderItem): OrderSummary {
  if (order.cutting) return summarizeCutOrder(order.cutting);
  const outputs = order.files.flatMap((file) => file.output ?? []);
  const fileCount = order.files.length;
  const fabricType = fabricTypeOf(order);
  const fabricLabel = fabricType && fabricLabelOf(fabricType);
  const placedPieceCount = sumOf(
    outputs.map((output) => output.totalPiecesPlaced)
  );
  const fabricMeters =
    outputs.length > 0
      ? sumOf(outputs.map((output) => output.totalLengthCm / 100))
      : null;
  const wasteMeters =
    outputs.length > 0
      ? sumOf(
          outputs.map(
            (output) =>
              (output.totalLengthCm / 100) *
              (1 - output.utilizationPercent / 100)
          )
        )
      : null;
  let status: OrderStatus = "processing";
  if (outputs.length === 0) status = "pending";
  else if (outputs.length === fileCount) status = "completed";
  const completedAtMs =
    status === "completed" && order.files.length > 0
      ? Math.max(
          ...order.files
            .filter((file) => file.output !== null)
            .map((file) => file.updatedAtMs)
        )
      : null;

  return {
    status,
    averageUtilization: averageOf(
      outputs.map((output) => output.utilizationPercent)
    ),
    nestedFileCount: outputs.length,
    fileCount,
    placedPieceCount,
    fabricLabel,
    directionLabel: null,
    utilizationLabel: "Avg U của đơn",
    progressLabel: `Đã xếp ${outputs.length}/${fileCount} tệp`,
    facts: [
      fabricLabel ?? "Chưa chọn loại vải",
      `${formatNumber(placedPieceCount)} mảnh`,
    ],
    settingsTags: fabricLabel ? [fabricLabel] : [],
    updatedAtMs:
      order.files.length > 0
        ? Math.max(...order.files.map((file) => file.updatedAtMs))
        : 0,
    completedAtMs,
    fabricMeters,
    wasteMeters,
    productCount: 0,
    remainingFileCount: Math.max(0, fileCount - outputs.length),
    markerCount: outputs.length,
  };
}

export function describeFile(file: OrderFile): string {
  if (file.output) return `${file.output.totalPiecesPlaced} mảnh đã xếp`;
  return file.patternCount === null ? "" : `${file.patternCount} mẫu rập`;
}

export function newestFirst(orders: OrderItem[]): OrderItem[] {
  return [...orders].sort(
    (a, b) => summarizeOrder(b).updatedAtMs - summarizeOrder(a).updatedAtMs
  );
}

export function customersByPieces(orders: OrderItem[]): string[] {
  const totals = new Map<string, number>();
  for (const order of orders) {
    if (order.customer === "") continue;
    totals.set(
      order.customer,
      (totals.get(order.customer) ?? 0) + summarizeOrder(order).placedPieceCount
    );
  }
  return [...totals].sort((a, b) => b[1] - a[1]).map(([customer]) => customer);
}

export function activitiesOf(order: OrderItem): RecentActivity[] {
  const summary = summarizeOrder(order);
  const notes = order.notes.map((note) => ({
    orderTitle: order.title,
    ...note,
  }));
  if (summary.nestedFileCount === 0) return notes;
  const average = formatPercent(summary.averageUtilization);
  return [
    {
      orderTitle: order.title,
      actor: "PPNest",
      action: `${summary.progressLabel}, U ${average}`,
      timeMs: summary.updatedAtMs,
    },
    ...notes,
  ].sort((a, b) => b.timeMs - a.timeMs);
}

export function computeEfficiencyAxis(
  values: number[],
  target = EFFICIENCY_TARGET
): { min: number; max: number; ticks: number[] } {
  if (values.length === 0) {
    return { min: 60, max: 100, ticks: [60, 70, 80, 90, 100] };
  }
  const lowest = Math.min(...values, target);
  const highest = Math.max(...values, target);
  let min = Math.max(0, Math.floor((lowest - 3) / 5) * 5);
  let max = Math.min(100, Math.ceil((highest + 2) / 5) * 5);
  while (max - min < 10) {
    if (min >= 5) min -= 5;
    if (max - min < 10 && max <= 95) max += 5;
  }
  const step = max - min <= 35 ? 5 : 10;
  const ticks: number[] = [];
  for (let tick = min; tick <= max; tick += step) {
    ticks.push(tick);
  }
  return { min, max, ticks };
}

function buildInsights(params: {
  rankedEfficiency: EfficiencyEntry[];
  processingOrders: { order: OrderItem; summary: OrderSummary }[];
  pendingCount: number;
  pendingProducts: number;
  remainingFiles: number;
  maxUtilization: { order: OrderItem; value: number } | null;
  minUtilization: { order: OrderItem; value: number } | null;
}): DashboardInsight[] {
  const {
    rankedEfficiency,
    processingOrders,
    pendingCount,
    pendingProducts,
    remainingFiles,
    maxUtilization,
    minUtilization,
  } = params;
  const insights: DashboardInsight[] = [];

  const belowTargetEntries = rankedEfficiency.filter(
    (entry) => entry.utilization < EFFICIENCY_TARGET
  );
  if (belowTargetEntries.length > 0) {
    const lowest = belowTargetEntries[belowTargetEntries.length - 1];
    const savableMeters = sumOf(
      belowTargetEntries.map((entry) =>
        entry.fabricMeters !== null
          ? entry.fabricMeters * (1 - entry.utilization / EFFICIENCY_TARGET)
          : 0
      )
    );
    const savingSuffix =
      savableMeters >= 0.1
        ? ` · đạt ${EFFICIENCY_TARGET}% giảm ~${formatNumber(savableMeters, 1)} m vải`
        : "";
    insights.push({
      id: "below-target",
      tone: "alert",
      headline: `${belowTargetEntries.length} đơn dưới ngưỡng ${EFFICIENCY_TARGET}%`,
      detail: `Thấp nhất ${lowest.order.title} (${formatPercent(lowest.utilization)})${savingSuffix}`,
      metric: `${(lowest.utilization - EFFICIENCY_TARGET).toFixed(1)}%`,
      actionLabel: "Mở đơn",
      targetOrderId: lowest.order.id,
    });
  }

  let highestWaste: EfficiencyEntry | null = null;
  for (const entry of rankedEfficiency) {
    if (entry.wasteMeters === null) continue;
    if (
      highestWaste === null ||
      entry.wasteMeters > (highestWaste.wasteMeters ?? -1)
    ) {
      highestWaste = entry;
    }
  }
  if (
    highestWaste !== null &&
    highestWaste.wasteMeters !== null &&
    highestWaste.wasteMeters >= 1
  ) {
    insights.push({
      id: "highest-waste",
      tone: "alert",
      headline: `Hao hụt lớn nhất: ${highestWaste.order.title}`,
      detail: `${formatNumber(highestWaste.wasteMeters, 1)} m trên ${formatNumber(highestWaste.fabricMeters ?? 0, 1)} m vải (${formatPercent(highestWaste.utilization)})`,
      metric: `${formatNumber(highestWaste.wasteMeters, 1)} m`,
      actionLabel: "Kiểm tra",
      targetOrderId: highestWaste.order.id,
    });
  }

  if (processingOrders.length > 0) {
    const [bottleneck] = [...processingOrders].sort(
      (a, b) =>
        b.summary.remainingFileCount - a.summary.remainingFileCount ||
        b.summary.updatedAtMs - a.summary.updatedAtMs
    );
    const percentDone =
      bottleneck.summary.fileCount > 0
        ? Math.round(
            (bottleneck.summary.nestedFileCount /
              bottleneck.summary.fileCount) *
              100
          )
        : 0;
    insights.push({
      id: "processing-bottleneck",
      tone: "alert",
      headline: `Đang xếp dở: ${bottleneck.order.title}`,
      detail: `Đã xếp ${formatNumber(bottleneck.summary.nestedFileCount)}/${formatNumber(bottleneck.summary.fileCount)} tệp · còn ${formatNumber(bottleneck.summary.remainingFileCount)} tệp`,
      metric: `${percentDone}%`,
      actionLabel: "Tiếp tục",
      targetOrderId: bottleneck.order.id,
    });
  }

  if (rankedEfficiency.length >= 2 && maxUtilization && minUtilization) {
    const spread = maxUtilization.value - minUtilization.value;
    insights.push({
      id: "benchmark",
      tone: "positive",
      headline: `Hiệu suất dẫn đầu: ${maxUtilization.order.title}`,
      detail: `Cao hơn ${minUtilization.order.title} (${formatPercent(minUtilization.value)}) ${spread.toFixed(1)} điểm %`,
      metric: formatPercent(maxUtilization.value),
      actionLabel: "Xem mẫu",
      targetOrderId: maxUtilization.order.id,
    });
  }

  if (pendingCount > 0 && insights.length < 4) {
    insights.push({
      id: "pending-backlog",
      tone: "neutral",
      headline: `${pendingCount} đơn chờ lập kế hoạch`,
      detail:
        pendingProducts > 0
          ? `${formatNumber(pendingProducts)} sản phẩm chưa có sơ đồ cắt`
          : `${formatNumber(remainingFiles)} tệp chưa xếp`,
      metric: `${pendingCount} đơn`,
      actionLabel: "Lọc chờ",
      filterStatus: "pending",
    });
  }

  return insights.slice(0, 4);
}

export function buildDashboardAnalytics(
  orders: OrderItem[]
): DashboardAnalytics {
  const summaries = new Map<string, OrderSummary>();
  const processingOrders: { order: OrderItem; summary: OrderSummary }[] = [];
  const rankedEfficiency: EfficiencyEntry[] = [];
  const allRunEntries: { fileKey: string; utilization: number }[] = [];
  let completed = 0;
  let processing = 0;
  let pending = 0;
  let totalFabricMeters = 0;
  let totalWasteMeters = 0;
  let totalMarkersOrFiles = 0;
  let pendingProducts = 0;
  let remainingFiles = 0;

  for (const order of orders) {
    const summary = summarizeOrder(order);
    summaries.set(order.id, summary);
    if (summary.status === "completed") {
      completed += 1;
    } else if (summary.status === "processing") {
      processing += 1;
      processingOrders.push({ order, summary });
      remainingFiles += summary.remainingFileCount;
    } else {
      pending += 1;
      pendingProducts += summary.productCount;
      remainingFiles += summary.remainingFileCount;
    }
    totalFabricMeters += summary.fabricMeters ?? 0;
    totalWasteMeters += summary.wasteMeters ?? 0;
    totalMarkersOrFiles += summary.markerCount;
    if (order.cutting?.runs && order.cutting.runs.length > 0) {
      for (const run of order.cutting.runs) {
        allRunEntries.push({
          fileKey: order.title,
          utilization: run.summary.efficiency,
        });
      }
    } else if (summary.averageUtilization !== null) {
      allRunEntries.push({
        fileKey: order.title,
        utilization: summary.averageUtilization,
      });
    }
    if (summary.averageUtilization !== null) {
      rankedEfficiency.push({
        order,
        summary,
        utilization: summary.averageUtilization,
        deltaFromTarget: summary.averageUtilization - EFFICIENCY_TARGET,
        fabricMeters: summary.fabricMeters,
        wasteMeters: summary.wasteMeters,
      });
    }
  }

  rankedEfficiency.sort(
    (a, b) =>
      b.utilization - a.utilization ||
      b.summary.updatedAtMs - a.summary.updatedAtMs
  );

  const { average: averageUtilization, fileCount: distinctFileCount } =
    averageUtilizationByFile(allRunEntries);
  const totalCompletedRuns = allRunEntries.length;
  const maxUtilization =
    rankedEfficiency.length > 0
      ? {
          order: rankedEfficiency[0].order,
          value: rankedEfficiency[0].utilization,
        }
      : null;
  const minUtilization =
    rankedEfficiency.length > 0
      ? {
          order: rankedEfficiency[rankedEfficiency.length - 1].order,
          value: rankedEfficiency[rankedEfficiency.length - 1].utilization,
        }
      : null;
  const belowTargetCount = rankedEfficiency.filter(
    (entry) => entry.utilization < EFFICIENCY_TARGET
  ).length;
  const wasteRatePercent =
    totalFabricMeters > 0 ? (totalWasteMeters / totalFabricMeters) * 100 : null;

  return {
    summaries,
    counts: {
      total: orders.length,
      completed,
      processing,
      pending,
    },
    averageUtilization,
    minUtilization,
    maxUtilization,
    belowTargetCount,
    totalFabricMeters,
    totalWasteMeters,
    wasteRatePercent,
    totalMarkersOrFiles,
    distinctFileCount,
    totalCompletedRuns,
    pendingProducts,
    remainingFiles,
    rankedEfficiency,
    insights: buildInsights({
      rankedEfficiency,
      processingOrders,
      pendingCount: pending,
      pendingProducts,
      remainingFiles,
      maxUtilization,
      minUtilization,
    }),
  };
}
