import { MouseEvent, useState } from "react";
import { ArrowLeft, LayoutGrid, List, Pencil, Search, Trash2 } from "lucide-react";
import {
  activitiesOf,
  averageUtilizationByFile,
  fabricTypeOf,
  formatDateTime,
  formatPercent,
  ORDER_STATUS_LABELS,
  ORDER_STATUSES,
  OrderSummary,
  summarizeCutRun,
  summarizeOrder,
} from "../data/orderInsights";
import { CutOrderRunSummary } from "../types/cutting";
import { OrderItem, OrderStatus, PlacedPiece } from "../types/ppnest";
import { StatusLabel } from "./StatusLabel";
import { OrderFileList } from "./OrderFileList";
import { TabCapsule } from "./TabCapsule";

interface OrdersViewProps {
  orders: OrderItem[];
  selectedOrderId: string | null;
  selectedFileName: string | null;
  onSelectOrder: (orderId: string | null) => void;
  onOpenRun?: (orderId: string, runId: string) => void;
  onSelectFile: (fileName: string) => void;
  onEditOrder: (order: OrderItem) => void;
  onDeleteOrder: (order: OrderItem) => void;
  onDeleteRun?: (order: OrderItem, run: CutOrderRunSummary) => void;
}

interface OrderDisplayRow {
  key: string;
  order: OrderItem;
  run: CutOrderRunSummary | null;
  summary: OrderSummary;
  canDeleteRunOnly: boolean;
}

const ICON_BUTTON_CLASS =
  "flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer transition-colors duration-200";

function utilizationBarClass(percent: number): string {
  if (percent >= 80) return "bg-ppj-navy";
  if (percent >= 65) return "bg-amber-500";
  return "bg-ppj-red";
}

function StripedSwatch() {
  return (
    <svg aria-hidden="true" viewBox="0 0 14 14"
      className="inline-block w-3.5 h-3.5 rounded-xs border border-[var(--border-strong)] shrink-0 align-middle mr-1.5">
      <path d="M0 2H14 M0 7H14 M0 12H14" stroke="var(--text-nav-muted)" strokeWidth="2" />
    </svg>
  );
}

export function OrdersView({
  orders,
  selectedOrderId,
  selectedFileName,
  onSelectOrder,
  onOpenRun,
  onSelectFile,
  onEditOrder,
  onDeleteOrder,
  onDeleteRun,
}: OrdersViewProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<OrderStatus | "all">("all");
  const [viewMode, setViewMode] = useState<"table" | "cards">("table");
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
      {
        label: "Loại vải",
        value: summary.fabricLabel ? (
          <span className="inline-flex items-center">
            {isStriped && <StripedSwatch />}
            {summary.fabricLabel}
          </span>
        ) : (
          "Chưa chọn"
        ),
      },
      {
        label: "Tệp đã xếp",
        value: `${summary.nestedFileCount}/${summary.fileCount} tệp`,
      },
      { label: "Mảnh đã xếp", value: `${summary.placedPieceCount} mảnh` },
      {
        label: "Hoàn thành",
        value: summary.completedAtMs
          ? formatDateTime(summary.completedAtMs)
          : "Chưa hoàn thành",
      },
    ];

    return (
      <div className="notion-container p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="Quay lại danh sách đơn hàng"
              onClick={() => onSelectOrder(null)}
              className="w-9 h-9 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] flex items-center justify-center cursor-pointer transition-colors duration-200"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-xl font-semibold tracking-tight text-[var(--text-primary)]">
                  {activeOrder.title}
                </h1>
                <StatusLabel status={summary.status} />
              </div>
              {activeOrder.id !== activeOrder.title && (
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  {activeOrder.id}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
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
          </div>
        </div>

        <section className="panel p-5 flex flex-wrap items-center gap-x-8 gap-y-4">
          <div className="w-44 shrink-0">
            <span className="text-xs font-medium text-[var(--text-secondary)]">
              Avg U của đơn hàng
            </span>
            <strong className="mt-1 block text-3xl font-semibold tabular-nums text-[var(--btn-primary-bg)] dark:text-[var(--text-primary)]">
              {formatPercent(summary.averageUtilization)}
            </strong>
            <div className="mt-2 h-1.5 w-full rounded-full bg-[var(--track)] overflow-hidden">
              <div
                style={{
                  width: `${Math.min(100, summary.averageUtilization ?? 0)}%`,
                }}
                className="h-full rounded-full bg-ppj-navy"
              />
            </div>
          </div>

          <dl className="grid flex-1 basis-72 grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
            {details.map((detail) => (
              <div key={detail.label}>
                <dt className="text-xs text-[var(--text-secondary)]">
                  {detail.label}
                </dt>
                <dd className="mt-1 break-words text-sm sm:text-base font-semibold text-[var(--text-primary)]">
                  {detail.value}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <div className="grid grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)] gap-4 items-start">
          <section className="panel p-4">
            <h2 className="mb-2.5 text-sm font-semibold text-[var(--text-primary)]">
              Các tệp trong đơn ({activeOrder.files.length})
            </h2>
            <div className="-mx-1 max-h-[420px] overflow-y-auto px-1">
              <OrderFileList
                files={activeOrder.files}
                selectedFileName={activeFile?.name}
                onSelectFile={onSelectFile}
              />
            </div>
          </section>

          <section className="panel overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
              <h2 className="min-w-0 break-words text-sm font-semibold">
                Sơ đồ {activeFile?.name}
              </h2>
              {sheet && (
                <span className="tag-pill bg-[var(--btn-ghost-bg)] text-[var(--btn-ghost-text)] tabular-nums">
                  U {formatPercent(sheet.utilizationPercent)} ·{" "}
                  {sheet.totalPiecesPlaced} mảnh
                </span>
              )}
            </div>
            {!sheet && (
              <p className="p-10 text-center text-sm text-[var(--text-secondary)]">
                Tệp này chưa có sơ đồ cắt.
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
                className="w-full h-auto block rounded-lg border border-[var(--border-hairline)]"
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
                        stroke="rgba(0,117,222,0.18)"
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
                        fillOpacity={isHovered ? 0.56 : 0.32}
                        stroke={isHovered ? "var(--text-primary)" : piece.color}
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
                  className="pointer-events-none absolute z-20 flex flex-wrap items-center gap-3 px-3.5 py-1.5 rounded-full bg-[var(--bg-dark-card)] text-xs text-white whitespace-nowrap"
                >
                  <span className="font-semibold">{hoveredPiece.name}</span>
                  <span className="text-white/80">
                    {(hoveredPiece.width / 10).toFixed(1)} ×{" "}
                    {(hoveredPiece.height / 10).toFixed(1)} cm
                  </span>
                  <span className="text-white font-semibold">
                    {hoveredPiece.areaCm2} cm²
                  </span>
                </div>
              )}
            </div>
          )}
          </section>
        </div>

        <details className="panel p-4">
          <summary className="cursor-pointer text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
            Lịch sử hoạt động ({activitiesOf(activeOrder).length})
          </summary>
          <div className="mt-3 pt-3 border-t border-[var(--border-hairline)] space-y-2">
            {activitiesOf(activeOrder).map((activity) => (
              <div
                key={`${activity.timeMs}-${activity.action}`}
                className="flex flex-wrap items-baseline gap-x-3 text-sm"
              >
                <span className="tabular-nums text-xs text-[var(--text-secondary)]">
                  {formatDateTime(activity.timeMs)}
                </span>
                <span className="text-[var(--text-body)]">
                  <strong className="font-medium text-[var(--text-primary)]">
                    {activity.action}
                  </strong>{" "}
                  ({activity.actor})
                </span>
              </div>
            ))}
          </div>
        </details>
      </div>
    );
  }

  const displayRows: OrderDisplayRow[] = orders
    .flatMap((order): OrderDisplayRow[] => {
      const runs = order.cutting?.runs;
      if (order.cutting && Array.isArray(runs) && runs.length > 0) {
        return runs.map((run) => ({
          key: `${order.id}::${run.runId}`,
          order,
          run,
          summary: summarizeCutRun(order.cutting!, run),
          canDeleteRunOnly: runs.length > 1,
        }));
      }
      return [
        {
          key: order.id,
          order,
          run: null,
          summary: summarizeOrder(order),
          canDeleteRunOnly: false,
        },
      ];
    })
    .sort(
      (a, b) =>
        (b.summary.completedAtMs ?? b.summary.updatedAtMs) -
        (a.summary.completedAtMs ?? a.summary.updatedAtMs)
    );

  const filtered = displayRows.filter(({ order, summary }) => {
    const matchStatus =
      statusFilter === "all" || summary.status === statusFilter;
    const q = search.trim().toLowerCase();
    const matchText =
      !q ||
      order.id.toLowerCase().includes(q) ||
      order.title.toLowerCase().includes(q) ||
      order.customer.toLowerCase().includes(q) ||
      summary.settingsTags.join(" ").toLowerCase().includes(q);
    return matchStatus && matchText;
  });

  const { average: filteredAvgU } = averageUtilizationByFile(
    filtered
      .filter((row) => row.summary.averageUtilization !== null)
      .map((row) => ({
        fileKey: row.order.title,
        utilization: row.summary.averageUtilization!,
      }))
  );

  const openRow = (row: OrderDisplayRow) => {
    if (row.run && onOpenRun) onOpenRun(row.order.id, row.run.runId);
    else onSelectOrder(row.order.id);
  };

  const renderActions = (row: OrderDisplayRow) => {
    const { order, run, canDeleteRunOnly } = row;
    return (
      <div className="flex justify-end gap-1">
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
          aria-label={
            run && canDeleteRunOnly
              ? `Xóa kết quả ${order.title}`
              : `Xóa đơn ${order.title}`
          }
          title={run && canDeleteRunOnly ? "Xóa kết quả này" : "Xóa đơn"}
          onClick={(event) => {
            event.stopPropagation();
            if (run && canDeleteRunOnly && onDeleteRun) {
              onDeleteRun(order, run);
            } else {
              onDeleteOrder(order);
            }
          }}
          className={ICON_BUTTON_CLASS}
        >
          <Trash2 className="w-4 h-4" />
        </button>
      </div>
    );
  };

  return (
    <div className="notion-container p-4 sm:p-6 space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="workspace-heading">Quản lý đơn hàng</h1>
        <span className="text-[var(--text-secondary)]">{orders.length} đơn hàng</span>
      </header>
      <div className="panel p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            aria-label="Tìm theo tên đơn hoặc khách hàng"
            placeholder="Tìm theo tên đơn hoặc khách hàng..."
            className="field !pl-9 !min-h-9"
          />
        </div>

        <TabCapsule<"all" | OrderStatus>
          ariaLabel="Lọc theo trạng thái đơn hàng"
          value={statusFilter}
          onChange={setStatusFilter}
          buttonClassName="px-3 py-1.5 rounded-lg text-xs font-medium"
          inactiveTextClassName="text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]/70 hover:text-[var(--text-primary)]"
          options={[
            { value: "all", label: "Tất cả" },
            ...ORDER_STATUSES.map((status) => ({
              value: status,
              label: ORDER_STATUS_LABELS[status],
            })),
          ]}
        />

        <span className="tag-pill bg-[var(--bg-elevated)] text-[var(--text-secondary)] tabular-nums shrink-0">
          {filtered.length}/{displayRows.length} kết quả
        </span>
        {filteredAvgU !== null && (
          <span className="tag-pill bg-[var(--btn-ghost-bg)] text-[var(--btn-ghost-text)] tabular-nums shrink-0">
            Avg U {formatPercent(filteredAvgU)}
          </span>
        )}

        <TabCapsule<"table" | "cards">
          ariaLabel="Chế độ hiển thị"
          value={viewMode}
          onChange={setViewMode}
          className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-0.5 shrink-0"
          buttonClassName="px-2.5 py-1 rounded-md text-xs font-medium"
          pillClassName="rounded-md bg-[var(--bg-surface)] border border-[var(--border-hairline)]"
          activeTextClassName="text-[var(--text-primary)]"
          inactiveTextClassName="text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          options={[
            {
              value: "table",
              title: "Xem dạng bảng",
              label: (
                <>
                  <List className="w-3.5 h-3.5" />
                  Bảng
                </>
              ),
            },
            {
              value: "cards",
              title: "Xem dạng thẻ",
              label: (
                <>
                  <LayoutGrid className="w-3.5 h-3.5" />
                  Thẻ
                </>
              ),
            },
          ]}
        />
      </div>

      {viewMode === "cards" ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((row) => {
            const { order, summary } = row;
            const previewSheet =
              order.files.find((file) => file.output !== null)?.output ?? null;
            const isStriped = fabricTypeOf(order) === "striped";
            const utilization = summary.averageUtilization;
            return (
              <article
                key={row.key}
                onClick={() => openRow(row)}
                className="panel overflow-hidden cursor-pointer hover:border-[var(--border-strong)] transition-colors flex flex-col"
              >
                <div className="h-28 bg-cutting-grid border-b border-[var(--border-hairline)] p-2.5 flex items-center justify-center">
                  {previewSheet ? (
                    <svg
                      viewBox="0 0 6000 1500"
                      preserveAspectRatio="xMidYMid meet"
                      aria-hidden="true"
                      className="w-full h-full rounded border border-[var(--border-hairline)] bg-[var(--svg-bg)]"
                    >
                      {previewSheet.visualPlacements.map((piece) => (
                        <polygon
                          key={piece.id}
                          points={piece.polygon
                            .map((p) => `${p.x},${p.y}`)
                            .join(" ")}
                          fill={piece.color}
                          fillOpacity={0.45}
                          stroke={piece.color}
                          strokeWidth={10}
                        />
                      ))}
                    </svg>
                  ) : (
                    <div className="flex flex-wrap items-center justify-center gap-1.5 px-2">
                      {(summary.settingsTags.length > 0
                        ? summary.settingsTags
                        : ["Chưa xếp"]
                      ).map((tag) => (
                        <span
                          key={tag}
                          className="tag-pill bg-[var(--bg-surface)] border border-[var(--border-hairline)] text-[var(--text-secondary)] !py-0.5 !px-2"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="p-4 flex-1 flex flex-col gap-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-[var(--text-primary)] truncate">
                        <button type="button" className="hover:text-[var(--brand)]">{order.title}</button>
                      </h3>
                      <p className="text-xs text-[var(--text-secondary)] truncate mt-0.5 inline-flex items-center">
                        {isStriped && <StripedSwatch />}
                        {order.customer || summary.progressLabel}
                      </p>
                    </div>
                    <StatusLabel status={summary.status} />
                  </div>
                  <div className="mt-auto space-y-1.5">
                    <div className="flex items-baseline justify-between text-xs">
                      <span className="text-[var(--text-secondary)]">
                        {summary.progressLabel}
                      </span>
                      <strong className="text-sm font-semibold tabular-nums text-[var(--text-primary)]">
                        {formatPercent(utilization)}
                      </strong>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-[var(--track)] overflow-hidden">
                      <div
                        style={{ width: `${Math.min(100, utilization ?? 0)}%` }}
                        className={`h-full rounded-full transition-all duration-300 ${
                          utilization === null
                            ? "bg-transparent"
                            : utilizationBarClass(utilization)
                        }`}
                      />
                    </div>
                  </div>
                  <div className="pt-1 border-t border-[var(--border-hairline)] -mx-4 px-3 -mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs tabular-nums text-[var(--text-secondary)]">
                      {summary.completedAtMs
                        ? formatDateTime(summary.completedAtMs)
                        : "—"}
                    </span>
                    {renderActions(row)}
                  </div>
                </div>
              </article>
            );
          })}
          {filtered.length === 0 && (
            <div className="sm:col-span-2 lg:col-span-3 panel bg-cutting-grid py-10 text-center text-[var(--text-secondary)] text-sm">
              Không có đơn hàng nào khớp bộ lọc.
            </div>
          )}
        </div>
      ) : (
      <div className="panel overflow-hidden">
        <div className="lg:hidden divide-y divide-[var(--border-hairline)]">
          {filtered.map((row) => {
            const { order, summary } = row;
            const utilization = summary.averageUtilization;
            return (
              <div key={row.key} className="p-4">
                <button
                  type="button"
                  onClick={() => openRow(row)}
                  className="w-full space-y-2 text-left text-sm cursor-pointer"
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-base font-semibold">
                      {order.title}
                    </span>
                    <StatusLabel status={summary.status} />
                  </span>
                  <span className="flex items-center justify-between gap-2 text-[var(--text-body)]">
                    <span className="min-w-0">
                      {summary.progressLabel}
                      {summary.directionLabel ? ` · ${summary.directionLabel}` : ""}
                    </span>
                    <span className="flex items-center gap-2 shrink-0">
                      <span className="block h-1.5 w-16 rounded-full bg-[var(--track)] overflow-hidden">
                        <span
                          style={{ width: `${Math.min(100, utilization ?? 0)}%` }}
                          className={`block h-full rounded-full ${
                            utilization === null
                              ? "bg-transparent"
                              : utilizationBarClass(utilization)
                          }`}
                        />
                      </span>
                      <strong className="text-base font-semibold tabular-nums text-[var(--text-primary)]">
                        {formatPercent(utilization)}
                      </strong>
                    </span>
                  </span>
                  {summary.completedAtMs && (
                    <span className="block text-xs tabular-nums text-[var(--text-secondary)]">
                      Hoàn thành: {formatDateTime(summary.completedAtMs)}
                    </span>
                  )}
                </button>
                <div className="mt-2">{renderActions(row)}</div>
              </div>
            );
          })}
          {filtered.length === 0 && (
            <div className="py-10 text-center text-[var(--text-secondary)] text-sm">
              Không có đơn hàng nào khớp bộ lọc.
            </div>
          )}
        </div>
        <div className="hidden lg:block overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-canvas)]/60 text-xs uppercase tracking-wider text-[var(--text-secondary)]">
                <th className="py-3 px-4 font-medium">Tên đơn</th>
                <th className="py-3 px-4 font-medium">Khách hàng</th>
                <th className="py-3 px-4 font-medium">Chiều đặt</th>
                <th className="py-3 px-4 font-medium">Tiến độ</th>
                <th className="py-3 px-4 font-medium">Hiệu suất đơn</th>
                <th className="py-3 px-4 font-medium">Trạng thái</th>
                <th className="py-3 px-4 font-medium">Hoàn thành</th>
                <th className="py-3 px-4 font-medium">
                  <span className="sr-only">Sửa hoặc xóa</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-hairline)]">
              {filtered.map((row) => {
                const { order, summary } = row;
                const utilization = summary.averageUtilization;
                const isStriped = fabricTypeOf(order) === "striped";
                return (
                  <tr
                    key={row.key}
                    onClick={() => openRow(row)}
                    className="hover:bg-[var(--bg-canvas)]/70 cursor-pointer transition-colors duration-150"
                  >
                    <td className="py-3.5 px-4 font-semibold text-[var(--text-primary)]">
                      <button type="button" className="text-left hover:text-[var(--brand)]" onClick={event => {
                        event.stopPropagation();
                        openRow(row);
                      }}>
                        {order.title}
                      </button>
                    </td>
                    <td className="py-3.5 px-4 text-[var(--text-body)]">
                      {order.customer || "—"}
                    </td>
                    <td className="py-3.5 px-4 text-[var(--text-body)]">
                      <span className="inline-flex items-center">
                        {isStriped && <StripedSwatch />}
                        {summary.settingsTags.length > 0
                          ? summary.settingsTags.join(" · ")
                          : "—"}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-[var(--text-body)]">
                      {summary.progressLabel}
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="space-y-1">
                        <span className="block text-base font-semibold tabular-nums text-[var(--text-primary)]">
                          {formatPercent(utilization)}
                        </span>
                        <div className="h-1.5 w-20 rounded-full bg-[var(--track)] overflow-hidden">
                          <div
                            style={{ width: `${Math.min(100, utilization ?? 0)}%` }}
                            className={`h-full rounded-full transition-all duration-300 ${
                              utilization === null
                                ? "bg-transparent"
                                : utilizationBarClass(utilization)
                            }`}
                          />
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <StatusLabel status={summary.status} />
                    </td>
                    <td className="py-3.5 px-4 tabular-nums whitespace-nowrap text-[var(--text-secondary)]">
                      {summary.completedAtMs
                        ? formatDateTime(summary.completedAtMs)
                        : "—"}
                    </td>
                    <td className="py-2 px-4">{renderActions(row)}</td>
                  </tr>
                );
              })}
              {filtered.length === 0 && (
                <tr>
                  <td
                    colSpan={8}
                    className="py-10 text-center text-[var(--text-secondary)] text-sm"
                  >
                    Không có đơn hàng nào khớp bộ lọc.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
      )}
    </div>
  );
}
