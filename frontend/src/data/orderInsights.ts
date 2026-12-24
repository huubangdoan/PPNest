import { FabricType, OrderItem, OrderStatus } from "../types/ppnest";
import { FABRIC_TYPE_OPTIONS } from "./mockData";

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  completed: "Đã xếp",
  processing: "Đang xử lý",
  pending: "Chờ xếp",
};

export interface LabelledCount {
  key: string;
  label: string;
  count: number;
}

export interface RecentActivity {
  orderId: string;
  actor: string;
  action: string;
  timeLabel: string;
}

export function fabricLabelOf(fabricType: FabricType): string {
  return (
    FABRIC_TYPE_OPTIONS.find((option) => option.value === fabricType)?.label ??
    fabricType
  );
}

function updatedAtMs(order: OrderItem): number {
  const [day, month, year, hour, minute] = order.updatedAt
    .split(/[/ :]/)
    .map(Number);
  return new Date(year, month - 1, day, hour, minute).getTime();
}

export function newestFirst(orders: OrderItem[]): OrderItem[] {
  return [...orders].sort((a, b) => updatedAtMs(b) - updatedAtMs(a));
}

export function averageUtilization(orders: OrderItem[]): number | null {
  const percents = orders.flatMap((order) => order.utilizationPercent ?? []);
  if (percents.length === 0) return null;
  return percents.reduce((sum, percent) => sum + percent, 0) / percents.length;
}

export function piecesByCustomer(orders: OrderItem[]): LabelledCount[] {
  const totals = new Map<string, number>();
  for (const order of orders) {
    totals.set(
      order.customer,
      (totals.get(order.customer) ?? 0) + order.pieceCount
    );
  }
  return [...totals]
    .map(([customer, count]) => ({ key: customer, label: customer, count }))
    .sort((a, b) => b.count - a.count);
}

export function recentActivities(
  orders: OrderItem[],
  limit: number
): RecentActivity[] {
  return newestFirst(orders)
    .flatMap((order) =>
      order.timeline.map((entry) => ({
        orderId: order.id,
        actor: entry.actor,
        action: entry.action,
        timeLabel: `${order.updatedAt.slice(0, 5)}, ${entry.time}`,
      }))
    )
    .slice(0, limit);
}
