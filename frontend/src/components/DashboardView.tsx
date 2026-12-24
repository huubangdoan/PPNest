import { ArrowUpRight, ClipboardList, Layers, ScanLine } from "lucide-react";
import { FABRIC_TYPE_OPTIONS } from "../data/mockData";
import { OrderItem, WorkspaceId } from "../types/ppnest";

interface DashboardViewProps {
  orders: OrderItem[];
  onNavigate: (workspace: WorkspaceId) => void;
  onOpenOrder: (orderId: string) => void;
}

export function DashboardView({
  orders,
  onNavigate,
  onOpenOrder,
}: DashboardViewProps) {
  const completedOrders = orders.filter((o) => o.utilizationPercent !== null);
  const avgUtilization =
    completedOrders.length > 0
      ? (
          completedOrders.reduce(
            (sum, o) => sum + (o.utilizationPercent ?? 0),
            0
          ) / completedOrders.length
        ).toFixed(1)
      : "0.0";

  const totalPieces = orders.reduce((sum, o) => sum + o.pieceCount, 0);

  const numberCards = [
    {
      label: "Tổng đơn hàng",
      value: String(orders.length),
      sub: `${orders.filter((o) => o.status === "pending").length} đơn chờ xếp`,
    },
    {
      label: "Hiệu suất xếp vải TB",
      value: `${avgUtilization}%`,
      sub: `Trên ${completedOrders.length} sơ đồ đã chạy`,
    },
    {
      label: "Tổng mảnh rập đang quản lý",
      value: String(totalPieces),
      sub: "Từ các đơn hàng hiện tại",
    },
    {
      label: "Mảnh rập số hóa thư viện",
      value: "128",
      sub: "Sẵn sàng đối chiếu tương đồng",
    },
  ];

  const shortcuts = [
    {
      title: "Tạo sơ đồ xếp vải mới",
      desc: "Nhập JSON, chọn loại vải và xem trực quan khổ vải",
      icon: Layers,
      target: "nesting" as WorkspaceId,
    },
    {
      title: "Quản lý đơn hàng",
      desc: "Xem danh sách đơn, trạng thái và mở nhanh vào Nesting",
      icon: ClipboardList,
      target: "orders" as WorkspaceId,
    },
    {
      title: "Tách rập từ hình ảnh",
      desc: "Số hóa mảnh rập từ ảnh và tìm mảnh có thông số tương tự",
      icon: ScanLine,
      target: "digitizer" as WorkspaceId,
    },
  ];

  return (
    <div className="p-3 sm:p-6 max-w-7xl mx-auto space-y-4 sm:space-y-6">
      <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-3 sm:px-4 py-3 flex flex-wrap items-center justify-between gap-3 border-l-4 border-l-[var(--accent)]">
        <div className="flex items-center gap-3">
          <div className="bg-white/95 rounded px-2 py-1 flex items-center">
            <img
              src="/ppj-logo.png"
              alt="PPJ GROUP"
              className="h-7 w-auto object-contain"
            />
          </div>
          <div>
            <div className="text-xs font-semibold text-[var(--text-primary)]">
              Hệ thống Xếp vải & Số hóa Rập PPJ GROUP
            </div>
            <div className="text-[11px] text-[var(--text-secondary)]">
              Tối ưu định mức vải, quản lý đơn hàng và tra cứu mảnh rập đồng bộ
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onNavigate("nesting")}
          className="w-full sm:w-auto px-3.5 py-2 rounded-md bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] text-xs font-semibold hover:opacity-90 cursor-pointer"
        >
          + Xếp vải mới
        </button>
      </section>

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        {numberCards.map((card) => (
          <div key={card.label} className="dashboard-card highlight-accent">
            <div className="text-[11px] sm:text-xs text-[var(--text-secondary)]">
              {card.label}
            </div>
            <div className="text-xl sm:text-2xl font-semibold text-[var(--text-primary)] mt-1">
              {card.value}
            </div>
            <div className="text-[10px] sm:text-[11px] text-[var(--accent)] mt-1">
              {card.sub}
            </div>
          </div>
        ))}
      </section>

      <section>
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)] mb-2.5">
          Lối tắt nhanh
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {shortcuts.map((sc) => {
            const Icon = sc.icon;
            return (
              <button
                key={sc.title}
                type="button"
                onClick={() => onNavigate(sc.target)}
                className="text-left bg-[var(--bg-surface)] border border-[var(--border-subtle)] hover:border-[var(--border-highlight)] hover:bg-[var(--bg-elevated)] rounded-lg p-4 transition-colors cursor-pointer group"
              >
                <div className="flex items-center justify-between">
                  <div className="w-8 h-8 rounded-md bg-[var(--bg-elevated)] border border-[var(--border-subtle)] flex items-center justify-center text-[var(--accent)]">
                    <Icon className="w-4 h-4" />
                  </div>
                  <ArrowUpRight className="w-4 h-4 text-[var(--text-secondary)] group-hover:text-[var(--accent)]" />
                </div>
                <div className="mt-3 text-sm font-medium text-[var(--text-primary)]">
                  {sc.title}
                </div>
                <div className="mt-1 text-xs text-[var(--text-secondary)]">
                  {sc.desc}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-[var(--border-subtle)] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[var(--text-primary)]">
            Đơn hàng gần đây
          </h2>
          <button
            type="button"
            onClick={() => onNavigate("orders")}
            className="text-xs text-[var(--accent)] hover:underline cursor-pointer"
          >
            Xem tất cả
          </button>
        </div>
        <div className="md:hidden divide-y divide-[var(--border-subtle)]">
          {orders.map((order) => {
            const fabricLabel =
              FABRIC_TYPE_OPTIONS.find((f) => f.value === order.fabricType)
                ?.label ?? order.fabricType;
            return (
              <button
                key={order.id}
                type="button"
                onClick={() => onOpenOrder(order.id)}
                className="w-full text-left p-3 hover:bg-[var(--bg-elevated)] space-y-1 cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-[var(--accent)] truncate">
                    {order.id}
                  </span>
                  <span className="text-xs font-semibold text-[var(--success)] shrink-0">
                    {order.utilizationPercent !== null
                      ? `${order.utilizationPercent}%`
                      : "—"}
                  </span>
                </div>
                <div className="text-xs font-medium text-[var(--text-primary)] truncate">
                  {order.title}
                </div>
                <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                  <span>{fabricLabel} • {order.fabricWidthCm} cm</span>
                  <span>{order.updatedAt}</span>
                </div>
              </button>
            );
          })}
        </div>
        <div className="hidden md:block overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-[var(--bg-canvas)] border-b border-[var(--border-subtle)] text-[var(--text-secondary)]">
                <th className="py-2.5 px-4 font-medium">Mã đơn</th>
                <th className="py-2.5 px-4 font-medium">Tên mẫu</th>
                <th className="py-2.5 px-4 font-medium">Loại vải</th>
                <th className="py-2.5 px-4 font-medium">Khổ vải</th>
                <th className="py-2.5 px-4 font-medium">Hiệu suất</th>
                <th className="py-2.5 px-4 font-medium">Cập nhật</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {orders.map((order) => {
                const fabricLabel =
                  FABRIC_TYPE_OPTIONS.find((f) => f.value === order.fabricType)
                    ?.label ?? order.fabricType;
                return (
                  <tr
                    key={order.id}
                    onClick={() => onOpenOrder(order.id)}
                    className="hover:bg-[var(--bg-elevated)] cursor-pointer"
                  >
                    <td className="py-2.5 px-4 font-mono text-[var(--accent)]">
                      {order.id}
                    </td>
                    <td className="py-2.5 px-4 font-medium text-[var(--text-primary)]">
                      {order.title}
                    </td>
                    <td className="py-2.5 px-4 text-[var(--text-secondary)]">
                      {fabricLabel}
                    </td>
                    <td className="py-2.5 px-4 text-[var(--text-secondary)]">
                      {order.fabricWidthCm} cm
                    </td>
                    <td className="py-2.5 px-4 text-[var(--success)] font-medium">
                      {order.utilizationPercent !== null
                        ? `${order.utilizationPercent}%`
                        : "—"}
                    </td>
                    <td className="py-2.5 px-4 text-[var(--text-secondary)]">
                      {order.updatedAt}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
