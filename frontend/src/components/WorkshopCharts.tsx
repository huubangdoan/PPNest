import { useState } from "react";
import { ArrowRight, ChartSpline, ChevronDown, ClipboardCheck } from "lucide-react";
import { formatNumber } from "../data/cutPlan";
import {
  DashboardAnalytics,
  EFFICIENCY_TARGET,
  EfficiencyEntry,
  formatPercent,
  ORDER_STATUS_LABELS,
} from "../data/orderInsights";
import { OrderStatus } from "../types/ppnest";

type SortMode = "recent" | "top" | "lowest";

function buildAxis(entries: EfficiencyEntry[]) {
  const values = [EFFICIENCY_TARGET, ...entries.map((entry) => entry.utilization)];
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const step = [1, 2, 3, 5, 10, 15, 20, 25].find((s) => maxVal - minVal <= s * 3.3) ?? 25;
  const mid = Math.round((minVal + maxVal) / 2);
  const base = Math.max(
    0,
    Math.ceil(maxVal - 4 * step),
    Math.min(100 - 4 * step, Math.floor(minVal), mid - 2 * step)
  );
  return {
    ticks: Array.from({ length: 5 }, (_, i) => base + i * step),
    y: (val: number) => 100 - ((val - base) * 25) / step,
  };
}

interface EfficiencyChartProps {
  entries: EfficiencyEntry[];
  onOpenOrder: (orderId: string) => void;
}

export function EfficiencyChart({ entries, onOpenOrder }: EfficiencyChartProps) {
  const [sortMode, setSortMode] = useState<SortMode>("recent");
  const sorted = [...entries];
  if (sortMode === "recent") {
    sorted.sort((a, b) => b.summary.updatedAtMs - a.summary.updatedAtMs);
  } else if (sortMode === "lowest") {
    sorted.reverse();
  }
  const shown = sorted.slice(0, 8);
  if (sortMode === "recent") shown.reverse();

  const axis = buildAxis(shown);
  const points = shown.map((entry, index) => ({
    entry,
    x: shown.length === 1 ? 50 : (index * 100) / (shown.length - 1),
    y: axis.y(entry.utilization),
  }));
  const path = points
    .map(({ x, y }, index) => {
      if (!index) return `M ${x} ${y}`;
      const prev = points[index - 1];
      const dx = (x - prev.x) * 0.42;
      return `C ${prev.x + dx} ${prev.y} ${x - dx} ${y} ${x} ${y}`;
    })
    .join(" ");

  return (
    <section className="panel efficiency-chart">
      <header className="section-title">
        <h2>Hiệu suất theo đơn</h2>
        <label className="compact-select">
          <select
            aria-label="Sắp xếp biểu đồ"
            value={sortMode}
            onChange={(event) => setSortMode(event.target.value as SortMode)}
          >
            <option value="recent">Gần đây</option>
            <option value="top">Cao nhất</option>
            <option value="lowest">Thấp nhất</option>
          </select>
          <ChevronDown size={15} />
        </label>
      </header>

      {points.length ? (
        <>
          <div className="plot-key">
            <span>Hiệu suất giác</span>
            <span>Mục tiêu {EFFICIENCY_TARGET}%</span>
          </div>
          <div className="plot">
            {axis.ticks.map((tick) => (
              <div key={tick} className="plot-grid" style={{ top: `${axis.y(tick)}%` }}>
                <span>{tick}%</span>
              </div>
            ))}
            <div className="plot-target" style={{ top: `${axis.y(EFFICIENCY_TARGET)}%` }} />
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {points.length > 1 && (
                <path d={`${path} L 100 100 H 0 Z`} fill="currentColor" fillOpacity="0.075" />
              )}
              <path
                d={path}
                stroke="currentColor"
                strokeWidth="3"
                fill="none"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            {points.map(({ entry, x, y }, index) => (
              <button
                key={entry.order.id}
                type="button"
                className="plot-column"
                style={{ left: `${x}%`, width: `${100 / points.length}%` }}
                onClick={() => onOpenOrder(entry.order.id)}
                aria-label={`Mở ${entry.order.title}, ${formatPercent(entry.utilization)}, ${formatNumber(entry.fabricMeters ?? 0, 1)} m`}
              >
                <span className="plot-point" style={{ top: `${y}%` }}>
                  <span className="plot-tip" style={{ transform: `translateX(-${x}%)` }}>
                    {entry.order.title} · {formatPercent(entry.utilization)}
                    {entry.fabricMeters !== null && (
                      <small>{formatNumber(entry.fabricMeters, 1)} m vải</small>
                    )}
                  </span>
                </span>
                <span className="plot-label">
                  <span>{entry.order.title}</span>
                  <span>
                    {entry.order.title.replace(/^set_0*(?=\d+$)/, "#") || index + 1}
                  </span>
                </span>
              </button>
            ))}
          </div>
        </>
      ) : (
        <div className="chart-empty">
          <ChartSpline size={36} />
          Lập kế hoạch cắt để xem hiệu suất từng đơn.
        </div>
      )}
    </section>
  );
}

const RING_SEGMENTS: { status: OrderStatus; color: string }[] = [
  { status: "completed", color: "var(--color-signal-blue)" },
  { status: "processing", color: "var(--color-coral)" },
  { status: "pending", color: "var(--color-marigold)" },
];

interface ProgressChartProps {
  counts: DashboardAnalytics["counts"];
  filter: OrderStatus | "";
  onFilter: (status: OrderStatus | "") => void;
}

export function ProgressChart({ counts, filter, onFilter }: ProgressChartProps) {
  const total = counts.total;
  const gap = RING_SEGMENTS.filter(({ status }) => counts[status]).length > 1 ? 0.85 : 0;

  return (
    <section className="panel progress-chart">
      <h2>Trạng thái đơn hàng</h2>
      <div className="progress-breakdown">
        <div className="order-ring">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle
              cx="50"
              cy="50"
              r="42"
              fill="none"
              stroke="var(--track)"
              strokeWidth="13"
            />
            {total > 0 &&
              RING_SEGMENTS.map(({ status, color }, index) => {
                const preceding = RING_SEGMENTS.slice(0, index).reduce(
                  (sum, item) => sum + counts[item.status],
                  0
                );
                const share = (100 * counts[status]) / total;
                const trim = Math.min(share * 0.2, gap);
                return (
                  <circle
                    key={status}
                    cx="50"
                    cy="50"
                    r="42"
                    fill="none"
                    stroke={color}
                    pathLength="100"
                    strokeDasharray={`${share - trim} 100`}
                    strokeDashoffset={(-preceding * 100) / total - trim / 2}
                    strokeWidth={filter === status ? 16 : 13}
                    opacity={!filter || status === filter ? 1 : 0.35}
                  />
                );
              })}
          </svg>
          <strong>{total}</strong>
          <span>Đơn hàng</span>
        </div>
        <div className="ring-key">
          {RING_SEGMENTS.map(({ status, color }) => (
            <button
              key={status}
              type="button"
              aria-pressed={filter === status}
              onClick={() => onFilter(filter === status ? "" : status)}
            >
              <i style={{ background: color }} />
              {ORDER_STATUS_LABELS[status]}
              <strong>{counts[status]}</strong>
            </button>
          ))}
        </div>
      </div>
      <button
        type="button"
        className="queue-link"
        onClick={() =>
          onFilter(counts.pending ? "pending" : counts.processing ? "processing" : "")
        }
      >
        <ClipboardCheck size={17} />
        {counts.pending
          ? "Xem đơn chờ xếp"
          : counts.processing
          ? "Xem đơn đang xếp"
          : "Xem các đơn hàng"}
        <ArrowRight size={16} />
      </button>
    </section>
  );
}
