import { formatNumber } from "../data/cutPlan";
import {
  computeEfficiencyAxis,
  EFFICIENCY_TARGET,
  EfficiencyEntry,
  formatPercent,
} from "../data/orderInsights";

const MAX_ROWS = 10;

function toPercent(value: number, min: number, max: number): number {
  const span = max - min;
  return span <= 0 ? 0 : Math.max(0, Math.min(100, ((value - min) / span) * 100));
}

function disambiguator(entry: EfficiencyEntry): string {
  return entry.fabricMeters !== null
    ? `${formatNumber(entry.fabricMeters, 0)}m`
    : `${entry.summary.nestedFileCount} tệp`;
}

interface EfficiencyDotPlotProps {
  entries: EfficiencyEntry[];
  averageUtilization: number | null;
  onOpenOrder: (orderId: string) => void;
}

export function EfficiencyDotPlot({
  entries,
  averageUtilization,
  onOpenOrder,
}: EfficiencyDotPlotProps) {
  const visible = entries.slice(0, MAX_ROWS);
  const axis = computeEfficiencyAxis(visible.map((entry) => entry.utilization));
  const targetPos = toPercent(EFFICIENCY_TARGET, axis.min, axis.max);
  const avgPos =
    averageUtilization !== null
      ? toPercent(averageUtilization, axis.min, axis.max)
      : null;
  const showAverage =
    avgPos !== null &&
    averageUtilization !== null &&
    Math.abs(averageUtilization - EFFICIENCY_TARGET) >= 0.4;

  const titleCounts = new Map<string, number>();
  for (const entry of visible) {
    titleCounts.set(
      entry.order.title,
      (titleCounts.get(entry.order.title) ?? 0) + 1
    );
  }

  return (
    <section className="panel p-4 flex flex-col">
      <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3">
        <h2 className="text-sm font-semibold text-[var(--text-primary)]">
          Phân bổ hiệu suất theo đơn
        </h2>
        <div className="flex items-center gap-3 text-[11px] text-[var(--text-secondary)] tabular-nums">
          <span className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="w-3 border-t border-dashed border-[var(--border-strong)]"
            />
            Mục tiêu {EFFICIENCY_TARGET}%
          </span>
          {averageUtilization !== null && (
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className="w-3 border-t border-ppj-navy/60 dark:border-blue-400/60"
              />
              TB {formatPercent(averageUtilization)}
            </span>
          )}
        </div>
      </div>

      {visible.length === 0 ? (
        <p className="py-8 text-center text-xs text-[var(--text-secondary)]">
          Chưa có đơn hàng nào có dữ liệu hiệu suất.
        </p>
      ) : (
        <div className="flex-1 flex flex-col">
          <div className="flex items-center gap-3 pb-1 border-b border-[var(--border-hairline)]">
            <span className="w-28 sm:w-36 shrink-0 text-[11px] text-[var(--text-secondary)]">
              Đơn hàng
            </span>
            <div className="flex-1 relative h-4">
              {axis.ticks.map((tick) => {
                const pos = toPercent(tick, axis.min, axis.max);
                return (
                  <span
                    key={tick}
                    style={{ left: `${pos}%` }}
                    className={`absolute top-0 text-[11px] tabular-nums text-[var(--text-secondary)] ${
                      pos === 0
                        ? "translate-x-0"
                        : pos === 100
                        ? "-translate-x-full"
                        : "-translate-x-1/2"
                    }`}
                  >
                    {tick}%
                  </span>
                );
              })}
            </div>
            <span className="w-28 sm:w-40 shrink-0 text-right text-[11px] text-[var(--text-secondary)]">
              U / lệch
            </span>
          </div>

          <div className="divide-y divide-[var(--border-hairline)]/60">
            {visible.map((entry) => {
              const pos = toPercent(entry.utilization, axis.min, axis.max);
              const belowTarget = entry.utilization < EFFICIENCY_TARGET;
              const isDuplicate = (titleCounts.get(entry.order.title) ?? 0) > 1;
              const deltaLabel = `${entry.deltaFromTarget >= 0 ? "+" : ""}${entry.deltaFromTarget.toFixed(1)}`;
              return (
                <button
                  key={entry.order.id}
                  type="button"
                  onClick={() => onOpenOrder(entry.order.id)}
                  className="w-full flex items-center gap-3 py-1.5 px-1.5 -mx-1.5 rounded-md hover:bg-[var(--bg-canvas)] cursor-pointer transition-colors group text-left"
                >
                  <span className="w-28 sm:w-36 shrink-0 truncate">
                    <span className="text-xs font-medium text-[var(--text-primary)] group-hover:text-[var(--btn-primary-bg)] dark:group-hover:text-blue-300">
                      {entry.order.title}
                    </span>
                    {isDuplicate && (
                      <span className="ml-1.5 text-[11px] text-[var(--text-secondary)] tabular-nums">
                        {disambiguator(entry)}
                      </span>
                    )}
                  </span>

                  <span className="flex-1 relative h-5 flex items-center">
                    <span
                      aria-hidden="true"
                      style={{ left: `${targetPos}%` }}
                      className="pointer-events-none absolute inset-y-0 border-l border-dashed border-[var(--border-strong)]"
                    />
                    {showAverage && avgPos !== null && (
                      <span
                        aria-hidden="true"
                        style={{ left: `${avgPos}%` }}
                        className="pointer-events-none absolute inset-y-0 border-l border-ppj-navy/40 dark:border-blue-400/40"
                      />
                    )}
                    <span
                      aria-hidden="true"
                      style={{ width: `${pos}%` }}
                      className={`h-[2px] rounded-full ${
                        belowTarget
                          ? "bg-ppj-red/40 dark:bg-red-400/45"
                          : "bg-ppj-navy/35 dark:bg-blue-400/40"
                      }`}
                    />
                    <span
                      aria-hidden="true"
                      style={{ left: `${pos}%` }}
                      className={`absolute w-2 h-2 rounded-full -translate-x-1/2 transition-transform group-hover:scale-125 ${
                        belowTarget
                          ? "bg-ppj-red dark:bg-red-400"
                          : "bg-ppj-navy dark:bg-blue-400"
                      }`}
                    />
                  </span>

                  <span className="w-28 sm:w-40 shrink-0 flex items-baseline justify-end gap-2 tabular-nums text-xs">
                    <span
                      className={`font-semibold ${
                        belowTarget
                          ? "text-ppj-red dark:text-red-400"
                          : "text-[var(--text-primary)]"
                      }`}
                    >
                      {formatPercent(entry.utilization)}
                    </span>
                    <span
                      className={`w-10 text-right text-[11px] ${
                        belowTarget
                          ? "text-ppj-red dark:text-red-400"
                          : "text-[var(--text-secondary)]"
                      }`}
                    >
                      {deltaLabel}
                    </span>
                    <span className="hidden sm:inline w-14 text-right text-[11px] text-[var(--text-secondary)]">
                      {entry.fabricMeters !== null
                        ? `${formatNumber(entry.fabricMeters, 0)} m`
                        : "—"}
                    </span>
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
