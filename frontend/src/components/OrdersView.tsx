import { MouseEvent, useState } from "react";
import { ArrowLeft, Layers, Pencil, Search, Trash2 } from "lucide-react";
import {
  activitiesOf,
  fabricTypeOf,
  formatDateTime,
  formatPercent,
  newestFirst,
  ORDER_STATUS_LABELS,
  ORDER_STATUSES,
  summarizeOrder,
} from "../data/orderInsights";
import { OrderItem, OrderStatus, PlacedPiece } from "../types/ppnest";
import { StatusLabel } from "./StatusLabel";
import { OrderFileList } from "./OrderFileList";

interface OrdersViewProps {
  orders: OrderItem[];
  selectedOrderId: string | null;
  selectedFileName: string | null;
  onSelectOrder: (orderId: string | null) => void;
  onSelectFile: (fileName: string) => void;
  onOpenInNesting: (order: OrderItem) => void;
  onEditOrder: (order: OrderItem) => void;
  onDeleteOrder: (order: OrderItem) => void;
}

const ICON_BUTTON_CLASS =
  "flex h-11 w-11 items-center justify-center rounded-full hover:bg-[var(--bg-canvas)] cursor-pointer";

export function OrdersView({
  orders,
  selectedOrderId,
  selectedFileName,
  onSelectOrder,
  onSelectFile,
  onOpenInNesting,
  onEditOrder,
  onDeleteOrder,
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

  if (activeOrder) {
    const summary = summarizeOrder(activeOrder);
    const isStriped = fabricTypeOf(activeOrder) === "striped";
    const activeFile =
      activeOrder.files.find((file) => file.name === selectedFileName) ??
      activeOrder.files.find((file) => file.output !== null) ??
      activeOrder.files[0];
    const sheet = activeFile?.output ?? null;
    const details = [
      { label: "Khách hàng", value: activeOrder.customer },
      { label: "Loại vải", value: summary.fabricLabel ?? "Chưa chọn" },
      {
        label: "Tệp đã xếp",
        value: `${summary.nestedFileCount}/${summary.fileCount} tệp`,
      },
      { label: "Mảnh đã xếp", value: `${summary.placedPieceCount} mảnh` },
    ];

    return (
      <div className="p-4 sm:p-6 space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onSelectOrder(null)}
              className="p-1.5 rounded-full bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-medium text-[var(--text-primary)]">
                  {activeOrder.title}
                </h1>
                <StatusLabel status={summary.status} />
              </div>
              {activeOrder.id !== activeOrder.title && (
                <p className="text-sm text-[var(--text-primary)] mt-0.5">
                  {activeOrder.id}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-1">
            <button
              type="button"
              onClick={() => onEditOrder(activeOrder)}
              className="pill pill-secondary"
            >
              Sửa đơn
            </button>
            <button
              type="button"
              onClick={() => onDeleteOrder(activeOrder)}
              className="pill pill-secondary"
            >
              Xóa đơn
            </button>
            <button
              type="button"
              onClick={() => onOpenInNesting(activeOrder)}
              className="pill pill-primary"
            >
              <Layers className="w-3.5 h-3.5" />
              Mở vào Xếp vải
            </button>
          </div>
        </div>

        <section className="panel p-5 flex flex-wrap items-center gap-x-10 gap-y-5">
          <div>
            <span className="block text-sm text-[var(--text-secondary)]">
              Avg U của đơn
            </span>
            <strong className="block text-display font-medium tabular-nums text-[var(--text-primary)]">
              {formatPercent(summary.averageUtilization)}
            </strong>
          </div>
          <dl className="grid flex-1 basis-72 grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
            {details.map((detail) => (
              <div key={detail.label}>
                <dt className="text-sm text-[var(--text-secondary)]">
                  {detail.label}
                </dt>
                <dd className="mt-0.5 break-words font-medium">
                  {detail.value}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section className="panel p-5">
          <h2 className="mb-2 text-sm font-medium">Các tệp trong đơn</h2>
          <div className="-mx-3 max-h-80 overflow-y-auto">
            <OrderFileList
              files={activeOrder.files}
              selectedFileName={activeFile?.name}
              onSelectFile={onSelectFile}
            />
          </div>
        </section>

        <section className="panel overflow-hidden">
          <div className="px-5 pt-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="min-w-0 break-words text-sm font-medium">
              Sơ đồ {activeFile?.name}
            </h2>
            {sheet && (
              <span className="text-sm text-[var(--text-secondary)]">
                U của tệp {formatPercent(sheet.utilizationPercent)},{" "}
                {sheet.totalPiecesPlaced} mảnh
              </span>
            )}
          </div>
          {!sheet && (
            <p className="p-8 text-center text-sm text-[var(--text-secondary)]">
              Tệp này chưa xếp vải.
            </p>
          )}
          {sheet && (
            <div
              className="p-4 relative overflow-hidden"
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
                className="w-full h-auto block"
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
                  {isStriped && (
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
                {isStriped && (
                  <rect
                    width={6000}
                    height={1500}
                    fill="url(#order-fabric-stripe)"
                  />
                )}

                {sheet.visualPlacements.map((piece) => {
                  const pointsAttr = piece.polygon
                    .map((p) => `${p.x},${p.y}`)
                    .join(" ");
                  const isHovered = hoveredPiece?.id === piece.id;
                  return (
                    <g
                      key={piece.id}
                      onClick={(e) => {
                        setHoveredPiece(piece);
                        const container =
                          e.currentTarget.closest("div.relative");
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
                        const container =
                          e.currentTarget.closest("div.relative");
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
                  className="pointer-events-none absolute z-20 flex flex-wrap items-center gap-3 px-3 py-1.5 rounded-full bg-[var(--bg-surface)]/95 backdrop-blur-xs text-sm text-[var(--text-primary)] whitespace-nowrap"
                >
                  <span className="font-medium text-[var(--text-primary)]">
                    {hoveredPiece.name}
                  </span>
                  <span className="text-[var(--text-secondary)]">
                    {(hoveredPiece.width / 10).toFixed(1)} ×{" "}
                    {(hoveredPiece.height / 10).toFixed(1)} cm
                  </span>
                  <span className="text-[var(--text-secondary)]">
                    {hoveredPiece.areaCm2} cm²
                  </span>
                </div>
              )}
            </div>
          )}
        </section>

        <section className="panel p-5 space-y-3">
          <h2 className="text-sm font-medium text-[var(--text-primary)]">
            Hoạt động
          </h2>
          <div className="space-y-2.5">
            {activitiesOf(activeOrder).map((activity) => (
              <div
                key={`${activity.timeMs}-${activity.action}`}
                className="flex flex-wrap items-baseline gap-x-3 text-sm"
              >
                <span className="tabular-nums text-[var(--text-secondary)]">
                  {formatDateTime(activity.timeMs)}
                </span>
                <span>
                  {activity.action} ({activity.actor})
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  const filtered = newestFirst(orders).filter((o) => {
    const matchStatus =
      statusFilter === "all" || summarizeOrder(o).status === statusFilter;
    const q = search.trim().toLowerCase();
    const matchText =
      !q ||
      o.id.toLowerCase().includes(q) ||
      o.title.toLowerCase().includes(q) ||
      o.customer.toLowerCase().includes(q);
    return matchStatus && matchText;
  });

  const renderActions = (order: OrderItem) => (
    <div className="flex justify-end">
      <button
        type="button"
        aria-label={`Sửa đơn ${order.title}`}
        title="Sửa đơn"
        onClick={(event) => {
          event.stopPropagation();
          onEditOrder(order);
        }}
        className={ICON_BUTTON_CLASS}
      >
        <Pencil className="w-4 h-4" />
      </button>
      <button
        type="button"
        aria-label={`Xóa đơn ${order.title}`}
        title="Xóa đơn"
        onClick={(event) => {
          event.stopPropagation();
          onDeleteOrder(order);
        }}
        className={ICON_BUTTON_CLASS}
      >
        <Trash2 className="w-4 h-4" />
      </button>
    </div>
  );

  return (
    <div className="p-4 sm:p-6 space-y-1">
      <div className="panel p-3 flex flex-wrap items-center gap-2.5 sm:gap-3">
        <div className="relative flex-1 min-w-[180px]">
          <Search className="w-3.5 h-3.5 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo tên đơn hoặc khách hàng"
            className="w-full pl-8 pr-3 py-1.5 rounded-full bg-[var(--bg-elevated)] text-sm text-[var(--text-primary)]"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(e.target.value as OrderStatus | "all")
          }
          className="w-full sm:w-auto px-3 py-1.5 rounded-full bg-[var(--bg-elevated)] text-sm text-[var(--text-primary)]"
        >
          <option value="all">Tất cả trạng thái</option>
          {ORDER_STATUSES.map((status) => (
            <option key={status} value={status}>
              {ORDER_STATUS_LABELS[status]}
            </option>
          ))}
        </select>
      </div>

      <div className="panel overflow-hidden">
        <div className="md:hidden">
          {filtered.map((order) => {
            const summary = summarizeOrder(order);
            return (
              <div key={order.id} className="p-3">
                <button
                  type="button"
                  onClick={() => onSelectOrder(order.id)}
                  className="w-full space-y-1.5 text-left text-sm cursor-pointer"
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-base font-medium">
                      {order.title}
                    </span>
                    <StatusLabel status={summary.status} />
                  </span>
                  <span className="flex items-center justify-between gap-2 text-[var(--text-secondary)]">
                    <span className="min-w-0">{summary.progressLabel}</span>
                    <strong className="text-base font-medium tabular-nums text-[var(--text-primary)]">
                      {formatPercent(summary.averageUtilization)}
                    </strong>
                  </span>
                </button>
                {renderActions(order)}
              </div>
            );
          })}
          {filtered.length === 0 && (
            <div className="py-8 text-center text-[var(--text-secondary)] text-sm">
              Không có đơn hàng nào khớp bộ lọc.
            </div>
          )}
        </div>
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-[var(--text-secondary)]">
                <th className="py-2.5 px-4 font-medium">Tên đơn</th>
                <th className="py-2.5 px-4 font-medium">Khách hàng</th>
                <th className="py-2.5 px-4 font-medium">Chi tiết</th>
                <th className="py-2.5 px-4 font-medium">Tiến độ</th>
                <th className="py-2.5 px-4 font-medium">Hiệu suất đơn</th>
                <th className="py-2.5 px-4 font-medium">Trạng thái</th>
                <th className="py-2.5 px-4 font-medium">
                  <span className="sr-only">Sửa hoặc xóa</span>
                </th>
              </tr>
            </thead>
            <tbody className="">
              {filtered.map((order) => {
                const summary = summarizeOrder(order);
                return (
                  <tr
                    key={order.id}
                    onClick={() => onSelectOrder(order.id)}
                    className="hover:bg-[var(--bg-elevated)] cursor-pointer"
                  >
                    <td className="py-3 px-4 font-medium text-[var(--text-primary)]">
                      {order.title}
                    </td>
                    <td className="py-3 px-4 text-[var(--text-secondary)]">
                      {order.customer}
                    </td>
                    <td className="py-3 px-4 text-[var(--text-secondary)]">
                      {summary.facts.join(", ")}
                    </td>
                    <td className="py-3 px-4 text-[var(--text-secondary)]">
                      {summary.progressLabel}
                    </td>
                    <td className="py-3 px-4 text-xl font-medium tabular-nums text-[var(--text-primary)]">
                      {formatPercent(summary.averageUtilization)}
                    </td>
                    <td className="py-3 px-4">
                      <StatusLabel status={summary.status} />
                    </td>
                    <td className="py-1 px-4">{renderActions(order)}</td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td
                    colSpan={7}
                    className="py-8 text-center text-[var(--text-secondary)] text-sm"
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
