import { ReactNode, useEffect, useRef, useState } from "react";
import {
  Bell,
  ClipboardList,
  LayoutDashboard,
  Layers,
  Moon,
  ScanLine,
  Scissors,
  Search,
  Sun,
} from "lucide-react";
import { newestFirst, summarizeOrder } from "../data/orderInsights";
import { OrderItem, WorkspaceId } from "../types/ppnest";
import { InsightsPanel } from "./InsightsPanel";

interface DeskShellProps {
  activeWorkspace: WorkspaceId;
  onSelectWorkspace: (workspace: WorkspaceId) => void;
  orders: OrderItem[];
  onOpenOrder: (orderId: string) => void;
  pages: Record<WorkspaceId, ReactNode>;
}

const WORKSPACE_ITEMS: {
  id: WorkspaceId;
  label: string;
  shortLabel: string;
  icon: typeof LayoutDashboard;
}[] = [
  {
    id: "dashboard",
    label: "Tổng quan",
    shortLabel: "Tổng quan",
    icon: LayoutDashboard,
  },
  {
    id: "cutting",
    label: "Kế hoạch cắt",
    shortLabel: "Kế hoạch",
    icon: Scissors,
  },
  { id: "nesting", label: "Xếp vải", shortLabel: "Xếp vải", icon: Layers },
  {
    id: "orders",
    label: "Đơn hàng",
    shortLabel: "Đơn hàng",
    icon: ClipboardList,
  },
  {
    id: "digitizer",
    label: "Tách rập từ ảnh",
    shortLabel: "Tách rập",
    icon: ScanLine,
  },
];

const THEME_STORAGE_KEY = "ppnest-appearance";
const ALIGNED_WITHIN_PX = 2;
const HEADER_BUTTON_CLASS =
  "w-11 h-11 rounded-full hover:bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-primary)] cursor-pointer";

export function DeskShell({
  activeWorkspace,
  onSelectWorkspace,
  orders,
  onOpenOrder,
  pages,
}: DeskShellProps) {
  const [awesomeOpen, setAwesomeOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    return saved === "dark" ? "dark" : "light";
  });
  const [insightsOpen, setInsightsOpen] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);
  const pagesTrackRef = useRef<HTMLDivElement | null>(null);
  const scrollTriggeredWorkspace = useRef<WorkspaceId | null>(null);
  const scrollTarget = useRef<number | null>(null);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "g") {
        e.preventDefault();
        setAwesomeOpen((prev) => !prev);
      } else if (e.key === "Escape") {
        setAwesomeOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const scrollToWorkspace = (workspaceId: WorkspaceId) => {
    const pagesTrack = pagesTrackRef.current;
    if (!pagesTrack) return;
    const index = WORKSPACE_ITEMS.findIndex((item) => item.id === workspaceId);
    const targetLeft = index * pagesTrack.clientWidth;
    if (Math.abs(pagesTrack.scrollLeft - targetLeft) < ALIGNED_WITHIN_PX) {
      scrollTarget.current = null;
      return;
    }
    scrollTarget.current = targetLeft;
    pagesTrack.scrollTo({ left: targetLeft, behavior: "instant" });
  };

  const releaseScrollTarget = () => {
    scrollTarget.current = null;
  };

  useEffect(() => {
    if (scrollTriggeredWorkspace.current === activeWorkspace) {
      scrollTriggeredWorkspace.current = null;
      return;
    }
    scrollToWorkspace(activeWorkspace);
  }, [activeWorkspace]);

  useEffect(() => {
    const pagesTrack = pagesTrackRef.current;
    if (!pagesTrack) return;
    let knownWidth = pagesTrack.clientWidth;
    const keepPageAligned = new ResizeObserver(() => {
      if (pagesTrack.clientWidth === knownWidth) return;
      knownWidth = pagesTrack.clientWidth;
      scrollToWorkspace(activeWorkspace);
    });
    keepPageAligned.observe(pagesTrack);
    return () => keepPageAligned.disconnect();
  }, [activeWorkspace]);

  const handlePagesScroll = () => {
    const pagesTrack = pagesTrackRef.current;
    if (!pagesTrack) return;

    if (scrollTarget.current !== null) {
      const distance = Math.abs(pagesTrack.scrollLeft - scrollTarget.current);
      if (distance < ALIGNED_WITHIN_PX) releaseScrollTarget();
      return;
    }

    if (pagesTrack.clientWidth > 0) {
      const idx = Math.round(pagesTrack.scrollLeft / pagesTrack.clientWidth);
      const target = WORKSPACE_ITEMS[idx];
      if (target && target.id !== activeWorkspace) {
        scrollTriggeredWorkspace.current = target.id;
        onSelectWorkspace(target.id);
      }
    }
  };

  const normalized = query.trim().toLowerCase();
  const matchedWorkspaces = WORKSPACE_ITEMS.filter((item) =>
    item.label.toLowerCase().includes(normalized)
  );
  const matchedOrders = orders.filter(
    (o) =>
      o.id.toLowerCase().includes(normalized) ||
      o.title.toLowerCase().includes(normalized) ||
      o.customer.toLowerCase().includes(normalized)
  );

  const unfinishedOrders = newestFirst(orders).filter(
    (order) => summarizeOrder(order).status !== "completed"
  );
  const nextOrder =
    unfinishedOrders.find(
      (order) => summarizeOrder(order).status === "processing"
    ) ?? unfinishedOrders[0];

  return (
    <div className="h-[100dvh] flex flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="h-8 shrink-0 flex items-center justify-center bg-cobalt px-4 text-sm text-white">
        {nextOrder ? (
          <button
            type="button"
            onClick={() => onOpenOrder(nextOrder.id)}
            className="h-full max-w-full truncate cursor-pointer hover:underline focus-visible:outline-white"
          >
            Cần làm tiếp: {nextOrder.title}
          </button>
        ) : (
          <span>
            {orders.length > 0
              ? "Đã làm xong tất cả đơn"
              : "Tải tệp đơn hàng ở Kế hoạch cắt để bắt đầu"}
          </span>
        )}
      </div>

      <header className="h-14 shrink-0 flex items-center justify-between gap-6 bg-[var(--bg-surface)] px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-8">
          <span className="flex shrink-0 items-center gap-2 text-base font-medium">
            <img
              src="/ppj-logo.png"
              alt="PPJ GROUP"
              className="h-6 w-auto rounded-xs bg-white"
            />
            PPNest
          </span>
          <nav
            aria-label="Màn hình"
            className="hidden md:flex items-center gap-6"
          >
            {WORKSPACE_ITEMS.map((item) => {
              const active = activeWorkspace === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => onSelectWorkspace(item.id)}
                  className={`min-h-11 whitespace-nowrap text-sm cursor-pointer hover:text-[var(--text-primary)] ${
                    active
                      ? "font-medium underline underline-offset-8 decoration-2"
                      : "text-[var(--text-secondary)]"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>
        </div>
        <div className="flex shrink-0 items-center">
          <button
            type="button"
            aria-label="Tìm nhanh"
            title="Tìm nhanh (Ctrl G)"
            onClick={() => setAwesomeOpen(true)}
            className={HEADER_BUTTON_CLASS}
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            aria-label={
              theme === "dark"
                ? "Chuyển sang chế độ sáng"
                : "Chuyển sang chế độ tối"
            }
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            className={HEADER_BUTTON_CLASS}
          >
            {theme === "dark" ? (
              <Sun className="w-4 h-4" />
            ) : (
              <Moon className="w-4 h-4" />
            )}
          </button>
          <button
            type="button"
            aria-label={insightsOpen ? "Ẩn thông báo" : "Hiện thông báo"}
            aria-expanded={insightsOpen}
            onClick={() => setInsightsOpen((open) => !open)}
            className={HEADER_BUTTON_CLASS}
          >
            <Bell className="w-4 h-4" />
          </button>
        </div>
      </header>

      <div className="relative flex flex-1 min-h-0">
        <div
          ref={pagesTrackRef}
          onScroll={handlePagesScroll}
          onWheel={releaseScrollTarget}
          onTouchStart={releaseScrollTarget}
          className="pages-track min-w-0"
        >
          {WORKSPACE_ITEMS.map((item) => (
            <div key={item.id} className="page-item">
              {pages[item.id]}
            </div>
          ))}
        </div>
        {insightsOpen && (
          <InsightsPanel orders={orders} onOpenOrder={onOpenOrder} />
        )}
      </div>

      <nav className="md:hidden bg-[var(--bg-surface)] px-1 py-1 pb-safe grid grid-cols-5 shrink-0">
        {WORKSPACE_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeWorkspace === item.id;
          return (
            <button
              key={item.id}
              type="button"
              aria-current={active ? "page" : undefined}
              onClick={() => onSelectWorkspace(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 min-h-12 rounded-full text-sm cursor-pointer ${
                active
                  ? "bg-[var(--bg-elevated)] font-medium"
                  : "text-[var(--text-secondary)]"
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate max-w-full">{item.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {awesomeOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 flex items-start justify-center pt-20 px-4"
          onClick={() => setAwesomeOpen(false)}
        >
          <div
            className="w-full max-w-lg panel overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 px-3 py-2.5">
              <Search className="w-4 h-4 text-[var(--text-secondary)]" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Gõ tên màn hình hoặc tên đơn hàng"
                className="w-full text-sm bg-transparent text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]"
              />
            </div>
            <div className="max-h-80 overflow-y-auto p-2 space-y-3">
              <div>
                <div className="px-2 py-1 text-sm text-[var(--text-secondary)]">
                  Màn hình
                </div>
                {matchedWorkspaces.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        onSelectWorkspace(item.id);
                        setAwesomeOpen(false);
                        setQuery("");
                      }}
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-xs text-sm text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                    >
                      <Icon className="w-4 h-4 text-[var(--text-secondary)]" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <div>
                <div className="px-2 py-1 text-sm text-[var(--text-secondary)]">
                  Đơn hàng
                </div>
                {matchedOrders.slice(0, 5).map((order) => (
                  <button
                    key={order.id}
                    type="button"
                    onClick={() => {
                      onOpenOrder(order.id);
                      setAwesomeOpen(false);
                      setQuery("");
                    }}
                    className="w-full flex items-center justify-between px-2.5 py-2 rounded-xs text-sm text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                  >
                    <span className="truncate">{order.title}</span>
                    <span className="text-sm text-[var(--text-secondary)] shrink-0 ml-2">
                      {order.customer}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
