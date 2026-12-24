import { ReactNode, useEffect, useRef, useState } from "react";
import {
  Bell,
  ClipboardList,
  LayoutDashboard,
  Layers,
  Moon,
  PanelLeft,
  ScanLine,
  Search,
  Sun,
} from "lucide-react";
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
  { id: "dashboard", label: "Tổng quan", shortLabel: "Tổng quan", icon: LayoutDashboard },
  { id: "nesting", label: "Xếp vải", shortLabel: "Xếp vải", icon: Layers },
  { id: "orders", label: "Đơn hàng", shortLabel: "Đơn hàng", icon: ClipboardList },
  { id: "digitizer", label: "Tách rập từ ảnh", shortLabel: "Tách rập", icon: ScanLine },
];

const THEME_STORAGE_KEY = "ppnest-appearance";
const SCROLL_START_LIMIT_MS = 450;
const SCROLL_SETTLE_MS = 200;
const HEADER_BUTTON_CLASS =
  "w-9 h-9 rounded-xl hover:bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-primary)] cursor-pointer";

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
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [insightsOpen, setInsightsOpen] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);
  const sidebarTrackRef = useRef<HTMLDivElement | null>(null);
  const pagesTrackRef = useRef<HTMLDivElement | null>(null);
  const lastSyncedSidebarTop = useRef<number | null>(null);
  const lastSyncedPagesLeft = useRef<number | null>(null);
  const scrollTriggeredWorkspace = useRef<WorkspaceId | null>(null);
  const programmaticScrollTimer = useRef<number | null>(null);
  const isProgrammaticScroll = useRef(false);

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

  const syncSidebarToPages = (sidebar: HTMLDivElement, pagesEl: HTMLDivElement) => {
    const maxSource = sidebar.scrollHeight - sidebar.clientHeight;
    const maxTarget = pagesEl.scrollWidth - pagesEl.clientWidth;
    if (maxSource <= 0 || maxTarget <= 0) return;
    const targetLeft = (sidebar.scrollTop / maxSource) * maxTarget;
    lastSyncedPagesLeft.current = targetLeft;
    pagesEl.scrollLeft = targetLeft;
  };

  const syncPagesToSidebar = (pagesEl: HTMLDivElement, sidebar: HTMLDivElement) => {
    const maxSource = pagesEl.scrollWidth - pagesEl.clientWidth;
    const maxTarget = sidebar.scrollHeight - sidebar.clientHeight;
    if (maxSource <= 0 || maxTarget <= 0) return;
    const targetTop = (pagesEl.scrollLeft / maxSource) * maxTarget;
    lastSyncedSidebarTop.current = targetTop;
    sidebar.scrollTop = targetTop;
  };

  const releaseProgrammaticScrollAfter = (delayMs: number) => {
    if (programmaticScrollTimer.current !== null) {
      window.clearTimeout(programmaticScrollTimer.current);
    }
    programmaticScrollTimer.current = window.setTimeout(() => {
      isProgrammaticScroll.current = false;
      programmaticScrollTimer.current = null;
    }, delayMs);
  };

  const scrollToWorkspace = (workspaceId: WorkspaceId) => {
    const idx = WORKSPACE_ITEMS.findIndex((item) => item.id === workspaceId);
    if (idx < 0) return;
    const pagesTrack = pagesTrackRef.current;
    const sidebarTrack = sidebarTrackRef.current;
    isProgrammaticScroll.current = true;
    releaseProgrammaticScrollAfter(SCROLL_START_LIMIT_MS);

    if (pagesTrack) {
      const targetLeft = idx * pagesTrack.clientWidth;
      if (Math.abs(pagesTrack.scrollLeft - targetLeft) > 1) {
        pagesTrack.scrollTo({
          left: targetLeft,
          behavior: "smooth",
        });
      }
    }
    if (sidebarTrack) {
      const pills = sidebarTrack.querySelectorAll<HTMLElement>(".sidebar-nav-pill");
      const targetPill = pills[idx];
      if (targetPill) {
        targetPill.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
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
    const keepPageAligned = new ResizeObserver(() => {
      const index = WORKSPACE_ITEMS.findIndex(
        (item) => item.id === activeWorkspace
      );
      const targetLeft = index * pagesTrack.clientWidth;
      if (isProgrammaticScroll.current) return;
      if (Math.abs(pagesTrack.scrollLeft - targetLeft) < 1) return;
      lastSyncedPagesLeft.current = targetLeft;
      pagesTrack.scrollLeft = targetLeft;
    });
    keepPageAligned.observe(pagesTrack);
    return () => keepPageAligned.disconnect();
  }, [activeWorkspace]);

  const handleSidebarScroll = () => {
    const sidebarTrack = sidebarTrackRef.current;
    const pagesTrack = pagesTrackRef.current;
    if (!sidebarTrack || !pagesTrack) return;

    if (
      lastSyncedSidebarTop.current !== null &&
      Math.abs(sidebarTrack.scrollTop - lastSyncedSidebarTop.current) < 2
    ) {
      lastSyncedSidebarTop.current = null;
      return;
    }
    lastSyncedSidebarTop.current = null;

    if (isProgrammaticScroll.current) return;

    syncSidebarToPages(sidebarTrack, pagesTrack);
    const maxSource = sidebarTrack.scrollHeight - sidebarTrack.clientHeight;
    if (maxSource > 0) {
      const ratio = sidebarTrack.scrollTop / maxSource;
      const idx = Math.round(ratio * (WORKSPACE_ITEMS.length - 1));
      const target = WORKSPACE_ITEMS[idx];
      if (target && target.id !== activeWorkspace) {
        scrollTriggeredWorkspace.current = target.id;
        onSelectWorkspace(target.id);
      }
    }
  };

  const handlePagesScroll = () => {
    const sidebarTrack = sidebarTrackRef.current;
    const pagesTrack = pagesTrackRef.current;
    if (!sidebarTrack || !pagesTrack) return;

    if (
      lastSyncedPagesLeft.current !== null &&
      Math.abs(pagesTrack.scrollLeft - lastSyncedPagesLeft.current) < 2
    ) {
      lastSyncedPagesLeft.current = null;
      return;
    }
    lastSyncedPagesLeft.current = null;

    if (isProgrammaticScroll.current) {
      releaseProgrammaticScrollAfter(SCROLL_SETTLE_MS);
      return;
    }

    syncPagesToSidebar(pagesTrack, sidebarTrack);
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

  const activeItem = WORKSPACE_ITEMS.find((item) => item.id === activeWorkspace);

  return (
    <div className="h-[100dvh] md:p-3 bg-[var(--bg-frame)] text-[var(--text-primary)]">
      <div className="relative h-full flex overflow-hidden bg-[var(--bg-canvas)] md:rounded-3xl">
        {sidebarOpen && (
          <aside className="hidden md:flex w-52 shrink-0 flex-col gap-6 overflow-y-auto border-r border-[var(--border-subtle)] p-4">
            <div className="flex items-center gap-2.5 px-1">
              <span className="w-8 h-8 rounded-lg bg-white flex items-center justify-center">
                <img
                  src="/ppj-logo.png"
                  alt="PPJ GROUP"
                  className="max-w-7 max-h-7 object-contain"
                />
              </span>
              <span className="text-sm font-semibold">PPNest</span>
            </div>
            <div>
              <nav
                ref={sidebarTrackRef}
                onScroll={handleSidebarScroll}
                className="sidebar-nav-track"
              >
                {WORKSPACE_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = activeWorkspace === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      aria-current={active ? "page" : undefined}
                      onClick={() => onSelectWorkspace(item.id)}
                      className={`sidebar-nav-pill w-full flex items-center gap-2.5 px-3 py-2 rounded-xl text-[13px] text-left cursor-pointer hover:bg-[var(--bg-elevated)] ${
                        active ? "bg-[var(--bg-elevated)] font-medium" : ""
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </nav>
            </div>
            <div className="mt-auto flex items-center gap-2.5 px-1 text-xs">
              <span className="w-8 h-8 shrink-0 rounded-full bg-[var(--stat-lavender)] flex items-center justify-center font-medium">
                KT
              </span>
              Kỹ thuật Rập
            </div>
          </aside>
        )}

        <div className="flex flex-1 min-w-0 flex-col">
          <header className="h-14 shrink-0 flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-3 sm:px-5">
            <div className="flex min-w-0 items-center gap-2 text-sm">
              <button
                type="button"
                aria-label={sidebarOpen ? "Ẩn thanh bên" : "Hiện thanh bên"}
                onClick={() => setSidebarOpen((open) => !open)}
                className={`${HEADER_BUTTON_CLASS} hidden md:flex`}
              >
                <PanelLeft className="w-4 h-4" />
              </button>
              <img
                src="/ppj-logo.png"
                alt="PPJ GROUP"
                className="md:hidden h-7 w-auto rounded bg-white"
              />
              <span className="hidden sm:inline text-[var(--text-secondary)]">
                PPNest
              </span>
              <span className="hidden sm:inline text-[var(--text-secondary)]">/</span>
              <span className="truncate">{activeItem?.label}</span>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setAwesomeOpen(true)}
                className="hidden lg:flex w-44 h-9 mr-1 items-center gap-2 rounded-xl bg-[var(--bg-elevated)] px-3 text-xs text-[var(--text-secondary)] cursor-pointer"
              >
                <Search className="w-4 h-4" />
                <span className="flex-1 text-left">Tìm nhanh</span>
                <kbd className="font-sans">Ctrl G</kbd>
              </button>
              <button
                type="button"
                aria-label="Tìm nhanh"
                onClick={() => setAwesomeOpen(true)}
                className={`${HEADER_BUTTON_CLASS} lg:hidden`}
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

          <nav className="md:hidden bg-[var(--bg-canvas)] border-t border-[var(--border-subtle)] px-2 py-1 pb-safe grid grid-cols-4 gap-1 shrink-0">
            {WORKSPACE_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = activeWorkspace === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => onSelectWorkspace(item.id)}
                  className={`flex flex-col items-center justify-center gap-0.5 min-h-12 rounded-xl text-xs cursor-pointer ${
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
        </div>
      </div>

      {awesomeOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-start justify-center pt-20 px-4"
          onClick={() => setAwesomeOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-[var(--bg-canvas)] rounded-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2 px-3 py-2.5 border-b border-[var(--border-subtle)]">
              <Search className="w-4 h-4 text-[var(--text-secondary)]" />
              <input
                autoFocus
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Gõ tên màn hình hoặc mã đơn hàng (ORD-2026...)..."
                className="w-full text-sm outline-none bg-transparent text-[var(--text-primary)] placeholder:text-[var(--text-secondary)]"
              />
            </div>
            <div className="max-h-80 overflow-y-auto p-2 space-y-3">
              <div>
                <div className="px-2 py-1 text-xs text-[var(--text-secondary)]">
                  Đi tới Workspace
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
                      className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-md text-sm text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                    >
                      <Icon className="w-4 h-4 text-[var(--accent)]" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <div>
                <div className="px-2 py-1 text-xs text-[var(--text-secondary)]">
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
                    className="w-full flex items-center justify-between px-2.5 py-2 rounded-md text-sm text-[var(--text-primary)] hover:bg-[var(--bg-elevated)] cursor-pointer"
                  >
                    <span className="truncate">
                      <span className="font-mono text-xs text-[var(--accent)] mr-2">
                        {order.id}
                      </span>
                      {order.title}
                    </span>
                    <span className="text-xs text-[var(--text-secondary)] shrink-0 ml-2">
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
