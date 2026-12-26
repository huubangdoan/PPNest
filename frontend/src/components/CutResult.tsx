import { useMemo, useState } from "react";
import { Check, TriangleAlert } from "lucide-react";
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

interface CutResultProps {
  order: CutOrder;
  result: PlanResult;
  onChangeMarker: (planIndex: number, marker: Marker) => void;
}

const VISIBLE_ISSUE_COUNT = 5;

export function CutResult({ order, result, onChangeMarker }: CutResultProps) {
  const { data } = order;
  const { settings, plans, recommendedIndex, elapsedSec } = result;
  const [planIndex, setPlanIndex] = useState(recommendedIndex);
  const [editingId, setEditingId] = useState<number | null>(null);
  const isWholeOrder = settings.mode === "plan";
  const sizes = orderedSizes(data.order);

  const allFigures = useMemo(
    () => plans.map((plan) => measurePlan(plan, data.W)),
    [plans, data.W]
  );
  const plan = plans[planIndex];
  const figures = allFigures[planIndex];
  const issues = useMemo(
    () => inspectPlan(plan, data, settings),
    [plan, data, settings]
  );

  const markerFacts = [
    {
      label: "Chiều dài sơ đồ",
      value: `${formatNumber(figures.longestMarkerMm / 1000, 2)} m`,
    },
    { label: "Số bộ", value: `${figures.largestSetCount} bộ` },
    {
      label: "Thời gian xử lý",
      value: `${formatNumber(elapsedSec / 60, 2)} phút`,
    },
  ];

  return (
    <div className="space-y-1">
      {isWholeOrder && (
        <div
          role="group"
          aria-label="Các phương án"
          className="grid gap-1 sm:grid-cols-3"
        >
          {plans.map((option, index) => {
            const active = index === planIndex;
            return (
              <button
                key={index}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  setPlanIndex(index);
                  setEditingId(null);
                }}
                className={`panel p-4 text-left cursor-pointer hover:opacity-80 ${
                  active
                    ? "!bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)]"
                    : ""
                }`}
              >
                <span className="block text-sm">
                  Phương án {index + 1}: {option.name}
                  {index === recommendedIndex && ", được chọn"}
                </span>
                <span className="mt-1 block text-display font-medium tabular-nums">
                  {formatNumber(allFigures[index].efficiency, 2)}%
                </span>
                <span className="block text-sm">
                  {formatNumber(allFigures[index].fabricMeters, 1)} m vải,{" "}
                  {allFigures[index].markerCount} sơ đồ
                </span>
              </button>
            );
          })}
        </div>
      )}

      <section className="panel p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-medium">
              {isWholeOrder
                ? "Hiệu suất toàn đơn hàng"
                : "Hiệu suất giác sơ đồ"}{" "}
              {formatNumber(figures.efficiency, 2)}%
            </h2>
            <p className="mt-2 flex items-center gap-2 text-sm">
              {issues.length === 0 ? (
                <Check className="w-4 h-4 shrink-0" />
              ) : (
                <TriangleAlert className="w-4 h-4 shrink-0" />
              )}
              {issues.length === 0
                ? isWholeOrder
                  ? "Hợp lệ: đủ bộ, đúng số lượng từng cỡ, không chồng lấn"
                  : "Hợp lệ: đủ bộ, không chồng lấn"
                : `Chưa hợp lệ, còn ${issues.length} lỗi`}
            </p>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Phần mềm tự tính từ tệp đơn hàng bằng thuật toán tối ưu, không
              dùng AI tạo sinh.
            </p>
            {issues.slice(0, VISIBLE_ISSUE_COUNT).map((issue) => (
              <p key={issue} className="mt-1 text-sm">
                {issue}
              </p>
            ))}
          </div>
          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => downloadReport(order, result, plan)}
              className="pill pill-soft"
            >
              Tải báo cáo
            </button>
            <button
              type="button"
              disabled={issues.length > 0}
              onClick={() => downloadResult(order, plan)}
              className="pill pill-primary"
            >
              Tải kết quả JSON
            </button>
          </div>
        </div>

        {!isWholeOrder && (
          <dl className="flex flex-wrap gap-x-10 gap-y-4">
            {markerFacts.map((fact) => (
              <div key={fact.label}>
                <dt className="text-sm text-[var(--text-secondary)]">
                  {fact.label}
                </dt>
                <dd className="mt-1 text-xl font-medium tabular-nums">
                  {fact.value}
                </dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      <section className="panel p-5 overflow-x-auto">
        <h2 className="text-xl font-medium">
          {isWholeOrder ? "Kế hoạch cắt" : "Số bộ trên sơ đồ"}
        </h2>
        <table className="mt-3 w-full text-sm tabular-nums">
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
                    Số lớp từng bàn
                  </th>
                  <th className="px-3 text-right font-medium">Số bàn</th>
                </>
              )}
              <th className="px-3 text-right font-medium">Dài (m)</th>
              {isWholeOrder && (
                <th className="px-3 text-right font-medium">Vải dùng (m)</th>
              )}
              <th className="pl-3 text-right font-medium">Hiệu suất (%)</th>
            </tr>
          </thead>
          <tbody>
            {plan.markers.map((marker, index) => (
              <tr key={marker.marker_id}>
                <td className="py-2 pr-4">{marker.marker_id}</td>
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
                    <td className="px-3 text-right">{marker.spreads.length}</td>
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
                  {formatNumber(figures.markers[index].efficiency, 2)}
                </td>
              </tr>
            ))}
          </tbody>
          {isWholeOrder && (
            <tfoot>
              <tr className="font-medium">
                <td className="py-2 pr-4">Cắt được / đặt</td>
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
                  {formatNumber(figures.efficiency, 2)}
                </td>
              </tr>
            </tfoot>
          )}
        </table>
        {isWholeOrder && (
          <p className="mt-3 text-sm text-[var(--text-secondary)]">
            Vải dùng = chiều dài sơ đồ × tổng số lớp.
          </p>
        )}
      </section>

      {isWholeOrder && (
        <>
          <section className="panel p-5">
            <h2 className="text-xl font-medium">Giá trị đề xuất</h2>
            <dl className="mt-3 grid gap-4 sm:grid-cols-3">
              {listLimits(settings, figures).map((limit) => (
                <div key={limit.label}>
                  <dt className="text-sm text-[var(--text-secondary)]">
                    {limit.label}
                  </dt>
                  <dd className="mt-1 text-xl font-medium tabular-nums">
                    {limit.value}
                  </dd>
                  <dd className="text-sm text-[var(--text-secondary)]">
                    {limit.source}
                  </dd>
                </div>
              ))}
            </dl>
          </section>

          <section className="panel p-5">
            <h2 className="text-xl font-medium">Chỉ tiêu</h2>
            <table className="mt-3 w-full text-sm">
              <tbody>
                {listIndicators(plan, figures, elapsedSec).map((indicator) => (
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
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}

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
            className="panel p-4 space-y-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-base font-medium">
                Sơ đồ {marker.marker_id}: dài{" "}
                {formatNumber(figures.markers[index].lengthMm / 1000, 2)} m,
                hiệu suất {formatNumber(figures.markers[index].efficiency, 2)}%
              </h3>
              <div className="flex flex-wrap gap-1">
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
            />
          </section>
        )
      )}
    </div>
  );
}
