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
      className="absolute inset-y-0 right-0 z-20 w-72 shrink-0 overflow-y-auto bg-[var(--bg-surface)] p-4 space-y-12 xl:static"
    >
      <section>
        <h2 className="mb-2 text-xl font-medium">Thông báo</h2>
        {notifications.map((order) => {
          const { status, updatedAtMs } = summarizeOrder(order);
          return (
            <button
              key={order.id}
              type="button"
              onClick={() => onOpenOrder(order.id)}
              className="w-full py-2 text-left text-sm cursor-pointer hover:underline"
            >
              <span className="block break-words font-medium">
                {order.title}
              </span>
              <span className="mt-1 flex flex-wrap items-center gap-x-3 text-[var(--text-secondary)]">
                <StatusLabel status={status} />
                {formatDateTime(updatedAtMs)}
              </span>
            </button>
          );
        })}
      </section>

      <section>
        <h2 className="mb-3 text-xl font-medium">Hoạt động</h2>
        <ul className="space-y-4">
          {activities.map((activity, index) => (
            <li
              key={`${activity.orderTitle}-${index}`}
              className="flex items-start gap-2.5 text-sm"
            >
              <span className="w-8 h-8 shrink-0 rounded-full bg-[var(--bg-elevated)] flex items-center justify-center font-medium text-[var(--text-primary)]">
                {initialsOf(activity.actor)}
              </span>
              <span className="min-w-0">
                <span className="block break-words text-[var(--text-primary)]">
                  {activity.action}
                </span>
                <span className="block text-[var(--text-secondary)]">
                  {activity.orderTitle}, {formatDateTime(activity.timeMs)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-xl font-medium">Khách hàng</h2>
        <ul className="space-y-3">
          {customers.map((customer) => (
            <li key={customer} className="flex items-center gap-2.5 text-sm">
              <span className="w-8 h-8 shrink-0 rounded-full bg-[var(--bg-elevated)] flex items-center justify-center font-medium">
                {initialsOf(customer)}
              </span>
              <span className="text-[var(--text-primary)]">{customer}</span>
            </li>
          ))}
        </ul>
      </section>
    </aside>
  );
}
