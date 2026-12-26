import { useState } from "react";
import {
  averageOf,
  formatPercent,
  newestFirst,
  ORDER_STATUS_LABELS,
  ORDER_STATUSES,
  summarizeOrder,
} from "../data/orderInsights";
import { OrderItem, OrderStatus, WorkspaceId } from "../types/ppnest";
import { OrderRow } from "./OrderRow";

interface DashboardViewProps {
  orders: OrderItem[];
  onNavigate: (workspace: WorkspaceId) => void;
  onOpenOrder: (orderId: string) => void;
  onOpenInNesting: (order: OrderItem) => void;
}

const WORK_SEQUENCE: OrderStatus[] = ["processing", "pending", "completed"];
const VISIBLE_ORDER_LIMIT = 6;

export function DashboardView({
  orders,
  onNavigate,
  onOpenOrder,
  onOpenInNesting,
}: DashboardViewProps) {
  const [statusFilter, setStatusFilter] = useState<OrderStatus | null>(null);

  const summaries = new Map(
    orders.map((order) => [order.id, summarizeOrder(order)])
  );
  const withStatus = (status: OrderStatus) =>
    orders.filter((order) => summaries.get(order.id)?.status === status);
  const matchingOrders = WORK_SEQUENCE.filter(
    (status) => statusFilter === null || statusFilter === status
  ).flatMap((status) => newestFirst(withStatus(status)));
  const unfinishedCount = orders.length - withStatus("completed").length;
  const averagePercent = averageOf(
    [...summaries.values()].flatMap(
      (summary) => summary.averageUtilization ?? []
    )
  );

  return (
    <div className="py-8 space-y-12">
      <div className="px-4 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-display font-medium">
            {unfinishedCount > 0
              ? `Có ${unfinishedCount} đơn cần làm`
              : orders.length > 0
                ? "Đã làm xong tất cả đơn"
                : "Chưa có đơn hàng nào"}
          </h1>
          <button
            type="button"
            onClick={() => onNavigate("cutting")}
            className="pill pill-primary"
          >
            Lập kế hoạch cắt
          </button>
        </div>

        <section
          aria-label="Tổng quan đơn hàng"
          className="mt-6 grid grid-cols-2 lg:grid-cols-4 gap-1"
        >
          {ORDER_STATUSES.map((status) => {
            const active = statusFilter === status;
            return (
              <button
                key={status}
                type="button"
                aria-pressed={active}
                onClick={() => setStatusFilter(active ? null : status)}
                className={`panel p-4 text-left cursor-pointer hover:opacity-80 ${
                  active
                    ? "!bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]"
                    : ""
                }`}
              >
                <span className="block text-display font-medium tabular-nums">
                  {withStatus(status).length}
                </span>
                <span className="mt-1 block text-sm">
                  Đơn {ORDER_STATUS_LABELS[status].toLowerCase()}
                </span>
              </button>
            );
          })}
          <div className="panel p-4">
            <span className="block text-display font-medium tabular-nums">
              {formatPercent(averagePercent)}
            </span>
            <span className="mt-1 block text-sm">
              Hiệu suất trung bình các đơn
            </span>
          </div>
        </section>
        {statusFilter !== null && (
          <button
            type="button"
            onClick={() => setStatusFilter(null)}
            className="pill pill-secondary mt-4"
          >
            Hiện tất cả đơn
          </button>
        )}
      </div>

      <section className="px-4 sm:px-6">
        <h2 className="mb-4 text-xl font-medium">
          {statusFilter === null
            ? "Đơn hàng"
            : `Đơn ${ORDER_STATUS_LABELS[statusFilter].toLowerCase()}`}
        </h2>
        <ul className="space-y-1">
          {matchingOrders.slice(0, VISIBLE_ORDER_LIMIT).map((order) => (
            <OrderRow
              key={order.id}
              order={order}
              onOpenOrder={onOpenOrder}
              onOpenInNesting={onOpenInNesting}
            />
          ))}
        </ul>
        {matchingOrders.length === 0 && (
          <p className="panel p-8 text-center text-base text-[var(--text-secondary)]">
            Không có đơn nào.
          </p>
        )}
      </section>
      {matchingOrders.length > VISIBLE_ORDER_LIMIT && (
        <div className="px-4 sm:px-6">
          <button
            type="button"
            onClick={() => onNavigate("orders")}
            className="pill pill-secondary"
          >
            Xem tất cả {orders.length} đơn
          </button>
        </div>
      )}
    </div>
  );
}
