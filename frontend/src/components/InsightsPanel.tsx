import { CheckCircle2, Clock3, LoaderCircle } from "lucide-react";
import {
  newestFirst,
  ORDER_STATUS_LABELS,
  piecesByCustomer,
  recentActivities,
} from "../data/orderInsights";
import { OrderItem, OrderStatus } from "../types/ppnest";

interface InsightsPanelProps {
  orders: OrderItem[];
  onOpenOrder: (orderId: string) => void;
}

const STATUS_ICONS: Record<OrderStatus, typeof Clock3> = {
  completed: CheckCircle2,
  processing: LoaderCircle,
  pending: Clock3,
};

const NOTIFICATION_LIMIT = 4;
const ACTIVITY_LIMIT = 5;
const CUSTOMER_LIMIT = 6;

function initialsOf(name: string): string {
  const words = name.replace(/\(.*\)/, "").trim().split(/\s+/);
  return words
    .slice(-2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
}

export function InsightsPanel({ orders, onOpenOrder }: InsightsPanelProps) {
  const notifications = newestFirst(orders).slice(0, NOTIFICATION_LIMIT);
  const activities = recentActivities(orders, ACTIVITY_LIMIT);
  const customers = piecesByCustomer(orders).slice(0, CUSTOMER_LIMIT);

  return (
    <aside
      aria-label="Thông báo và hoạt động"
      className="absolute inset-y-0 right-0 z-20 w-64 shrink-0 overflow-y-auto bg-[var(--bg-canvas)] border-l border-[var(--border-subtle)] p-4 space-y-7 shadow-xl xl:static xl:shadow-none"
    >
      <section>
        <h2 className="mb-2 text-sm font-semibold">Thông báo</h2>
        {notifications.map((order) => {
          const Icon = STATUS_ICONS[order.status];
          return (
            <button
              key={order.id}
              type="button"
              onClick={() => onOpenOrder(order.id)}
              className="w-full flex items-start gap-2.5 rounded-xl p-2 -mx-2 text-left hover:bg-[var(--bg-elevated)] cursor-pointer"
            >
              <span
                className={`status-badge ${order.status} w-7 h-7 justify-center !p-0`}
              >
                <Icon className="w-4 h-4" />
              </span>
              <span className="min-w-0 text-xs">
                <span className="block truncate text-[var(--text-primary)]">
                  {ORDER_STATUS_LABELS[order.status]}: {order.title}
                </span>
                <span className="block text-[var(--text-secondary)]">
                  {order.updatedAt}
                </span>
              </span>
            </button>
          );
        })}
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold">Hoạt động</h2>
        <ul className="space-y-4">
          {activities.map((activity, index) => (
            <li
              key={`${activity.orderId}-${index}`}
              className="flex items-start gap-2.5 text-xs"
            >
              <span className="w-7 h-7 shrink-0 rounded-full bg-[var(--stat-lavender)] flex items-center justify-center font-medium text-[var(--text-primary)]">
                {initialsOf(activity.actor)}
              </span>
              <span className="min-w-0">
                <span className="block break-words text-[var(--text-primary)]">
                  {activity.action}
                </span>
                <span className="block text-[var(--text-secondary)]">
                  {activity.actor}, {activity.timeLabel}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold">Khách hàng</h2>
        <ul className="space-y-3">
          {customers.map((customer) => (
            <li key={customer.key} className="flex items-center gap-2.5 text-xs">
              <span className="w-7 h-7 shrink-0 rounded-full bg-[var(--stat-sky)] flex items-center justify-center font-medium">
                {initialsOf(customer.label)}
              </span>
              <span className="text-[var(--text-primary)]">
                {customer.label}
              </span>
            </li>
          ))}
        </ul>
      </section>
    </aside>
  );
}
