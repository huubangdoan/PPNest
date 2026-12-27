import { useMemo, useRef, useState } from "react";
import { ArrowRight, ArrowUpRight, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Plus, Search } from "lucide-react";
import { formatNumber } from "../data/cutPlan";
import { buildDashboardAnalytics, DashboardAnalytics, formatDateTime, formatPercent, ORDER_STATUSES, ORDER_STATUS_LABELS } from "../data/orderInsights";
import { OrderItem, OrderStatus, WorkspaceId } from "../types/ppnest";
import { EfficiencyDotPlot } from "./EfficiencyDotPlot";
import { OrderRow } from "./OrderRow";
import { TeamMembers } from "./TeamMembers";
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
    {
      kind: "efficiency",
      title: "Hiệu suất trung bình",
      value: formatPercent(averageUtilization),
      unit: "",
      detail:
        analytics.distinctFileCount > 0 &&
        analytics.distinctFileCount < analytics.totalCompletedRuns
          ? `${analytics.distinctFileCount} tệp (${analytics.totalCompletedRuns} kết quả)`
          : `${rankedEfficiency.length} đơn có kết quả`,
    },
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

function ActivityCalendar({ orders, analytics, onOpenOrder, onNavigate }: Omit<DashboardViewProps, "loading"> & { analytics: DashboardAnalytics }) {
  const today = new Date();
  const [month, setMonth] = useState(() => new Date(today.getFullYear(), today.getMonth(), 1));
  const [selected, setSelected] = useState<number | null>(null);
  const year = month.getFullYear();
  const index = month.getMonth();
  const days = new Date(year, index + 1, 0).getDate();
  const entries = orders.map(order => ({
    order,
    time: analytics.summaries.get(order.id)?.updatedAtMs ?? 0,
  })).filter(entry => entry.time).sort((a,b) => b.time - a.time);
  const daily = entries.filter(({time}) => {
    const date = new Date(time);
    return date.getFullYear() === year && date.getMonth() === index;
  });
  const activeDays = new Set(daily.map(({time}) => new Date(time).getDate()));
  const activity = selected ? daily.filter(({time}) => new Date(time).getDate() === selected) : entries.slice(0,5);
  function move(offset: number) {
    setMonth(new Date(year, index + offset, 1));
    setSelected(null);
  }
  return (
    <aside className="activity-side">
      <h2>Lịch cập nhật</h2>
      <div className="month-bar">
        <strong aria-live="polite">Tháng {index + 1}, {year}</strong>
        <button type="button" aria-label="Tháng trước" onClick={() => move(-1)}><ChevronLeft size={16}/></button>
        <button type="button" aria-label="Tháng sau" onClick={() => move(1)}><ChevronRight size={16}/></button>
      </div>
      <div className="day-grid">
        {["T2","T3","T4","T5","T6","T7","CN"].map(day => <span key={day}>{day}</span>)}
        {Array.from({length:days}, (_,i) => {
          const day = i + 1;
          const current = today.toDateString() === new Date(year,index,day).toDateString();
          return <button key={day} type="button" style={i ? undefined : {gridColumnStart: (month.getDay()+6)%7+1}}
            aria-pressed={day === selected} aria-current={current ? "date" : undefined}
            aria-label={`Ngày ${day}/${index+1}/${year}${activeDays.has(day) ? ", có cập nhật" : ""}`}
            data-activity={activeDays.has(day)} onClick={() => setSelected(day === selected ? null : day)}>{day}</button>;
        })}
      </div>
      <header>
        <h2>{selected ? `Ngày ${selected}/${index+1}` : "Hoạt động"}</h2>
        <button type="button" onClick={() => selected ? setSelected(null) : onNavigate("orders")}>{selected ? "Bỏ lọc" : "Xem tất cả"}</button>
      </header>
      {!activity.length && <p className="text-sm text-[var(--text-secondary)]">Chưa có đơn cập nhật.</p>}
      {activity.map(({order,time}) => (
        <button type="button" className="activity-entry" key={order.id} onClick={() => onOpenOrder(order.id)}>
          <span aria-hidden="true">{order.title.match(/\d{2}$/)?.[0] ?? order.title.slice(0,2).toUpperCase()}</span>
          <span className="min-w-0"><strong className="block truncate">{order.title}</strong><small>{formatDateTime(time)}</small></span>
        </button>
      ))}
    </aside>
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
        <div className="overview-grid">
          <div className="overview-main">
            <section className="workshop-banner">
              <div>
                <p>PPNest · Xưởng cắt</p>
                <h2>{counts.pending ? `${counts.pending} đơn đang chờ xếp` : "Không có đơn chờ xếp"}</h2>
                <button type="button" onClick={() => showOrders(counts.pending ? "pending" : "")}>
                  {counts.pending ? "Xem đơn chờ xếp" : "Xem danh sách đơn"} <ArrowRight size={16} />
                </button>
              </div>
              <div className="completion">
                <svg viewBox="0 0 100 100" aria-hidden="true" fill="none" strokeWidth="6">
                  <circle cx="50" cy="50" r="46" stroke="#fff" strokeOpacity="0.24" />
                  <circle cx="50" cy="50" r="46" stroke="#fff" pathLength="100"
                    strokeDasharray={`${counts.total ? counts.completed / counts.total * 100 : 0} 100`} />
                </svg>
                <strong>{counts.completed}/{counts.total}</strong>hoàn thành
              </div>
            </section>
            <WorkshopMetrics analytics={analytics} />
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
              {matching.length ?
                <ul>
                  {matching.slice(0, filter || query ? matching.length : 3).map(order =>
                    <OrderRow key={order.id} order={order} summary={summaries.get(order.id)!} onOpenOrder={onOpenOrder} />
                  )}
                </ul>
              : <p className="p-8 text-center text-[var(--text-secondary)]">
                {orders.length ? "Không có đơn hàng khớp với bộ lọc." : "Tải tệp JSON trong Kế hoạch cắt để bắt đầu."}
              </p>}
            </section>
            <div className="workshop-charts">
              <EfficiencyChart entries={rankedEfficiency} onOpenOrder={onOpenOrder} />
              <ProgressChart counts={counts} filter={filter} onFilter={showOrders} />
            </div>
          </div>
          <ActivityCalendar orders={orders} analytics={analytics} onOpenOrder={onOpenOrder} onNavigate={onNavigate} />
        </div>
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
      <TeamMembers variant="panel" />
    </div>
  );
}
