import { useCallback, useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { CutPlanView } from "./components/CutPlanView";
import { DashboardView } from "./components/DashboardView";
import { DeskShell } from "./components/DeskShell";
import { DigitizerView } from "./components/DigitizerView";
import {
  DeleteOrderDialog,
  DeleteOrdersDialog,
  EditableOrder,
  EditOrderDialog,
} from "./components/OrderDialogs";
import { OrdersView } from "./components/OrdersView";
import {
  deleteCutOrders,
  deleteOrder,
  listCutOrders,
  loadCutOrder,
  loadOrderDetails,
  OrderDetails,
  restoreOrder,
  saveCutOrder,
  saveOrderDetails,
} from "./data/cutApi";
import {
  buildOrders,
  DbOutputEntry,
  DbTreeEntry,
} from "./data/orderRecords";
import { describeRunSettings } from "./data/cutPlan";
import { CutOrderEntry, CutOrderRunSummary } from "./types/cutting";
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

let pendingOutputs: Promise<DbOutputEntry[]> | null = null;

function loadOutputs() {
  pendingOutputs ??= loadDbItems<DbOutputEntry>("list_db_outputs", "/api/db-outputs")
    .finally(() => { pendingOutputs = null; });
  return pendingOutputs;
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
  const [loading, setLoading] = useState(true);
  const [syncFailed, setSyncFailed] = useState(false);
  const [treeEntries, setTreeEntries] = useState<DbTreeEntry[]>([]);
  const [outputEntries, setOutputEntries] = useState<DbOutputEntry[]>([]);
  const [cutOrders, setCutOrders] = useState<CutOrderEntry[]>([]);
  const [orderDetails, setOrderDetails] = useState<
    Record<string, OrderDetails>
  >({});
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [selectedFileName, setSelectedFileName] = useState<string | null>(null);
  const [activeCutOrderId, setActiveCutOrderId] = useState<string | null>(null);
  const [activeCutRunId, setActiveCutRunId] = useState<string | null>(null);
  const [editing, setEditing] = useState<EditableOrder | null>(null);
  const [deleting, setDeleting] = useState<OrderItem | null>(null);
  const [deletingBatch, setDeletingBatch] = useState<{
    ids: string[];
    label: string;
  } | null>(null);
  const [deletingRun, setDeletingRun] = useState<{
    order: OrderItem;
    run: CutOrderRunSummary;
    label: string;
  } | null>(null);
  const [deletedOrder, setDeletedOrder] = useState<DeletedOrder | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);

  const orders = useMemo(
    () =>
      buildOrders(
        treeEntries,
        outputEntries,
        [],
        cutOrders,
        orderDetails
      ),
    [treeEntries, outputEntries, cutOrders, orderDetails]
  );

  const syncCutOrders = useCallback(
    () => loadInto(listCutOrders(), setCutOrders),
    []
  );

  const syncOrders = useCallback(async () => {
    const [tree, outputs, details, cutting] = await Promise.allSettled([
      loadDbItems<DbTreeEntry>("list_db_tree", "/api/db-tree"),
      loadOutputs(),
      loadOrderDetails(),
      listCutOrders(),
    ]);
    setLoading(false);
    setSyncFailed([tree, outputs, details, cutting].some(item => item.status === "rejected"));
    if (tree.status === "fulfilled") setTreeEntries(tree.value);
    if (outputs.status === "fulfilled") setOutputEntries(outputs.value);
    if (details.status === "fulfilled") setOrderDetails(details.value);
    if (cutting.status === "fulfilled") setCutOrders(cutting.value);
  }, []);

  useEffect(() => {
    if (activeWorkspace === "orders" || activeWorkspace === "dashboard") {
      void syncOrders();
    } else if (activeWorkspace === "cutting") {
      void syncCutOrders();
    }
  }, [activeWorkspace, syncCutOrders, syncOrders]);

  useEffect(() => {
    if (!deletedOrder) return;
    const timer = setTimeout(() => setDeletedOrder(null), UNDO_VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [deletedOrder]);

  const handleOpenOrder = (orderId: string, runId: string | null = null) => {
    if (cutOrders.some((order) => order.id === orderId)) {
      setActiveCutOrderId(orderId);
      setActiveCutRunId(runId);
      setActiveWorkspace("cutting");
      return;
    }
    setSelectedOrderId(orderId);
    setSelectedFileName(null);
    setActiveWorkspace("orders");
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
            resultHistory: [],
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
    setSelectedOrderId((id) => (id === order.id ? null : id));
    setActiveCutOrderId((id) => (id === order.id ? null : id));
    setRestoreError(null);
    setDeletedOrder({ title: order.title, restoreToken });
    await syncOrders();
    setDeleting(null);
  };

  const confirmDeleteBatch = async (ids: string[], label: string) => {
    const restoreToken = await deleteCutOrders(ids);
    setActiveCutOrderId((id) => (id && ids.includes(id) ? null : id));
    setActiveCutRunId(null);
    setRestoreError(null);
    setDeletedOrder({ title: label, restoreToken });
    await syncOrders();
    setDeletingBatch(null);
  };

  const confirmDeleteRun = async (
    targetOrder: OrderItem,
    run: CutOrderRunSummary
  ) => {
    const loaded = await loadCutOrder(targetOrder.id);
    const history =
      Array.isArray(loaded.resultHistory) && loaded.resultHistory.length > 0
        ? loaded.resultHistory
        : loaded.result?.summary
          ? [{ ...loaded.result, runId: loaded.result.runId ?? "latest" }]
          : [];
    const remaining = history.filter((item) => item.runId !== run.runId);
    const newest =
      remaining.length > 0
        ? [...remaining].sort(
            (a, b) => (b.completedAtMs ?? 0) - (a.completedAtMs ?? 0)
          )[0]
        : null;
    await saveCutOrder({
      id: targetOrder.id,
      result: newest,
      resultHistory: remaining,
    });
    if (activeCutRunId === run.runId) setActiveCutRunId(null);
    await syncOrders();
    setDeletingRun(null);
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
              loading={loading}
              onNavigate={setActiveWorkspace}
              onOpenOrder={handleOpenOrder}
            />
          ),
          cutting: (
            <CutPlanView
              orders={cutOrders}
              activeOrderId={activeCutOrderId}
              activeRunId={activeCutRunId}
              onSelectOrder={(orderId) => {
                setActiveCutOrderId(orderId);
                setActiveCutRunId(null);
              }}
              onSelectRun={setActiveCutRunId}
              onOrdersChanged={syncCutOrders}
              onDeleteOrder={withOrder(setDeleting)}
              onDeleteOrders={(ids, label) => setDeletingBatch({ ids, label })}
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
              onOpenRun={(orderId, runId) => handleOpenOrder(orderId, runId)}
              onSelectFile={setSelectedFileName}
              onEditOrder={(order) => setEditing(toEditable(order))}
              onDeleteOrder={setDeleting}
              onDeleteRun={(order, run) =>
                setDeletingRun({
                  order,
                  run,
                  label: `kết quả ${order.title} (${describeRunSettings(run.settings).join(", ")})`,
                })
              }
            />
          ),
          digitizer: <DigitizerView />,
        }}
      />
      {syncFailed && activeWorkspace === "dashboard" && (
        <div role="alert" className="fixed bottom-20 md:bottom-5 left-1/2 -translate-x-1/2 flex items-center gap-3 panel p-3">
          Một phần dữ liệu chưa tải được.
          <button type="button" className="pill pill-ghost" onClick={() => void syncOrders()}>Thử lại</button>
        </div>
      )}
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
      {deletingBatch && (
        <DeleteOrdersDialog
          label={deletingBatch.label}
          count={deletingBatch.ids.length}
          onConfirm={() =>
            confirmDeleteBatch(deletingBatch.ids, deletingBatch.label)
          }
          onClose={() => setDeletingBatch(null)}
        />
      )}
      {deletingRun && (
        <DeleteOrdersDialog
          label={deletingRun.label}
          count={1}
          onConfirm={() =>
            confirmDeleteRun(deletingRun.order, deletingRun.run)
          }
          onClose={() => setDeletingRun(null)}
        />
      )}
      {deletedOrder && (
        <div
          role="status"
          className="relative overflow-hidden fixed inset-x-4 bottom-20 z-40 mx-auto flex w-fit max-w-full items-center gap-4 rounded-full bg-[var(--bg-dark-card)] py-1.5 pl-5 pr-2 text-white md:bottom-6"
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
          <span
            key={deletedOrder.restoreToken}
            aria-hidden="true"
            style={{ animation: `toast-drain ${UNDO_VISIBLE_MS}ms linear forwards` }}
            className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 origin-left bg-white/75"
          />
        </div>
      )}
    </>
  );
}

export default App;
