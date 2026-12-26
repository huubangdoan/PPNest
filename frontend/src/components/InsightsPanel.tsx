import {
  activitiesOf,
  customersByPieces,
  formatDateTime,
  newestFirst,
  summarizeOrder,
} from "../data/orderInsights";
import { OrderItem } from "../types/ppnest";
import { StatusLabel } from "./StatusLabel";

interface InsightsPanelProps {
  orders: OrderItem[];
  onOpenOrder: (orderId: string) => void;
}

const NOTIFICATION_LIMIT = 4;
const ACTIVITY_LIMIT = 5;
const CUSTOMER_LIMIT = 6;
const AVATAR_RING_CLASSES = [
  "border-ppj-navy",
  "border-ppj-red",
  "border-ink-black",
];

function initialsOf(name: string): string {
  const words = name
    .replace(/\(.*\)/, "")
    .trim()
    .split(/\s+/);
  return words
    .slice(-2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
}

export function InsightsPanel({ orders, onOpenOrder }: InsightsPanelProps) {
  const notifications = newestFirst(orders).slice(0, NOTIFICATION_LIMIT);
  const activities = orders
    .flatMap(activitiesOf)
    .sort((a, b) => b.timeMs - a.timeMs)
    .slice(0, ACTIVITY_LIMIT);
  const customers = customersByPieces(orders).slice(0, CUSTOMER_LIMIT);

  return (
    <aside
      aria-label="Thông báo và hoạt động"
      className="absolute inset-y-0 right-0 z-20 w-80 max-w-full shrink-0 overflow-y-auto bg-[var(--bg-surface)] border-l border-[var(--border-hairline)] p-5 space-y-8 shadow-xl"
    >
      <section>
        <h2 className="mb-3 text-base font-semibold tracking-tight">
          Đơn cập nhật gần đây
        </h2>
        <div className="space-y-2">
          {notifications.map((order) => {
            const { status, updatedAtMs } = summarizeOrder(order);
            return (
              <button
                key={order.id}
                type="button"
                onClick={() => onOpenOrder(order.id)}
                className="w-full rounded-xl border border-[var(--border-hairline)] p-3 text-left text-sm cursor-pointer hover:bg-[var(--bg-canvas)] transition-colors duration-200"
              >
                <span className="block break-words font-medium text-[var(--text-primary)]">
                  {order.title}
                </span>
                <span className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-secondary)]">
                  <StatusLabel status={status} />
                  <span className="tabular-nums">{formatDateTime(updatedAtMs)}</span>
                </span>
              </button>
            );
          })}
          {notifications.length === 0 && (
            <p className="text-sm text-[var(--text-secondary)]">
              Chưa có đơn hàng nào.
            </p>
          )}
        </div>
      </section>

      <section>
        <h2 className="mb-3 text-base font-semibold tracking-tight">
          Hoạt động
        </h2>
        <ul className="space-y-3.5">
          {activities.map((activity, index) => (
            <li
              key={`${activity.orderTitle}-${index}`}
              className="flex items-start gap-3 text-sm"
            >
              <span
                className={`w-9 h-9 shrink-0 rounded-full bg-[var(--bg-surface)] border-2 ${AVATAR_RING_CLASSES[index % AVATAR_RING_CLASSES.length]} flex items-center justify-center text-xs font-semibold text-[var(--text-primary)]`}
              >
                {initialsOf(activity.actor)}
              </span>
              <span className="min-w-0">
                <span className="block break-words text-[var(--text-primary)]">
                  {activity.action}
                </span>
                <span className="block text-xs text-[var(--text-secondary)] mt-0.5">
                  {activity.orderTitle} · {formatDateTime(activity.timeMs)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-base font-semibold tracking-tight">
          Khách hàng
        </h2>
        <ul className="space-y-2.5">
          {customers.map((customer, index) => (
            <li key={customer} className="flex items-center gap-3 text-sm">
              <span
                className={`w-8 h-8 shrink-0 rounded-full bg-[var(--bg-surface)] border-2 ${AVATAR_RING_CLASSES[(index + 1) % AVATAR_RING_CLASSES.length]} flex items-center justify-center text-xs font-semibold text-[var(--text-primary)]`}
              >
                {initialsOf(customer)}
              </span>
              <span className="text-[var(--text-primary)] font-medium truncate">
                {customer}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </aside>
  );
}
