import { ReactNode, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  X,
  Bell,
  ClipboardList,
  LayoutDashboard,
  Moon,
  ScanLine,
  Scissors,
  Search,
  Sun,
} from "lucide-react";
import { summarizeOrder } from "../data/orderInsights";
import { OrderItem, WorkspaceId } from "../types/ppnest";
import { InsightsPanel } from "./InsightsPanel";
import { TeamMembers } from "./TeamMembers";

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
const MOBILE_SWIPE_QUERY = "(max-width: 799px)";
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
  const searchRef = useRef<HTMLDialogElement>(null);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const [visitedWorkspaces, setVisitedWorkspaces] = useState<
    Record<string, boolean>
  >(() => ({ [activeWorkspace]: true }));

  useEffect(() => {
    setVisitedWorkspaces((prev) =>
      prev[activeWorkspace] ? prev : { ...prev, [activeWorkspace]: true }
    );
  }, [activeWorkspace]);

  useEffect(() => {
    const activeItem = WORKSPACE_ITEMS.find(
      (item) => item.id === activeWorkspace
    );
    document.title = activeItem
      ? `${activeItem.label} — PPNest`
      : "PPJ GROUP — PPNest";
  }, [activeWorkspace]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem(THEME_STORAGE_KEY, theme);
  }, [theme]);

  useEffect(() => {
    if (awesomeOpen) searchRef.current?.showModal();
    else {
      searchRef.current?.close();
      setQuery("");
    }
  }, [awesomeOpen]);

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
        setInsightsOpen(false);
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

    if (!window.matchMedia(MOBILE_SWIPE_QUERY).matches) return;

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

  const hasUnfinishedOrders = orders.some(
    (order) => summarizeOrder(order).status !== "completed"
  );
  const themeLabel = theme === "dark" ? "Chế độ sáng" : "Chế độ tối";
  const openOrder = (id: string) => {
    setInsightsOpen(false);
    onOpenOrder(id);
  };

  return (
    <div className="management-shell flex h-[100dvh] flex-col">
      <header className="site-header">
        <div className="notion-container topbar">
          <button type="button" className="brand" onClick={() => onSelectWorkspace("dashboard")}>
            <img src="/opus.svg" width="36" height="30" alt="" />
            PPNest
          </button>
          <nav aria-label="Điều hướng chính" className="workspace-nav">
            {WORKSPACE_ITEMS.map(({ id, label, shortLabel, icon: Icon }) => (
              <button type="button" key={id} aria-current={id === activeWorkspace ? "page" : undefined}
                onClick={() => { setInsightsOpen(false); onSelectWorkspace(id); }}>
                <Icon size={18} />
                <span className="hidden lg:inline">{label}</span>
                <span className="lg:hidden">{shortLabel}</span>
                {id === activeWorkspace && <ArrowRight className="nav-pointer" size={16} />}
              </button>
            ))}
            <TeamMembers variant="rail" />
          </nav>
          <div className="top-tools">
            <button type="button" className="quick-search" aria-label="Tìm nhanh" title="Tìm nhanh (Ctrl+G)" onClick={() => setAwesomeOpen(true)}>
              <Search size={17} /><span>Tìm nhanh</span><kbd>Ctrl G</kbd>
            </button>
            <button type="button" title={themeLabel} aria-label={themeLabel}
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
              {theme === "dark" ? <Sun size={20} /> : <Moon size={20} />}
            </button>
            <button type="button" title="Thông báo và hoạt động" aria-label="Thông báo và hoạt động"
              aria-expanded={insightsOpen} onClick={() => setInsightsOpen(!insightsOpen)}>
              <Bell size={20} />
              {hasUnfinishedOrders && <i className="notification-dot" />}
            </button>
          </div>
        </div>
      </header>
      <main className="relative flex flex-1 min-w-0 min-h-0">
        <div
          ref={pagesTrackRef}
          onScroll={handlePagesScroll}
          onTouchStart={releaseScrollTarget}
          className="pages-track min-w-0"
        >
          {WORKSPACE_ITEMS.map((item) => (
            <div key={item.id} inert={activeWorkspace !== item.id}
              className={"page-item"}>
              {visitedWorkspaces[item.id] ? pages[item.id] : null}
            </div>
          ))}
        </div>
        {insightsOpen && <>
          <button type="button" className="absolute inset-0 z-10 bg-slate-950/15" aria-label="Đóng hoạt động" onClick={() => setInsightsOpen(false)} />
          <InsightsPanel orders={orders} onOpenOrder={openOrder} />
        </>}
      </main>
      <dialog className="search-dialog" ref={searchRef} aria-label="Tìm nhanh"
        onClose={() => setAwesomeOpen(false)}
        onClick={(event) => { if (event.target === event.currentTarget) setAwesomeOpen(false); }}>
        <div className="panel-mockup overflow-hidden">
          <div className="flex items-center gap-3 px-4 py-3 border-b border-[var(--border-hairline)]">
            <Search size={18} />
            <input autoFocus aria-label="Tìm màn hình hoặc đơn hàng" value={query} onChange={event => setQuery(event.target.value)}
              className="flex-1 min-w-0 bg-transparent outline-none" placeholder="Tìm màn hình hoặc đơn hàng…" />
            <button type="button" aria-label="Đóng tìm kiếm" onClick={() => setAwesomeOpen(false)}><X size={18} /></button>
          </div>
          <div className="max-h-[60dvh] overflow-auto p-2">
            {matchedWorkspaces.map(({id, label, icon: Icon}) => (
              <button type="button" key={id} className="search-result"
                onClick={() => { onSelectWorkspace(id); setAwesomeOpen(false); setInsightsOpen(false); }}>
                <Icon size={17} />{label}
              </button>
            ))}
            <h2 className="p-3 text-xs text-[var(--text-secondary)]">Đơn hàng</h2>
            {matchedOrders.slice(0, 10).map(order => (
              <button key={order.id} type="button" className="search-result"
                onClick={() => { openOrder(order.id); setAwesomeOpen(false); }}>
                <span className="truncate">{order.title}</span>
                <span className="ml-auto truncate text-xs text-[var(--text-secondary)]">{order.customer}</span>
              </button>
            ))}
            {!matchedOrders.length && <p className="px-3 pb-3">Không tìm thấy đơn hàng.</p>}
          </div>
        </div>
      </dialog>
    </div>
  );
}
