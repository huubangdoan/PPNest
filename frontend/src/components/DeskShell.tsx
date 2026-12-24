import { ReactNode, useEffect, useRef, useState } from "react";
import {
  Bell,
  ClipboardList,
  LayoutDashboard,
  Layers,
  Moon,
  ScanLine,
  Search,
  Sparkles,
  Sun,
} from "lucide-react";
import { OrderItem, WorkspaceId } from "../types/ppnest";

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
  { id: "dashboard", label: "Dashboard", shortLabel: "Tổng quan", icon: LayoutDashboard },
  { id: "nesting", label: "Xếp vải (Nesting)", shortLabel: "Xếp vải", icon: Layers },
  { id: "orders", label: "Đơn hàng", shortLabel: "Đơn hàng", icon: ClipboardList },
  { id: "digitizer", label: "Tách rập từ ảnh", shortLabel: "Tách rập", icon: ScanLine },
];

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
    const saved = localStorage.getItem("ppnest-theme");
    return saved === "light" ? "light" : "dark";
  });

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("ppnest-theme", theme);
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

  const scrollToWorkspace = (workspaceId: WorkspaceId) => {
    const idx = WORKSPACE_ITEMS.findIndex((item) => item.id === workspaceId);
    if (idx < 0) return;
    const pagesTrack = pagesTrackRef.current;
    const sidebarTrack = sidebarTrackRef.current;
    isProgrammaticScroll.current = true;
    if (programmaticScrollTimer.current !== null) {
      window.clearTimeout(programmaticScrollTimer.current);
    }
    programmaticScrollTimer.current = window.setTimeout(() => {
      isProgrammaticScroll.current = false;
      programmaticScrollTimer.current = null;
    }, 450);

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

    if (isProgrammaticScroll.current) return;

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

  return (
    <div className="h-[100dvh] flex flex-col overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <div className="h-[3px] w-full bg-gradient-to-r from-[#001756] via-[#38bdf8] to-[#AD0303] shrink-0" />
      <header className="h-12 bg-[var(--bg-surface)] border-b border-[var(--border-subtle)] px-3 sm:px-4 flex items-center justify-between gap-2 shrink-0 z-30">
        <div className="flex items-center gap-2 shrink-0">
          <div className="bg-white/95 rounded px-1.5 py-0.5 flex items-center">
            <img
              src="/ppj-logo.png"
              alt="PPJ GROUP"
              className="h-5 sm:h-6 w-auto object-contain"
            />
          </div>
          <span className="h-4 w-px bg-[var(--border-subtle)]" />
          <span className="font-semibold text-sm tracking-tight text-[var(--text-primary)]">
            PPNest
          </span>
          <span className="hidden sm:inline-flex text-[11px] px-2 py-0.5 rounded bg-[var(--bg-elevated)] text-[var(--accent)] border border-[var(--border-highlight)] font-medium">
            PPJ GROUP
          </span>
        </div>

        <button
          type="button"
          onClick={() => setAwesomeOpen(true)}
          title="Tìm nhanh (Ctrl + G)"
          className="hidden sm:flex w-full max-w-md mx-4 h-8 px-3 rounded-md bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] border border-[var(--border-subtle)] items-center justify-between text-xs text-[var(--text-secondary)] transition-colors cursor-pointer"
        >
          <span className="flex items-center gap-2 truncate">
            <Search className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Tìm nhanh workspace, đơn hàng, rập...</span>
          </span>
          <kbd className="px-1.5 py-0.5 text-[10px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] rounded text-[var(--text-secondary)] shrink-0">
            Ctrl + G
          </kbd>
        </button>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setAwesomeOpen(true)}
            title="Tìm nhanh"
            className="sm:hidden w-8 h-8 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-secondary)] cursor-pointer"
          >
            <Search className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            title={theme === "dark" ? "Chuyển sang chế độ sáng" : "Chuyển sang chế độ tối"}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-xs text-[var(--text-primary)] cursor-pointer"
          >
            {theme === "dark" ? (
              <Sun className="w-3.5 h-3.5 text-[var(--accent)]" />
            ) : (
              <Moon className="w-3.5 h-3.5 text-[var(--accent)]" />
            )}
            <span className="hidden sm:inline">
              {theme === "dark" ? "Sáng" : "Tối"}
            </span>
          </button>
          <button
            type="button"
            title="Thông báo"
            className="w-8 h-8 rounded-md hover:bg-[var(--bg-elevated)] flex items-center justify-center text-[var(--text-secondary)]"
          >
            <Bell className="w-4 h-4" />
          </button>
          <div className="flex items-center gap-2 pl-2 border-l border-[var(--border-subtle)]">
            <div className="w-7 h-7 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-highlight)] text-[var(--accent)] flex items-center justify-center text-xs font-medium">
              KT
            </div>
            <span className="text-xs font-medium text-[var(--text-primary)] hidden sm:inline">
              Kỹ thuật Rập
            </span>
          </div>
        </div>
      </header>

      <div className="flex flex-1 min-h-0">
        <aside className="hidden md:flex w-56 bg-[var(--bg-surface)] border-r border-[var(--border-subtle)] p-3 flex-col justify-between shrink-0 min-h-0">
          <div className="flex flex-col min-h-0">
            <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-secondary)] shrink-0">
              Workspaces
            </div>
            <nav
              ref={sidebarTrackRef}
              onScroll={handleSidebarScroll}
              className="sidebar-nav-track mt-1 max-h-60"
            >
              {WORKSPACE_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeWorkspace === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => onSelectWorkspace(item.id)}
                    className={`sidebar-nav-pill w-full flex items-center gap-2.5 px-3 py-2.5 rounded-full text-[13px] cursor-pointer ${
                      active
                        ? "bg-[var(--bg-elevated)] text-[var(--accent)] font-semibold border border-[var(--border-highlight)] border-l-[3px] border-l-[var(--accent)]"
                        : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] border border-transparent"
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="p-2.5 rounded-md bg-[var(--bg-canvas)] border border-[var(--border-subtle)] border-t-2 border-t-[var(--accent)] text-xs text-[var(--text-secondary)] shrink-0">
            <div className="flex items-center gap-1.5 font-medium text-[var(--text-primary)]">
              <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
              PPJ GROUP • Rust Solver
            </div>
            <p className="mt-1 text-[11px] text-[var(--text-secondary)] leading-relaxed">
              Kết nối trực tiếp bộ giải xếp vải nesting-cli (6000 × 1500 mm).
            </p>
          </div>
        </aside>

        <div
          ref={pagesTrackRef}
          onScroll={handlePagesScroll}
          className="pages-track"
        >
          {WORKSPACE_ITEMS.map((item) => (
            <div key={item.id} className="page-item">
              {pages[item.id]}
            </div>
          ))}
        </div>
      </div>

      <nav className="md:hidden bg-[var(--bg-surface)] border-t border-[var(--border-subtle)] px-2 py-1 pb-safe grid grid-cols-4 gap-1 shrink-0 z-30">
        {WORKSPACE_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeWorkspace === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectWorkspace(item.id)}
              className={`flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-lg text-[10px] transition-colors cursor-pointer ${
                active
                  ? "text-[var(--accent)] bg-[var(--bg-elevated)] font-semibold"
                  : "text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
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
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-start justify-center pt-20 px-4"
          onClick={() => setAwesomeOpen(false)}
        >
          <div
            className="w-full max-w-lg bg-[var(--bg-surface)] rounded-lg border border-[var(--border-subtle)] shadow-2xl overflow-hidden"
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
                <div className="px-2 py-1 text-[11px] font-semibold uppercase text-[var(--text-secondary)]">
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
                <div className="px-2 py-1 text-[11px] font-semibold uppercase text-[var(--text-secondary)]">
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
