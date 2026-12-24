import { MouseEvent, useMemo, useState } from "react";
import { ArrowLeft, Layers, Search } from "lucide-react";
import { FABRIC_TYPE_OPTIONS, runMockNesting } from "../data/mockData";
import {
  FabricType,
  NestingInputJson,
  OrderItem,
  OrderStatus,
  PlacedPiece,
} from "../types/ppnest";

interface OrdersViewProps {
  orders: OrderItem[];
  selectedOrderId: string | null;
  onSelectOrder: (orderId: string | null) => void;
  onOpenInNesting: (input: NestingInputJson, fabricType: FabricType) => void;
}

const STATUS_META: Record<
  OrderStatus,
  { label: string; className: string }
> = {
  pending: {
    label: "Chờ xếp",
    className: "bg-amber-500/15 text-amber-300 border-amber-500/30",
  },
  processing: {
    label: "Đang xử lý",
    className: "bg-sky-500/15 text-sky-300 border-sky-500/30",
  },
  completed: {
    label: "Đã xếp",
    className: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
  },
};

export function OrdersView({
  orders,
  selectedOrderId,
  onSelectOrder,
  onOpenInNesting,
}: OrdersViewProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<OrderStatus | "all">("all");
  const [hoveredPiece, setHoveredPiece] = useState<PlacedPiece | null>(null);
  const [hoverPos, setHoverPos] = useState<{
    x: number;
    y: number;
    containerWidth: number;
  } | null>(null);

  const activeOrder = orders.find((o) => o.id === selectedOrderId) ?? null;

  const orderNestingPreview = useMemo(() => {
    if (!activeOrder) return null;
    if (activeOrder.cachedOutput) {
      return activeOrder.cachedOutput;
    }
    return runMockNesting(activeOrder.inputJson, {
      timeLimitSec: 15,
      threads: 4,
      fabricType: activeOrder.fabricType,
      fabricWidthCm: 150,
      marginCm: 1.5,
    });
  }, [activeOrder]);

  if (activeOrder) {
    const statusInfo = STATUS_META[activeOrder.status];
    const fabricLabel =
      FABRIC_TYPE_OPTIONS.find((f) => f.value === activeOrder.fabricType)
        ?.label ?? activeOrder.fabricType;

    return (
      <div className="p-3 sm:p-6 max-w-5xl mx-auto space-y-4 sm:space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onSelectOrder(null)}
              className="p-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-semibold text-[var(--text-primary)]">
                  {activeOrder.title}
                </h1>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${statusInfo.className}`}
                >
                  {statusInfo.label}
                </span>
              </div>
              <p className="text-xs font-mono text-[var(--accent)] mt-0.5">
                {activeOrder.id}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              onOpenInNesting(activeOrder.inputJson, activeOrder.fabricType)
            }
            className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-md bg-[var(--btn-primary-bg)] hover:opacity-90 text-[var(--btn-primary-text)] text-xs font-semibold cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5" />
            Mở vào Xếp vải
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 text-xs">
          <div>
            <span className="text-[var(--text-secondary)] block">Khách hàng</span>
            <span className="text-sm font-medium text-[var(--text-primary)] mt-0.5 block">
              {activeOrder.customer}
            </span>
          </div>
          <div>
            <span className="text-[var(--text-secondary)] block">Loại vải</span>
            <span className="text-sm font-medium text-[var(--text-primary)] mt-0.5 block">
              {fabricLabel}
            </span>
          </div>
          <div>
            <span className="text-[var(--text-secondary)] block">Khổ vải & Số mảnh</span>
            <span className="text-sm font-medium text-[var(--text-primary)] mt-0.5 block">
              {activeOrder.fabricWidthCm} cm • {activeOrder.pieceCount} mảnh rập
            </span>
          </div>
          <div>
            <span className="text-[var(--text-secondary)] block">Hiệu suất xếp vải</span>
            <span className="text-sm font-medium text-[var(--success)] mt-0.5 block">
              {activeOrder.utilizationPercent !== null
                ? `${activeOrder.utilizationPercent}%`
                : "Chưa chạy"}
            </span>
          </div>
        </div>

        <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-elevated)]/60">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
              Hình ảnh xếp rập (6000 × 1500)
            </h2>
            {orderNestingPreview && (
              <div className="flex items-center gap-4 text-xs">
                <span className="text-[var(--text-secondary)]">
                  Hiệu suất:{" "}
                  <strong className="text-[var(--success)]">
                    {orderNestingPreview.utilizationPercent}%
                  </strong>
                </span>
                <span className="text-[var(--text-secondary)]">
                  Số mảnh:{" "}
                  <strong className="text-[var(--text-primary)]">
                    {orderNestingPreview.totalPiecesPlaced}
                  </strong>
                </span>
              </div>
            )}
          </div>
          <div
            className="p-4 bg-[var(--bg-canvas)] relative overflow-hidden"
            onMouseMove={(e: MouseEvent<HTMLDivElement>) => {
              if (!hoveredPiece) return;
              const rect = e.currentTarget.getBoundingClientRect();
              setHoverPos({
                x: e.clientX - rect.left,
                y: e.clientY - rect.top,
                containerWidth: rect.width,
              });
            }}
          >
            <svg
              viewBox="0 0 6000 1500"
              preserveAspectRatio="xMidYMid meet"
              style={{ backgroundColor: "var(--svg-bg)" }}
              className="w-full h-auto block border border-[var(--border-highlight)] shadow-lg"
            >
              <defs>
                <pattern
                  id="order-grid-cm"
                  width="100"
                  height="100"
                  patternUnits="userSpaceOnUse"
                >
                  <path
                    d="M 100 0 L 0 0 0 100"
                    fill="none"
                    stroke="var(--svg-grid)"
                    strokeWidth="4"
                  />
                </pattern>
                {activeOrder.fabricType === "striped" && (
                  <pattern
                    id="order-fabric-stripe"
                    width="80"
                    height="40"
                    patternUnits="userSpaceOnUse"
                  >
                    <line
                      x1="0"
                      y1="0"
                      x2="80"
                      y2="0"
                      stroke="rgba(56,189,248,0.18)"
                      strokeWidth="6"
                    />
                  </pattern>
                )}
              </defs>

              <rect width={6000} height={1500} fill="url(#order-grid-cm)" />
              {activeOrder.fabricType === "striped" && (
                <rect width={6000} height={1500} fill="url(#order-fabric-stripe)" />
              )}

              {orderNestingPreview?.visualPlacements.map((piece) => {
                const pointsAttr = piece.polygon
                  .map((p) => `${p.x},${p.y}`)
                  .join(" ");
                const isHovered = hoveredPiece?.id === piece.id;
                return (
                  <g
                    key={piece.id}
                    onClick={(e) => {
                      setHoveredPiece(piece);
                      const container = e.currentTarget.closest("div.relative");
                      if (container) {
                        const rect = container.getBoundingClientRect();
                        setHoverPos({
                          x: e.clientX - rect.left,
                          y: e.clientY - rect.top,
                          containerWidth: rect.width,
                        });
                      }
                    }}
                    onMouseEnter={(e) => {
                      setHoveredPiece(piece);
                      const container = e.currentTarget.closest("div.relative");
                      if (container) {
                        const rect = container.getBoundingClientRect();
                        setHoverPos({
                          x: e.clientX - rect.left,
                          y: e.clientY - rect.top,
                          containerWidth: rect.width,
                        });
                      }
                    }}
                    onMouseLeave={() => {
                      setHoveredPiece(null);
                      setHoverPos(null);
                    }}
                    className="cursor-pointer"
                  >
                    <polygon
                      points={pointsAttr}
                      fill={piece.color}
                      fillOpacity={isHovered ? 0.52 : 0.3}
                      stroke={isHovered ? "#38bdf8" : piece.color}
                      strokeWidth={isHovered ? 11 : 7}
                    />
                  </g>
                );
              })}
            </svg>

            {hoveredPiece && hoverPos && (
              <div
                style={
                  hoverPos.x > hoverPos.containerWidth * 0.65
                    ? {
                        right: `${Math.max(8, hoverPos.containerWidth - hoverPos.x + 12)}px`,
                        top: `${Math.max(8, hoverPos.y - 44)}px`,
                      }
                    : {
                        left: `${hoverPos.x + 12}px`,
                        top: `${Math.max(8, hoverPos.y - 44)}px`,
                      }
                }
                className="pointer-events-none absolute z-20 flex flex-wrap items-center gap-3 px-3 py-1.5 rounded-md bg-[var(--bg-surface)]/95 backdrop-blur-xs border border-[var(--border-highlight)] text-xs text-[var(--text-primary)] shadow-lg whitespace-nowrap"
              >
                <span className="font-semibold text-[var(--accent)]">
                  {hoveredPiece.name}
                </span>
                <span className="text-[var(--text-secondary)]">
                  {(hoveredPiece.width / 10).toFixed(1)} × {(hoveredPiece.height / 10).toFixed(1)} cm
                </span>
                <span className="text-[var(--text-secondary)]">
                  {hoveredPiece.areaCm2} cm²
                </span>
              </div>
            )}
          </div>
        </section>

        <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-5 space-y-3">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
            Timeline xử lý
          </h2>
          <div className="space-y-2.5">
            {activeOrder.timeline.map((entry, idx) => (
              <div
                key={idx}
                className="flex items-start gap-3 text-xs border-l-2 border-[var(--border-highlight)] pl-3 py-0.5"
              >
                <span className="font-mono text-[var(--accent)] shrink-0">
                  {entry.time}
                </span>
                <div>
                  <span className="font-medium text-[var(--text-primary)]">
                    {entry.actor}
                  </span>{" "}
                  <span className="text-[var(--text-secondary)]">
                    — {entry.action}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  const filtered = orders.filter((o) => {
    const matchStatus = statusFilter === "all" || o.status === statusFilter;
    const q = search.trim().toLowerCase();
    const matchText =
      !q ||
      o.id.toLowerCase().includes(q) ||
      o.title.toLowerCase().includes(q) ||
      o.customer.toLowerCase().includes(q);
    return matchStatus && matchText;
  });

  return (
    <div className="p-3 sm:p-6 max-w-7xl mx-auto space-y-3 sm:space-y-4">
      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-3 flex flex-wrap items-center gap-2.5 sm:gap-3">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-3.5 h-3.5 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Lọc theo mã đơn, tên mẫu, khách hàng..."
            className="w-full pl-8 pr-3 py-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:border-[var(--border-highlight)] outline-none"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(e.target.value as OrderStatus | "all")
          }
          className="w-full sm:w-auto px-3 py-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] outline-none"
        >
          <option value="all">Tất cả trạng thái</option>
          <option value="pending">Chờ xếp</option>
          <option value="processing">Đang xử lý</option>
          <option value="completed">Đã xếp</option>
        </select>
      </div>

      <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        <div className="md:hidden divide-y divide-[var(--border-subtle)]">
          {filtered.map((order) => {
            const statusInfo = STATUS_META[order.status];
            const fabricLabel =
              FABRIC_TYPE_OPTIONS.find((f) => f.value === order.fabricType)
                ?.label ?? order.fabricType;
            return (
              <button
                key={order.id}
                type="button"
                onClick={() => onSelectOrder(order.id)}
                className="w-full text-left p-3 hover:bg-[var(--bg-elevated)] space-y-1.5 cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-[var(--accent)] truncate">
                    {order.id}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-medium border shrink-0 ${statusInfo.className}`}
                  >
                    {statusInfo.label}
                  </span>
                </div>
                <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                  {order.title}
                </div>
                <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                  <span className="truncate">{order.customer} • {fabricLabel}</span>
                  <span className="shrink-0 ml-2">
                    {order.pieceCount} mảnh •{" "}
                    <strong className="text-[var(--success)]">
                      {order.utilizationPercent !== null
                        ? `${order.utilizationPercent}%`
                        : "—"}
                    </strong>
                  </span>
                </div>
              </button>
            );
          })}
          {filtered.length === 0 && (
            <div className="py-8 text-center text-[var(--text-secondary)] text-xs">
              Không có đơn hàng nào khớp bộ lọc.
            </div>
          )}
        </div>
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                <th className="py-2.5 px-4 font-medium">Mã đơn</th>
                <th className="py-2.5 px-4 font-medium">Tên mẫu</th>
                <th className="py-2.5 px-4 font-medium">Khách hàng</th>
                <th className="py-2.5 px-4 font-medium">Loại vải</th>
                <th className="py-2.5 px-4 font-medium">Số mảnh</th>
                <th className="py-2.5 px-4 font-medium">Hiệu suất</th>
                <th className="py-2.5 px-4 font-medium">Trạng thái</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filtered.map((order) => {
                const statusInfo = STATUS_META[order.status];
                const fabricLabel =
                  FABRIC_TYPE_OPTIONS.find((f) => f.value === order.fabricType)
                    ?.label ?? order.fabricType;
                return (
                  <tr
                    key={order.id}
                    onClick={() => onSelectOrder(order.id)}
                    className="hover:bg-[var(--bg-elevated)] cursor-pointer"
                  >
                    <td className="py-3 px-4 font-mono text-[var(--accent)]">
                      {order.id}
                    </td>
                    <td className="py-3 px-4 font-medium text-[var(--text-primary)]">
                      {order.title}
                    </td>
                    <td className="py-3 px-4 text-[var(--text-secondary)]">
                      {order.customer}
                    </td>
                    <td className="py-3 px-4 text-[var(--text-secondary)]">
                      {fabricLabel}
                    </td>
                    <td className="py-3 px-4 text-[var(--text-secondary)]">
                      {order.pieceCount}
                    </td>
                    <td className="py-3 px-4 text-[var(--success)] font-medium">
                      {order.utilizationPercent !== null
                        ? `${order.utilizationPercent}%`
                        : "—"}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-medium border ${statusInfo.className}`}
                      >
                        {statusInfo.label}
                      </span>
                    </td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td
                    colSpan={7}
                    className="py-8 text-center text-[var(--text-secondary)] text-xs"
                  >
                    Không có đơn hàng nào khớp bộ lọc.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
