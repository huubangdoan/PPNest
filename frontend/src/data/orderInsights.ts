import { CutOrderEntry } from "../types/cutting";
import { FabricType, OrderFile, OrderItem, OrderStatus } from "../types/ppnest";
import { formatNumber, orderedSizes, sumOf } from "./cutPlan";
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

export interface OrderSummary {
  status: OrderStatus;
  averageUtilization: number | null;
  nestedFileCount: number;
  fileCount: number;
  placedPieceCount: number;
  fabricLabel: string | null;
  utilizationLabel: string;
  progressLabel: string;
  facts: string[];
  updatedAtMs: number;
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
  return percent === null ? "—" : `${percent.toFixed(1)}%`;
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

export function fabricTypeOf(order: OrderItem): FabricType | null {
  const newestNestedFile = order.files
    .filter((file) => file.output !== null)
    .sort((a, b) => b.updatedAtMs - a.updatedAtMs)[0];
  return newestNestedFile?.output?.fabricType ?? order.fabricType ?? null;
}

function summarizeCutOrder({
  order,
  summary,
  updatedAtMs,
}: CutOrderEntry): OrderSummary {
  const sizes = orderedSizes(order);
  const productCount = sumOf(sizes.map((size) => order[size]));
  return {
    status: summary ? "completed" : "pending",
    averageUtilization: summary?.efficiency ?? null,
    nestedFileCount: summary ? 1 : 0,
    fileCount: 1,
    placedPieceCount: 0,
    fabricLabel: null,
    utilizationLabel: "Hiệu suất đơn",
    progressLabel: summary
      ? `${summary.markerCount} sơ đồ, ${formatNumber(summary.fabricMeters, 1)} m vải`
      : "Chưa lập kế hoạch cắt",
    facts: [
      `${formatNumber(productCount)} sản phẩm`,
      sizes.map((size) => `${size} ${order[size]}`).join(", "),
    ],
    updatedAtMs,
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
  let status: OrderStatus = "processing";
  if (outputs.length === 0) status = "pending";
  else if (outputs.length === fileCount) status = "completed";

  return {
    status,
    averageUtilization: averageOf(
      outputs.map((output) => output.utilizationPercent)
    ),
    nestedFileCount: outputs.length,
    fileCount,
    placedPieceCount,
    fabricLabel,
    utilizationLabel: "Avg U của đơn",
    progressLabel: `Đã xếp ${outputs.length}/${fileCount} tệp`,
    facts: [
      fabricLabel ?? "Chưa chọn loại vải",
      `${formatNumber(placedPieceCount)} mảnh`,
    ],
    updatedAtMs: Math.max(...order.files.map((file) => file.updatedAtMs)),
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
