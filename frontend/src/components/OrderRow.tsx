import { formatPercent, summarizeOrder } from "../data/orderInsights";
import { OrderItem } from "../types/ppnest";
import { StatusLabel } from "./StatusLabel";

interface OrderRowProps {
  order: OrderItem;
  onOpenOrder: (orderId: string) => void;
  onOpenInNesting: (order: OrderItem) => void;
}

export function OrderRow({
  order,
  onOpenOrder,
  onOpenInNesting,
}: OrderRowProps) {
  const summary = summarizeOrder(order);
  const completed = summary.status === "completed";
  const facts = [
    order.customer,
    ...summary.facts,
    summary.progressLabel,
  ].filter(Boolean);
  const actionLabel = order.cutting
    ? completed
      ? "Xem kế hoạch"
      : "Lập kế hoạch"
    : completed
      ? "Xem sơ đồ"
      : "Xếp vải";

  return (
    <li className="panel p-4 flex flex-wrap items-center gap-x-8 gap-y-4">
      <div className="min-w-0 flex-1 basis-72">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="min-w-0 break-words text-base font-medium">
            {order.title}
          </span>
          <StatusLabel status={summary.status} />
        </div>
        <p className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm text-[var(--text-secondary)]">
          {facts.map((fact) => (
            <span key={fact}>{fact}</span>
          ))}
        </p>
      </div>
      <div className="w-32 shrink-0">
        <span className="block text-sm text-[var(--text-secondary)]">
          {summary.utilizationLabel}
        </span>
        {summary.averageUtilization === null ? (
          <span className="block text-base">Chưa có</span>
        ) : (
          <strong className="block text-display font-medium tabular-nums">
            {formatPercent(summary.averageUtilization)}
          </strong>
        )}
      </div>
      <button
        type="button"
        onClick={() =>
          completed || order.cutting
            ? onOpenOrder(order.id)
            : onOpenInNesting(order)
        }
        className={`pill w-40 ml-auto ${
          completed ? "bg-[var(--bg-elevated)]" : "pill-primary"
        }`}
      >
        {actionLabel}
      </button>
    </li>
  );
}
