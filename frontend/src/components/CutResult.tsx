import { ReactNode, useMemo, useState } from "react";
import { Box, Check, ChevronDown, Download, FileText, ListChecks, LayoutGrid, Table2, TriangleAlert } from "lucide-react";
import {
  formatNumber,
  inspectPlan,
  listIndicators,
  listLimits,
  markerFabricMeters,
  measurePlan,
  orderedSizes,
} from "../data/cutPlan";
import {
  colorOfSize,
  downloadMarker,
  downloadReport,
  downloadResult,
} from "../data/cutReport";
import { CutOrder, Marker, PlanResult } from "../types/cutting";
import { MarkerDrawing } from "./MarkerDrawing";
import { MarkerEditor } from "./MarkerEditor";
import { MarkerPreview } from "./MarkerPreview";
import { OdometerText } from "./OdometerText";

interface CutResultProps {
  order: CutOrder;
  result: PlanResult;
  onChangeMarker: (planIndex: number, marker: Marker) => void;
  simulationSlot?: ReactNode;
}

const VISIBLE_ISSUE_COUNT = 5;

type ResultTab = "plan" | "markers" | "indicators" | "3d";

export function CutResult({
  order,
  result,
  onChangeMarker,
  simulationSlot,
}: CutResultProps) {
  const { data } = order;
  const { settings, plans, recommendedIndex, elapsedSec } = result;
  const [planIndex, setPlanIndex] = useState(recommendedIndex);
  const [activeTab, setActiveTab] = useState<ResultTab>("plan");
  const [editingId, setEditingId] = useState<number | null>(null);
  const isWholeOrder = settings.mode === "plan";
  const sizes = orderedSizes(data.order);

  const allFigures = useMemo(
    () => plans.map((plan) => measurePlan(plan, data.W)),
    [plans, data.W]
  );
  const minFabricMeters = useMemo(
    () => Math.min(...allFigures.map((item) => item.fabricMeters)),
    [allFigures]
  );
  const plan = plans[planIndex];
  const figures = allFigures[planIndex];
  const issues = useMemo(
    () => inspectPlan(plan, data, settings),
    [plan, data, settings]
  );

  const tabs = [
    { id: "plan", name: isWholeOrder ? "Bảng cắt" : "Số bộ", Icon: Table2 },
    { id: "markers", name: `Sơ đồ giác (${plan.markers.length})`, compact: `Sơ đồ (${plan.markers.length})`, Icon: LayoutGrid },
    { id: "indicators", name: "8 chỉ tiêu", Icon: ListChecks },
    { id: "3d", name: "Mô phỏng 3D", compact: "3D", Icon: Box },
  ] as const;
  const limits = listLimits(settings, figures);
  const sameSource = limits.every(limit => limit.source === limits[0].source);
  const limitsTitle = !sameSource ? "Giới hạn" : settings.maxLayers === null ? "Đề xuất" : "Bạn đã đặt";
  const limitText = limits.map((limit, index) => {
    const suffix = ["/bàn", "/sơ đồ", ""][index];
    const source = sameSource ? "" : ` (${limit.source})`;
    return `${limit.value}${suffix}${source}`;
  }).join(" · ");

  return (
    <div className="cut-results space-y-4">
      <section className="panel cut-summary">
        <div className="result-tools">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            {isWholeOrder ? (
              <label className="plan-picker">
                <span>{plan.name}</span>
                <ChevronDown size={16} />
                <select aria-label="Phương án cắt" value={planIndex}
                  onChange={event => {
                    setPlanIndex(Number(event.target.value));
                    setEditingId(null);
                  }}>
                  {plans.map((option, index) => {
                    const stats = allFigures[index];
                    const diff = stats.fabricMeters - minFabricMeters;
                    return (
                      <option key={index} value={index}>
                        {option.name}{index === recommendedIndex ? " (đề xuất)" : ""}
                        {" · "}{formatNumber(stats.efficiency, 2)}%
                        {" · "}{formatNumber(stats.fabricMeters, 1)} m
                        {diff > 0.05 ? ` (+${formatNumber(diff, 1)} m)` : ""}
                        {" · "}{stats.markerCount} sơ đồ
                      </option>
                    );
                  })}
                </select>
              </label>
            ) : (
              <h2 className="font-semibold">Giác theo tỉ lệ</h2>
            )}
            <span
              className={`tag-pill ${
                issues.length === 0
                  ? "bg-[var(--success-bg)] text-[var(--success)]"
                  : "bg-ppj-red-tint text-ppj-red"
              }`}
            >
              {issues.length === 0 ? (
                <Check className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <TriangleAlert className="w-3.5 h-3.5 shrink-0" />
              )}
              {issues.length === 0
                ? "Hợp lệ"
                : `${issues.length} lỗi cần kiểm tra`}
            </span>
          </div>
          <div className="cut-exports">
            <button type="button" onClick={() => downloadReport(order, result, plan)}>
              <FileText size={16} /> Tải báo cáo
            </button>
            <button type="button" disabled={issues.length > 0}
              onClick={() => downloadResult(order, plan)}>
              <Download size={16} /> Xuất JSON
            </button>
          </div>
        </div>
        {issues.slice(0, VISIBLE_ISSUE_COUNT).map(issue => (
          <p key={issue} className="px-5 pt-2 text-sm text-ppj-red">{issue}</p>
        ))}
        <div className="result-facts">
          <h2>
            <OdometerText value={`${formatNumber(figures.efficiency, 2)}%`} />
            <span>hiệu suất</span>
          </h2>
          {isWholeOrder ? (
            <>
              <p><strong>{formatNumber(figures.fabricMeters, 2)} m</strong> vải</p>
              <p><strong>{figures.spreadCount}</strong> bàn trải</p>
            </>
          ) : (
            <>
              <p><strong>{formatNumber(figures.longestMarkerMm / 1000, 2)} m</strong> chiều dài</p>
              <p><strong>{figures.largestSetCount}</strong> bộ</p>
              <p><strong>{formatNumber(elapsedSec / 60, 2)}</strong> phút</p>
            </>
          )}
        </div>
        {isWholeOrder && (
          <p className="result-limits">
            {limitsTitle} · {limitText}
          </p>
        )}
        <div className="cut-tabs" role="group" aria-label="Chế độ xem kết quả">
          {tabs.map(tab => {
            const { id, name, Icon } = tab;
            if (id === "indicators" && !isWholeOrder) return null;
            if (id === "3d" && !simulationSlot) return null;
            return (
              <button type="button" key={id} aria-label={name} aria-pressed={activeTab === id}
                onClick={() => {
                  setActiveTab(id);
                  if (id !== "markers") setEditingId(null);
                }}>
                <Icon size={16} />
                {"compact" in tab ? (
                  <>
                    <span className="tab-full">{name}</span>
                    <span className="tab-short">{tab.compact}</span>
                  </>
                ) : name}
              </button>
            );
          })}
        </div>
        {activeTab === "plan" && (
          <div className="cut-table overflow-x-auto" role="region" aria-label="Bảng chi tiết cắt" tabIndex={0}>
            <table className="w-full text-sm tabular-nums whitespace-nowrap">
              <thead className="text-[var(--text-secondary)]">
                <tr>
                  <th className="py-2 pr-4 text-left font-medium">Sơ đồ</th>
                  {sizes.map((size) => (
                    <th key={size} className="px-3 text-right font-medium">
                      <span
                        className="mr-1.5 inline-block h-2.5 w-2.5 rounded-xs"
                        style={{ backgroundColor: colorOfSize(size) }}
                      />
                      {size}
                    </th>
                  ))}
                  {isWholeOrder && (
                    <>
                      <th className="px-3 text-right font-medium">
                        Lớp/bàn
                      </th>
                      <th className="px-3 text-right font-medium">Số bàn</th>
                    </>
                  )}
                  <th className="px-3 text-right font-medium">Dài (m)</th>
                  {isWholeOrder && (
                    <th className="px-3 text-right font-medium">
                      Vải (m)
                    </th>
                  )}
                  <th className="pl-3 text-right font-medium">Hiệu suất</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {plan.markers.map((marker, index) => (
                  <tr
                    key={marker.marker_id}
                    className="hover:bg-[var(--bg-canvas)]/70 transition-colors"
                  >
                    <td className="py-2.5 pr-4">{marker.marker_id}</td>
                    {sizes.map((size) => (
                      <td key={size} className="px-3 text-right">
                        {marker.counts[size] ?? 0}
                      </td>
                    ))}
                    {isWholeOrder && (
                      <>
                        <td className="px-3 text-right">
                          {marker.spreads.join(" + ")}
                        </td>
                        <td className="px-3 text-right">
                          {marker.spreads.length}
                        </td>
                      </>
                    )}
                    <td className="px-3 text-right">
                      {formatNumber(figures.markers[index].lengthMm / 1000, 2)}
                    </td>
                    {isWholeOrder && (
                      <td className="px-3 text-right">
                        {formatNumber(
                          markerFabricMeters(figures.markers[index]),
                          2
                        )}
                      </td>
                    )}
                    <td className="pl-3 text-right">
                      {formatNumber(figures.markers[index].efficiency, 2)}%
                    </td>
                  </tr>
                ))}
              </tbody>
              {isWholeOrder && (
                <tfoot className="border-t-2 border-[var(--border-hairline)]">
                  <tr className="font-medium">
                    <td className="py-2 pr-4">Cắt / đặt</td>
                    {sizes.map((size) => (
                      <td key={size} className="px-3 text-right">
                        {figures.produced[size] ?? 0}/{data.order[size]}
                      </td>
                    ))}
                    <td className="px-3" />
                    <td className="px-3 text-right">{figures.spreadCount}</td>
                    <td className="px-3" />
                    <td className="px-3 text-right">
                      {formatNumber(figures.fabricMeters, 2)}
                    </td>
                    <td className="pl-3 text-right">
                      {formatNumber(figures.efficiency, 2)}%
                    </td>
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </section>

      {activeTab === "indicators" && (
        <section className="panel p-5">
          <table className="indicator-table w-full text-sm" aria-label="8 chỉ tiêu kỹ thuật">
            <tbody>
              {listIndicators(plan, figures, elapsedSec).map(
                (indicator) => (
                  <tr key={indicator.label} className="align-top">
                    <th
                      scope="row"
                      className="w-2/5 py-2 pr-4 text-left font-normal text-[var(--text-secondary)] sm:w-64"
                    >
                      {indicator.label}
                    </th>
                    <td className="py-2 font-medium tabular-nums">
                      <span className="flex flex-wrap gap-x-6 gap-y-1">
                        {indicator.values.map((value) => (
                          <span key={value}>{value}</span>
                        ))}
                      </span>
                    </td>
                  </tr>
                )
              )}
            </tbody>
          </table>
        </section>
      )}

      {activeTab === "markers" && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 px-1 text-xs text-[var(--text-secondary)]">
            <span className="font-medium text-[var(--text-primary)]">
              Chú giải cỡ:
            </span>
            {sizes.map((size) => (
              <span
                key={size}
                className="tag-pill bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-primary)] !py-0.5 !px-2.5"
              >
                <span
                  className="inline-block w-2.5 h-2.5 rounded-xs"
                  style={{ backgroundColor: colorOfSize(size) }}
                />
                {size}
              </span>
            ))}
          </div>
          {plan.markers.map((marker, index) =>
            marker.marker_id === editingId ? (
              <MarkerEditor
                key={`${planIndex}-${marker.marker_id}`}
                marker={marker}
                data={data}
                settings={settings}
                onClose={() => setEditingId(null)}
                onSave={(edited) => {
                  onChangeMarker(planIndex, edited);
                  setEditingId(null);
                }}
              />
            ) : (
              <section
                key={`${planIndex}-${marker.marker_id}`}
                className="panel p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h3 className="text-base font-medium">
                    Sơ đồ {marker.marker_id}: dài{" "}
                    {formatNumber(figures.markers[index].lengthMm / 1000, 2)} m,
                    hiệu suất {formatNumber(figures.markers[index].efficiency, 2)}
                    %
                  </h3>
                  <div className="flex flex-wrap gap-1">
                    <MarkerPreview marker={marker} width={data.W} lengthMm={figures.markers[index].lengthMm} />
                    <button
                      type="button"
                      onClick={() =>
                        downloadMarker(
                          order,
                          marker,
                          figures.markers[index].lengthMm
                        )
                      }
                      className="pill pill-soft"
                    >
                      Tải hình
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingId(marker.marker_id)}
                      className="pill pill-soft"
                    >
                      Chỉnh tay
                    </button>
                  </div>
                </div>
                <MarkerDrawing
                  label={`Sơ đồ ${marker.marker_id}`}
                  placements={marker.placements}
                  width={data.W}
                  lengthMm={figures.markers[index].lengthMm}
                  scaleLengthMm={Math.max(figures.longestMarkerMm, data.W * 4)}
                  showRuler
                />
              </section>
            )
          )}
        </div>
      )}

      {activeTab === "3d" && simulationSlot}
    </div>
  );
}
