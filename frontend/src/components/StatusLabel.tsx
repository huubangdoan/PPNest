import { ORDER_STATUS_LABELS } from "../data/orderInsights";
import { OrderStatus } from "../types/ppnest";

export function StatusLabel({ status }: { status: OrderStatus }) {
  return <span className={`status ${status}`}>{ORDER_STATUS_LABELS[status]}</span>;
}
