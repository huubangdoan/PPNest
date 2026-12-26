import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CutPlanView } from "./components/CutPlanView";
import { DashboardView } from "./components/DashboardView";
import { DeskShell } from "./components/DeskShell";
import { DigitizerView } from "./components/DigitizerView";
import { NestingView } from "./components/NestingView";
import {
  DeleteOrderDialog,
  EditableOrder,
  EditOrderDialog,
} from "./components/OrderDialogs";
import { OrdersView } from "./components/OrdersView";
import {
  deleteOrder,
  listCutOrders,
  loadCutOrder,
  loadOrderDetails,
  OrderDetails,
  restoreOrder,
  saveCutOrder,
  saveOrderDetails,
} from "./data/cutApi";
import { fabricTypeOf } from "./data/orderInsights";
import {
  buildOrders,
  CompletedNestingRun,
  DbOutputEntry,
  DbTreeEntry,
  NestingSeed,
} from "./data/orderRecords";
import { CutOrderEntry } from "./types/cutting";
import { OrderItem, WorkspaceId } from "./types/ppnest";

interface DeletedOrder {
  title: string;
  restoreToken: string;
}

const UNDO_VISIBLE_MS = 10000;

async function loadDbItems<T>(command: string, url: string): Promise<T[]> {
  if ("__TAURI_INTERNALS__" in window) {
    return invoke<T[]>(command);
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url}: ${response.status}`);
  const payload = (await response.json()) as { items?: T[] };
  return payload.items ?? [];
}

async function loadInto<T>(request: Promise<T>, store: (value: T) => void) {
  try {
    store(await request);
  } catch (error) {
    console.warn("Không đọc được đơn hàng", error);
  }
}

function toEditable(order: OrderItem): EditableOrder {
  return {
    id: order.id,
    kind: order.cutting ? "cut" : "files",
    title: order.title,
    customer: order.customer,
    order: order.cutting?.order ?? null,
  };
}

export function App() {
  const [activeWorkspace, setActiveWorkspace] =
    useState<WorkspaceId>("dashboard");
  const [treeEntries, setTreeEntries] = useState<DbTreeEntry[]>([]);
  const [outputEntries, setOutputEntries] = useState<DbOutputEntry[]>([]);
  const [cutOrders, setCutOrders] = useState<CutOrderEntry[]>([]);
  const [orderDetails, setOrderDetails] = useState<
    Record<string, OrderDetails>
  >({});
  const [sessionRuns, setSessionRuns] = useState<CompletedNestingRun[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [activeCutOrderId, setActiveCutOrderId] = useState<string | null>(null);
  const [nestingSeed, setNestingSeed] = useState<NestingSeed | null>(null);
  const [editing, setEditing] = useState<EditableOrder | null>(null);
  const [deleting, setDeleting] = useState<OrderItem | null>(null);
  const [deletedOrder, setDeletedOrder] = useState<DeletedOrder | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  const orders = useMemo(
    () =>
      buildOrders(
        treeEntries,
        outputEntries,
        sessionRuns,
        cutOrders,
        orderDetails
      ),
    [treeEntries, outputEntries, sessionRuns, cutOrders, orderDetails]
  );

  const syncCutOrders = useCallback(
    () => loadInto(listCutOrders(), setCutOrders),
    []
  );

  const syncOrders = useCallback(async () => {
    await Promise.all([
      loadInto(
        loadDbItems<DbTreeEntry>("list_db_tree", "/api/db-tree"),
        setTreeEntries
      ),
      loadInto(
        loadDbItems<DbOutputEntry>("list_db_outputs", "/api/db-outputs"),
        setOutputEntries
      ),
      loadInto(loadOrderDetails(), setOrderDetails),
      syncCutOrders(),
    ]);
  }, [syncCutOrders]);

  useEffect(() => {
    if (activeWorkspace === "orders" || activeWorkspace === "dashboard") {
      void syncOrders();
    }
  }, [activeWorkspace, syncOrders]);

  useEffect(() => {
    if (!deletedOrder) return;
    const timer = setTimeout(() => setDeletedOrder(null), UNDO_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [deletedOrder]);

  const handleOpenOrder = (orderId: string) => {
    if (cutOrders.some((order) => order.id === orderId)) {
      setActiveCutOrderId(orderId);
      setActiveWorkspace("cutting");
      return;
    }
    setSelectedOrderId(orderId);
    setSelectedFileName(null);
    setActiveWorkspace("orders");
  };

  const handleOpenInNesting = (order: OrderItem) => {
    const unfinished = order.files.filter((file) => file.output === null);
    setNestingSeed({
      orderId: order.id,
      fabricType: fabricTypeOf(order),
      files: unfinished.length > 0 ? unfinished : order.files,
    });
    setActiveWorkspace("nesting");
  };

  const saveEditedOrder = async (edited: EditableOrder) => {
    const { id, kind, title, customer, order } = edited;
    if (kind === "files") {
      await saveOrderDetails(id, { title, customer });
    } else {
      const { data } = await loadCutOrder(id);
      const sameQuantities = Object.entries(data.order).every(
        ([size, count]) => order?.[size] === count
      );
      const changes = sameQuantities
        ? {}
        : {
            data: { ...data, order: order ?? data.order },
            result: null,
            markerResult: null,
          };
      await saveCutOrder({ id, title, customer, ...changes });
    }
    await syncOrders();
    setEditing(null);
  };

  const confirmDelete = async (order: OrderItem) => {
    const restoreToken = await deleteOrder(
      order.id,
      order.cutting ? "cut" : "files"
    );
    setSessionRuns((runs) => runs.filter((run) => run.orderId !== order.id));
    setSelectedOrderId((id) => (id === order.id ? null : id));
    setActiveCutOrderId((id) => (id === order.id ? null : id));
    setRestoreError(null);
    setDeletedOrder({ title: order.title, restoreToken });
    await syncOrders();
    setDeleting(null);
  };

  const undoDelete = async () => {
    if (!deletedOrder) return;
    try {
      await restoreOrder(deletedOrder.restoreToken);
      setDeletedOrder(null);
      await syncOrders();
    } catch (error) {
      setRestoreError(error instanceof Error ? error.message : String(error));
    }
  };

  const withOrder = (action: (order: OrderItem) => void) => (id: string) => {
    const order = orders.find((known) => known.id === id);
    if (order) action(order);
  };

  return (
    <>
      <DeskShell
        activeWorkspace={activeWorkspace}
        onSelectWorkspace={(workspace) => {
          if (workspace !== "orders") {
            setSelectedOrderId(null);
          }
          setActiveWorkspace(workspace);
        }}
        orders={orders}
        onOpenOrder={handleOpenOrder}
        pages={{
          dashboard: (
            <DashboardView
              orders={orders}
              onNavigate={setActiveWorkspace}
              onOpenOrder={handleOpenOrder}
              onOpenInNesting={handleOpenInNesting}
            />
          ),
          cutting: (
            <CutPlanView
              orders={cutOrders}
              activeOrderId={activeCutOrderId}
              onSelectOrder={setActiveCutOrderId}
              onOrdersChanged={syncCutOrders}
              onEditOrder={withOrder((order) => setEditing(toEditable(order)))}
              onDeleteOrder={withOrder(setDeleting)}
            />
          ),
          nesting: (
            <NestingView
              seed={nestingSeed}
              onNestingCompleted={(runs) =>
                setSessionRuns((prev) => [...prev, ...runs])
              }
            />
          ),
          orders: (
            <OrdersView
              orders={orders}
              selectedOrderId={selectedOrderId}
              selectedFileName={selectedFileName}
              onSelectOrder={(orderId) => {
                if (orderId) handleOpenOrder(orderId);
                else setSelectedOrderId(null);
              }}
              onSelectFile={setSelectedFileName}
              onOpenInNesting={handleOpenInNesting}
              onEditOrder={(order) => setEditing(toEditable(order))}
              onDeleteOrder={setDeleting}
            />
          ),
          digitizer: <DigitizerView />,
        }}
      />
      {editing && (
        <EditOrderDialog
          target={editing}
          onSave={saveEditedOrder}
          onClose={() => setEditing(null)}
        />
      )}
      {deleting && (
        <DeleteOrderDialog
          target={toEditable(deleting)}
          fileCount={deleting.files.length}
          onConfirm={() => confirmDelete(deleting)}
          onClose={() => setDeleting(null)}
        />
      )}
      {deletedOrder && (
        <div
          role="status"
          className="fixed inset-x-4 bottom-20 z-40 mx-auto flex w-fit max-w-full items-center gap-4 rounded-full bg-[var(--btn-primary-bg)] py-1 pl-5 pr-1 text-[var(--btn-primary-text)] md:bottom-6"
        >
          <span className="min-w-0 break-words">
            {restoreError ?? `Đã xóa đơn ${deletedOrder.title}`}
          </span>
          <button
            type="button"
            onClick={() => void undoDelete()}
            className="pill shrink-0 underline"
          >
            Hoàn tác
          </button>
        </div>
      )}
    </>
  );
}

export default App;
