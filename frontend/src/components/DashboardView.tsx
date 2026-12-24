import { useState } from "react";
import {
  averageUtilization,
  fabricLabelOf,
  newestFirst,
  ORDER_STATUS_LABELS,
} from "../data/orderInsights";
import {
  FabricType,
  NestingInputJson,
  OrderItem,
  OrderStatus,
  WorkspaceId,
} from "../types/ppnest";

interface DashboardViewProps {
  orders: OrderItem[];
  onNavigate: (workspace: WorkspaceId) => void;
  onOpenOrder: (orderId: string) => void;
  onOpenInNesting: (input: NestingInputJson, fabricType: FabricType) => void;
}

const WORK_SEQUENCE: OrderStatus[] = ["pending", "processing", "completed"];
const VISIBLE_ORDER_LIMIT = 6;

const STATUS_CARD_CLASSES: Record<OrderStatus, string> = {
  pending: "bg-[var(--status-pending-bg)]",
  processing: "bg-[var(--stat-sky)]",
  completed: "bg-[var(--status-completed-bg)]",
};

export function DashboardView({
  orders,
  onNavigate,
  onOpenOrder,
  onOpenInNesting,
}: DashboardViewProps) {
  const [statusFilter, setStatusFilter] = useState<OrderStatus | null>(null);

  const ordersInWorkSequence = WORK_SEQUENCE.flatMap((status) =>
    newestFirst(orders.filter((order) => order.status === status))
  );
  const matchingOrders = ordersInWorkSequence.filter(
    (order) => statusFilter === null || order.status === statusFilter
  );
  const unfinishedCount = orders.filter(
    (order) => order.status !== "completed"
  ).length;
  const averagePercent = averageUtilization(orders);

  return (
    <div className="p-4 sm:p-8 max-w-4xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl sm:text-2xl font-semibold">
          {unfinishedCount > 0
            ? `Có ${unfinishedCount} đơn cần xếp vải`
            : "Đã xếp vải xong tất cả đơn"}
        </h1>
        <button
          type="button"
          onClick={() => onNavigate("nesting")}
          className="min-h-11 px-4 rounded-xl bg-[var(--bg-elevated)] text-sm font-medium hover:opacity-80 cursor-pointer"
        >
          Xếp vải từ tệp có sẵn
        </button>
      </div>

      <section aria-label="Lọc đơn theo trạng thái" className="grid grid-cols-3 gap-3 sm:gap-4">
        {WORK_SEQUENCE.map((status) => {
          const active = statusFilter === status;
          return (
            <button
              key={status}
              type="button"
              aria-pressed={active}
              onClick={() => setStatusFilter(active ? null : status)}
              className={`rounded-2xl p-4 sm:p-5 text-left cursor-pointer hover:opacity-85 ${STATUS_CARD_CLASSES[status]} ${
                active ? "ring-2 ring-[var(--text-primary)]" : ""
              }`}
            >
              <span className="block text-3xl font-semibold tabular-nums">
                {orders.filter((order) => order.status === status).length}
              </span>
              <span className="mt-1 block text-sm">
                {ORDER_STATUS_LABELS[status]}
              </span>
            </button>
          );
        })}
      </section>

      <section>
        <div className="mb-3 flex min-h-11 items-center justify-between gap-3">
          <h2 className="text-base font-semibold">
            {statusFilter === null
              ? "Đơn hàng"
              : `Đơn ${ORDER_STATUS_LABELS[statusFilter].toLowerCase()}`}
          </h2>
          {statusFilter !== null && (
            <button
              type="button"
              onClick={() => setStatusFilter(null)}
              className="min-h-11 px-2 text-sm text-[var(--accent)] hover:underline cursor-pointer"
            >
              Bỏ lọc
            </button>
          )}
        </div>
        <ul className="panel divide-y divide-[var(--border-subtle)]">
          {matchingOrders.slice(0, VISIBLE_ORDER_LIMIT).map((order) => {
            const completed = order.status === "completed";
            return (
              <li
                key={order.id}
                className="flex items-center justify-between gap-3 p-4 sm:px-5"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="min-w-0 break-words text-sm font-medium">
                      {order.title}
                    </span>
                    <span className={`status-badge ${order.status}`}>
                      {ORDER_STATUS_LABELS[order.status]}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[var(--text-secondary)]">
                    {order.customer}, {fabricLabelOf(order.fabricType).toLowerCase()}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    completed
                      ? onOpenOrder(order.id)
                      : onOpenInNesting(order.inputJson, order.fabricType)
                  }
                  className={`min-h-11 w-28 shrink-0 rounded-xl text-sm font-medium cursor-pointer hover:opacity-85 ${
                    completed
                      ? "bg-[var(--bg-elevated)]"
                      : "bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]"
                  }`}
                >
                  {completed ? "Xem sơ đồ" : "Xếp vải"}
                </button>
              </li>
            );
          })}
          {matchingOrders.length === 0 && (
            <li className="p-8 text-center text-sm text-[var(--text-secondary)]">
              Không có đơn nào.
            </li>
          )}
        </ul>
        {matchingOrders.length > VISIBLE_ORDER_LIMIT && (
          <button
            type="button"
            onClick={() => onNavigate("orders")}
            className="mt-2 min-h-11 w-full text-sm text-[var(--accent)] hover:underline cursor-pointer"
          >
            Xem tất cả {orders.length} đơn
          </button>
        )}
      </section>

      {averagePercent !== null && (
        <p className="text-sm text-[var(--text-secondary)]">
          Trung bình các đơn đã xếp dùng được{" "}
          <strong className="text-[var(--text-primary)]">
            {averagePercent.toFixed(1)}%
          </strong>{" "}
          diện tích vải.
        </p>
      )}
    </div>
  );
}
