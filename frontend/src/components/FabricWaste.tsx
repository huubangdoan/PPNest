import { useId, useMemo, useState } from "react";
import { Scissors } from "lucide-react";
import { formatNumber, PlanFigures } from "../data/cutPlan";
import { analyzeWaste, suggestOffcut } from "../data/fabricWaste";
import { CutPlan, Marker } from "../types/cutting";

interface FabricWasteProps {
  plan: CutPlan;
  figures: PlanFigures;
  width: number;
}

function amount(value: number) {
  return value > 0 && value < 0.005 ? "< 0.01" : formatNumber(value, 2);
}

function WasteMap({ marker, length, width }: { marker: Marker; length: number; width: number }) {
  const id = useId().replace(/:/g, "");
  const { rectangle, step } = useMemo(
    () => suggestOffcut(marker, length, width), [marker, length, width]
  );
  const spacing = Math.max(length, width) / 110;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-[var(--text-secondary)]">
        <span className="waste-key"><i className="bg-[#bcd2e9]" />Chi tiết rập</span>
        <span className="waste-key"><i className="bg-[#ffda87]" />Vải thừa</span>
        {rectangle && <span className="waste-key"><i className="bg-[#32bf8c]" />Vùng có thể tận dụng</span>}
      </div>
      <svg className="block w-full max-h-80" role="img"
        aria-label={`Vị trí vải thừa trên một lớp của sơ đồ ${marker.marker_id}`}
        viewBox={`0 0 ${length} ${width}`}>
        <defs>
          <pattern id={id} width={spacing} height={spacing} patternUnits="userSpaceOnUse"
            patternTransform="rotate(45)">
            <rect width={spacing} height={spacing} fill="#ffda87" />
            <path d={`M 0 0 V ${spacing}`} stroke="#dc9f3b" strokeWidth={spacing / 4} />
          </pattern>
        </defs>
        <rect width={length} height={width} fill={`url(#${id})`} />
        <g transform={`translate(0 ${width}) scale(1 -1)`}>
          {marker.placements.map((p, index) => (
            <polygon key={index} points={p.vertices.join(" ")} fill="#bcd2e9" stroke="#607f9f"
              strokeWidth="0.75" vectorEffect="non-scaling-stroke">
              <title>{p.piece_id} · Cỡ {p.size} · Bộ {p.set_id}</title>
            </polygon>
          ))}
          {rectangle && (
            <rect x={rectangle.x} y={rectangle.y} width={rectangle.length} height={rectangle.width}
              fill="#32bf8c" stroke="#075f48" strokeWidth="2" vectorEffect="non-scaling-stroke">
              <title>{rectangle.length} × {rectangle.width} mm</title>
            </rect>
          )}
        </g>
      </svg>
      <div className="flex items-start gap-3 bg-[var(--bg-canvas)] p-3 rounded-lg border border-[var(--border-hairline)]">
        <Scissors size={18} className="mt-0.5 shrink-0 text-[var(--success)]" />
        <div className="space-y-1 text-sm">
          {rectangle ? (
            <>
              <p className="font-semibold">Gợi ý tận dụng {rectangle.length} × {rectangle.width} mm mỗi lớp</p>
              <p>Góc dưới trái cách đầu sơ đồ {rectangle.x} mm và cách biên dưới {rectangle.y} mm.</p>
            </>
          ) : <p className="font-medium">Chưa tìm thấy vùng chữ nhật trống trên lưới này.</p>}
          <p className="result-note">
            Ước tính theo lưới {step} mm, chưa trừ đường cắt. Vùng gợi ý đã nằm trong tổng vải thừa.
          </p>
        </div>
      </div>
    </div>
  );
}

export function FabricWaste({ plan, figures, width }: FabricWasteProps) {
  const waste = analyzeWaste(figures, width);
  const [selected, setSelected] = useState(waste.largest);
  const marker = plan.markers[selected];
  const row = waste.markers[selected];
  const length = figures.markers[selected].lengthMm;
  const share = waste.areaM2 > 0 ? row.areaM2 * 100 / waste.areaM2 : 0;

  return (
    <div className="tab-panel space-y-4">
      <section className="panel waste-summary">
        <h3 className="font-semibold">Vải thừa trên tất cả các lớp</h3>
        <dl className="result-tiles">
          <div><dt>Diện tích thừa</dt><dd>{amount(waste.areaM2)} m²</dd></div>
          <div><dt>Chiều dài quy đổi</dt><dd>{amount(waste.meters)} m</dd></div>
          <div><dt>Tỷ lệ thừa</dt><dd>{amount(waste.rate)}%</dd></div>
        </dl>
        <p className="result-note">
          Chiều dài quy đổi bằng diện tích thừa chia cho khổ vải {formatNumber(width)} mm.
          Phần thừa có thể nằm ở nhiều vị trí rời nhau.
        </p>
      </section>
      <section className="panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-semibold">Vị trí vải thừa trên một lớp</h3>
          {plan.markers.length > 1 && (
            <select className="field !w-auto !min-h-9 text-sm" aria-label="Chọn sơ đồ phân tích"
              value={selected} onChange={event => setSelected(Number(event.target.value))}>
              {plan.markers.map((item, i) => (
                <option key={item.marker_id} value={i}>Sơ đồ {item.marker_id}</option>
              ))}
            </select>
          )}
        </div>
        <p className="result-note" aria-live="polite">
          Sơ đồ {marker.marker_id} · {formatNumber(length, 1)} × {formatNumber(width)} mm · {row.layers} lớp
          {waste.areaM2 > 0 && plan.markers.length > 1 &&
            ` · Chiếm ${amount(share)}% tổng diện tích thừa`}
        </p>
        <WasteMap marker={marker} length={length} width={width} />
      </section>
      <section className="panel waste-summary">
        <h3 className="font-semibold">Chi tiết theo sơ đồ</h3>
        <div className="cut-table overflow-x-auto" tabIndex={0} role="region" aria-label="Vải thừa theo sơ đồ">
          <table className="w-full text-sm text-right tabular-nums whitespace-nowrap">
            <thead>
              <tr>
                <th className="text-left">Sơ đồ</th><th>Số lớp</th><th>Thừa mỗi lớp (m²)</th>
                <th>Tổng thừa (m²)</th><th>Quy đổi (m)</th><th>Tỷ lệ thừa</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {waste.markers.map((item, i) => (
                <tr key={plan.markers[i].marker_id}>
                  <th scope="row" className="text-left font-medium">
                    Sơ đồ {plan.markers[i].marker_id}
                    {i === waste.largest && item.areaM2 > 0 && waste.markers.length > 1 &&
                      <span className="ml-2 text-xs text-[var(--brand)]">Thừa nhiều nhất</span>}
                  </th>
                  <td>{item.layers}</td>
                  <td>{formatNumber(item.areaM2 / item.layers, 4)}</td>
                  <td>{amount(item.areaM2)}</td>
                  <td>{amount(item.meters)}</td>
                  <td>{amount(item.rate)}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
