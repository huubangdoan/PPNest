import { Circle, CircleCheck, CircleDashed } from "lucide-react";
import { ORDER_STATUS_LABELS } from "../data/orderInsights";
import { OrderStatus } from "../types/ppnest";

const STATUS_ICONS: Record<OrderStatus, typeof Circle> = {
  pending: Circle,
  processing: CircleDashed,
  completed: CircleCheck,
};

export function StatusLabel({ status }: { status: OrderStatus }) {
  const Icon = STATUS_ICONS[status];
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-sm">
      <Icon aria-hidden="true" className="w-4 h-4" />
      {ORDER_STATUS_LABELS[status]}
    </span>
  );
}
