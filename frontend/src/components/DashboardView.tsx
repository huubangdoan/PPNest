import { useMemo, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, CalendarDays, ChevronDown, Plus, Search } from "lucide-react";
import { formatNumber } from "../data/cutPlan";
import { buildDashboardAnalytics, DashboardAnalytics, formatPercent, ORDER_STATUSES, ORDER_STATUS_LABELS } from "../data/orderInsights";
import { OrderItem, OrderStatus, WorkspaceId } from "../types/ppnest";
import { EfficiencyDotPlot } from "./EfficiencyDotPlot";
import { OrderRow } from "./OrderRow";
import { EfficiencyChart, ProgressChart } from "./WorkshopCharts";

interface DashboardViewProps {
  orders: OrderItem[];
  onNavigate: (workspace: WorkspaceId) => void;
  onOpenOrder: (orderId: string) => void;
  loading: boolean;
}

function WorkshopMetrics({ analytics }: {analytics: DashboardAnalytics}) {
  const { counts, averageUtilization, totalFabricMeters, totalWasteMeters, wasteRatePercent, rankedEfficiency, totalMarkersOrFiles } = analytics;
  const metrics = [
    { kind: "orders", title: "Tổng đơn hàng", value: counts.total, unit: "", detail: `${counts.completed} đơn hoàn thành` },
    { kind: "efficiency", title: "Hiệu suất trung bình", value: formatPercent(averageUtilization), unit: "", detail: `${rankedEfficiency.length} đơn có kết quả` },
    { kind: "fabric", title: "Vải sử dụng", value: formatNumber(totalFabricMeters, 1), unit: "m", detail: `${formatNumber(totalMarkersOrFiles)} sơ đồ đã xếp` },
    { kind: "waste", title: "Vải thừa", value: formatNumber(totalWasteMeters, 1), unit: "m", detail: wasteRatePercent === null ? "Chưa có kết quả" : `${formatPercent(wasteRatePercent)} tổng lượng vải` },
  ] as const;

  return (
    <section aria-label="Chỉ số tổng quan" className="workshop-metrics">
      {metrics.map(({kind,title,value,unit,detail}) => (
        <article className="panel metric" key={kind}>
          <h2>{title}</h2>
          <div><strong>{value}</strong>{unit && <span> {unit}</span>}</div>
          <p>{detail}</p>
        </article>
      ))}
    </section>
  );
}

export function DashboardView({ orders, onNavigate, onOpenOrder, loading }: DashboardViewProps) {
  const [filter, setFilter] = useState<OrderStatus | "">("");
  const [query, setQuery] = useState("");
  const orderList = useRef<HTMLElement>(null);
  const analytics = useMemo(() => buildDashboardAnalytics(orders), [orders]);
  const {summaries, counts, rankedEfficiency, averageUtilization, insights} = analytics;
  const matching = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return orders.filter(order =>
      (!filter || summaries.get(order.id)?.status === filter) &&
      [order.title, order.customer, order.id].some(value => value.toLowerCase().includes(keyword))
    ).sort((a,b) => (summaries.get(b.id)?.updatedAtMs ?? 0) - (summaries.get(a.id)?.updatedAtMs ?? 0));
  }, [orders, summaries, filter, query]);

  function showOrders(status: OrderStatus | "") {
    setFilter(status);
    setQuery("");
    orderList.current?.focus({preventScroll: true});
    orderList.current?.scrollIntoView({block: "start", inline: "nearest"});
  }

  return (
    <div className="notion-container dashboard">
      <header className="dashboard-heading">
        <h1 className="workspace-heading">Tổng quan xưởng cắt</h1>
        <span className="work-date"><CalendarDays size={17} />
          {new Date().toLocaleDateString("vi-VN", { weekday: "long", day: "2-digit", month: "2-digit", year: "numeric" })}
        </span>
        <button type="button" className="pill pill-primary" onClick={() => onNavigate("cutting")}>
          <Plus size={19} /> Lập kế hoạch cắt
        </button>
      </header>

      {loading ? <div className="dashboard-loading animate-pulse" role="status" aria-label="Đang tải dữ liệu xưởng">
        <div className="workshop-metrics">{[1,2,3,4].map(i => <div key={i} className="panel h-32"/>)}</div>
        <div className="panel h-80 mt-5"/>
      </div> : <>
        <WorkshopMetrics analytics={analytics} />
        <div className="workshop-charts">
          <EfficiencyChart entries={rankedEfficiency} onOpenOrder={onOpenOrder} />
          <ProgressChart counts={counts} filter={filter} onFilter={showOrders} />
        </div>
        <section className="panel recent-orders" ref={orderList} tabIndex={-1}>
          <header className="section-title">
            <h2>{filter || query ? `Đơn hàng (${matching.length})` : "Đơn hàng gần đây"}</h2>
            <label className="table-search">
              <Search size={16} />
              <input type="search" aria-label="Tìm đơn hàng" placeholder="Tìm đơn hàng…" value={query} onChange={event => setQuery(event.target.value)} />
            </label>
            <label className="compact-select">
              <select aria-label="Lọc trạng thái đơn hàng" value={filter} onChange={event => setFilter(event.target.value as OrderStatus | "")}>
                <option value="">Tất cả trạng thái</option>
                {ORDER_STATUSES.map(status => <option key={status} value={status}>{ORDER_STATUS_LABELS[status]}</option>)}
              </select>
              <ChevronDown size={15} />
            </label>
            <button type="button" className="all-orders" onClick={() => onNavigate("orders")}>Xem tất cả <ArrowRight size={16} /></button>
          </header>
          {matching.length ? <>
            <div className="recent-grid recent-labels" aria-hidden="true">
              <span>Đơn hàng</span><span>Quy mô</span><span>Vải sử dụng</span><span>Hiệu suất</span>
              <span>Trạng thái</span><span>Cập nhật</span>
            </div>
            <ul>
              {matching.slice(0, filter || query ? matching.length : 6).map(order =>
                <OrderRow key={order.id} order={order} summary={summaries.get(order.id)!} onOpenOrder={onOpenOrder} />
              )}
            </ul>
          </> : <p className="p-8 text-center text-[var(--text-secondary)]">
            {orders.length ? "Không có đơn hàng khớp với bộ lọc." : "Tải tệp JSON trong Kế hoạch cắt để bắt đầu."}
          </p>}
        </section>
        {insights.length > 0 && <div className="workshop-detail">
          <EfficiencyDotPlot entries={rankedEfficiency} averageUtilization={averageUtilization} onOpenOrder={onOpenOrder} />
          <section className="panel p-5">
            <h2>Nhận định xưởng cắt</h2>
            {insights.map(insight => (
              <button type="button" key={insight.id} className="insight-link"
                onClick={() => insight.targetOrderId ? onOpenOrder(insight.targetOrderId) : showOrders(insight.filterStatus ?? "")}>
                <span><strong>{insight.headline}</strong><br/>{insight.detail}</span>
                <ArrowUpRight size={17} />
              </button>
            ))}
          </section>
        </div>}
      </>}
    </div>
  );
}
