import { ChevronRight, FileJson, FolderOpen } from "lucide-react";
import { formatNumber } from "../data/cutPlan";
import { formatDateTime, formatPercent, OrderSummary } from "../data/orderInsights";
import { OrderItem } from "../types/ppnest";
import { StatusLabel } from "./StatusLabel";

interface OrderRowProps {
  order: OrderItem;
  summary: OrderSummary;
  onOpenOrder: (orderId: string) => void;
}

export function OrderRow({ order, summary, onOpenOrder }: OrderRowProps) {
  const Icon = order.cutting ? FileJson : FolderOpen;
  const { averageUtilization, fabricMeters, updatedAtMs } = summary;
  return (
    <li>
      <button type="button" className="recent-grid" onClick={() => onOpenOrder(order.id)}>
        <span className="row-name">
          <Icon size={18} />
          <span className="truncate">{order.title}</span>
        </span>
        <span>{order.cutting ? `${formatNumber(summary.productCount)} sản phẩm` : `${formatNumber(summary.fileCount)} tệp`}</span>
        <span>{fabricMeters !== null ? formatNumber(fabricMeters, 1) + " m" : "—"}</span>
        <span className="row-efficiency">
          {averageUtilization !== null && <span><i style={{width: Math.min(100, averageUtilization) + "%"}} /></span>}
          {formatPercent(averageUtilization)}
        </span>
        <span><StatusLabel status={summary.status}/></span>
        <span>{updatedAtMs ? formatDateTime(updatedAtMs) : "—"}</span>
        <ChevronRight size={17} />
      </button>
    </li>
  );
}
