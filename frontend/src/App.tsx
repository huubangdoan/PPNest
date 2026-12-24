import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { DashboardView } from "./components/DashboardView";
import { DeskShell } from "./components/DeskShell";
import { DigitizerView } from "./components/DigitizerView";
import { NestingView } from "./components/NestingView";
import { OrdersView } from "./components/OrdersView";
import { FABRIC_TYPE_OPTIONS, MOCK_ORDERS } from "./data/mockData";
import {
  FabricType,
  NestingInputJson,
  NestingOutputJson,
  OrderItem,
  WorkspaceId,
} from "./types/ppnest";

export interface CompletedNestingRun {
  fileName: string;
  input: NestingInputJson;
  output: NestingOutputJson;
  fabricType: FabricType;
}

interface DbOutputApiItem {
  fileName: string;
  mtimeMs: number;
  data: NestingOutputJson & { fileName?: string };
}

function formatTimestamp(ms: number): { timeStr: string; dateTimeStr: string } {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, "0");
  const timeStr = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const dateTimeStr = `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${timeStr}`;
  return { timeStr, dateTimeStr };
}

function mapDbOutputToOrder(item: DbOutputApiItem): OrderItem {
  const out = item.data;
  const cleanName = item.fileName.replace(/\.json$/i, "");
  const orderCode =
    out.orderCode && out.orderCode !== "PPNEST"
      ? out.orderCode
      : cleanName.toUpperCase();
  const fabricType: FabricType = out.fabricType || "one-way";
  const fabricLabel =
    FABRIC_TYPE_OPTIONS.find((f) => f.value === fabricType)?.label ?? fabricType;
  const { timeStr, dateTimeStr } = formatTimestamp(item.mtimeMs || Date.now());
  const pieceCount =
    out.totalPiecesPlaced ??
    (Array.isArray(out.placements) ? out.placements.length : 0);

  return {
    id: orderCode,
    title: item.fileName,
    customer: "PPJ GROUP",
    fabricType,
    fabricWidthCm: out.fabricWidthCm || 150,
    pieceCount,
    utilizationPercent:
      typeof out.utilizationPercent === "number" ? out.utilizationPercent : 0,
    status: "completed",
    updatedAt: dateTimeStr,
    inputJson: {
      orderCode,
      L: 6000,
      W: 1500,
      pieces: [],
    },
    cachedOutput: out,
    timeline: [
      {
        time: timeStr,
        actor: "PPNest Solver",
        action: `Đã lưu tại db/output/${item.fileName} (${out.utilizationPercent ?? 0}%) • ${fabricLabel}`,
      },
    ],
  };
}

export function App() {
  const [activeWorkspace, setActiveWorkspace] =
    useState<WorkspaceId>("dashboard");
  const [orders, setOrders] = useState<OrderItem[]>(MOCK_ORDERS);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [nestingSeedInput, setNestingSeedInput] =
    useState<NestingInputJson | null>(null);
  const [nestingSeedPath, setNestingSeedPath] = useState<string | null>(null);
  const [nestingSeedFabric, setNestingSeedFabric] =
    useState<FabricType | null>(null);

  const syncOrdersFromDbOutput = useCallback(async () => {
    try {
      let dbItems: DbOutputApiItem[] = [];
      if ("__TAURI_INTERNALS__" in window) {
        dbItems = await invoke<DbOutputApiItem[]>("list_db_outputs");
      } else {
        const resp = await fetch("/api/db-outputs");
        if (!resp.ok) return;
        const payload = (await resp.json()) as { items?: DbOutputApiItem[] };
        dbItems = payload.items ?? [];
      }

      if (dbItems.length === 0) return;

      const dbOrders = dbItems.map(mapDbOutputToOrder);
      setOrders((prev) => {
        const merged = [...dbOrders];
        for (const existing of prev) {
          const dup = merged.some(
            (m) => m.id === existing.id || m.title === existing.title
          );
          if (!dup) {
            merged.push(existing);
          }
        }
        return merged;
      });
    } catch {
    }
  }, []);

  useEffect(() => {
    void syncOrdersFromDbOutput();
  }, [syncOrdersFromDbOutput]);

  useEffect(() => {
    if (activeWorkspace === "orders" || activeWorkspace === "dashboard") {
      void syncOrdersFromDbOutput();
    }
  }, [activeWorkspace, syncOrdersFromDbOutput]);

  const handleOpenOrder = (orderId: string) => {
    setSelectedOrderId(orderId);
    setActiveWorkspace("orders");
  };

  const handleOpenInNesting = (
    input: NestingInputJson,
    fabricType: FabricType
  ) => {
    setNestingSeedInput(input);
    setNestingSeedPath(null);
    setNestingSeedFabric(fabricType);
    setActiveWorkspace("nesting");
  };

  const handleSendPattern = async (input: NestingInputJson) => {
    const relativePath = `formcut/${input.orderCode}.json`;
    const resp = await fetch("/api/db-save-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        files: [{ relativePath, content: JSON.stringify(input) }],
      }),
    });
    if (!resp.ok) throw new Error("Không lưu được rập vào thư mục db.");
    setNestingSeedInput(input);
    setNestingSeedPath(`db/${relativePath}`);
    setNestingSeedFabric("textured");
    setActiveWorkspace("nesting");
  };

  const handleNestingCompleted = (runs: CompletedNestingRun[]) => {
    if (runs.length === 0) return;
    const { timeStr, dateTimeStr } = formatTimestamp(Date.now());

    setOrders((prev) => {
      const next = [...prev];
      for (const run of runs) {
        const cleanName = run.fileName.replace(/\.json$/i, "");
        const orderCode =
          run.input.orderCode && run.input.orderCode !== "PPNEST"
            ? run.input.orderCode
            : cleanName.toUpperCase();
        const fabricLabel =
          FABRIC_TYPE_OPTIONS.find((f) => f.value === run.fabricType)?.label ??
          run.fabricType;
        const idx = next.findIndex(
          (o) => o.id === orderCode || o.title === run.fileName
        );
        const timelineEntry = {
          time: timeStr,
          actor: "PPNest Solver",
          action: `Hoàn tất xếp ${run.output.totalPiecesPlaced} mảnh (${run.output.utilizationPercent}%) • ${fabricLabel} • ${(run.output.executionTimeMs / 1000).toFixed(2)}s`,
        };

        if (idx >= 0) {
          next[idx] = {
            ...next[idx],
            fabricType: run.fabricType,
            fabricWidthCm: 150,
            pieceCount: run.output.totalPiecesPlaced,
            utilizationPercent: run.output.utilizationPercent,
            status: "completed",
            updatedAt: dateTimeStr,
            inputJson: run.input,
            cachedOutput: run.output,
            timeline: [timelineEntry, ...next[idx].timeline],
          };
        } else {
          next.unshift({
            id: orderCode,
            title: run.fileName,
            customer: "PPJ GROUP",
            fabricType: run.fabricType,
            fabricWidthCm: 150,
            pieceCount: run.output.totalPiecesPlaced,
            utilizationPercent: run.output.utilizationPercent,
            status: "completed",
            updatedAt: dateTimeStr,
            inputJson: run.input,
            cachedOutput: run.output,
            timeline: [timelineEntry],
          });
        }
      }
      return next;
    });
  };

  return (
    <DeskShell
      activeWorkspace={activeWorkspace}
      onSelectWorkspace={(ws) => {
        if (ws !== "orders") {
          setSelectedOrderId(null);
        }
        setActiveWorkspace(ws);
      }}
      orders={orders}
      onOpenOrder={handleOpenOrder}
      pages={{
        dashboard: (
          <DashboardView
            orders={orders}
            onNavigate={setActiveWorkspace}
            onOpenOrder={handleOpenOrder}
          />
        ),
        nesting: (
          <NestingView
            initialInput={nestingSeedInput}
            initialPath={nestingSeedPath}
            initialFabricType={nestingSeedFabric}
            onNestingCompleted={handleNestingCompleted}
          />
        ),
        orders: (
          <OrdersView
            orders={orders}
            selectedOrderId={selectedOrderId}
            onSelectOrder={setSelectedOrderId}
            onOpenInNesting={handleOpenInNesting}
          />
        ),
        digitizer: <DigitizerView onSendToNesting={handleSendPattern} />,
      }}
    />
  );
}

export default App;
