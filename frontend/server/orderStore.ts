import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  ApiRoute,
  readJsonBody,
  readQuery,
  RequestError,
  resolveInside,
  sendJson,
} from "./http";

const LOOSE_FILES_ORDER_ID = "Tệp lẻ";
const RESERVED_FOLDERS = ["output", "cutting", "trash"];

interface CutOrderRecord {
  id: string;
  title: string;
  customer: string;
  data: { W: number; order: Record<string, number>; pieces: unknown[] };
  settings?: unknown;
  result?: { summary?: unknown } | null;
  markerResult?: unknown;
  updatedAtMs: number;
}

interface OrderDetails {
  title: string;
  customer: string;
}

interface MovedPath {
  from: string;
  to: string;
}

function readJsonFile<T>(filePath: string): T | null {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) as T;
  } catch {
    return null;
  }
}

function writeJsonFile(filePath: string, content: unknown) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const draftPath = `${filePath}.${process.pid}.draft`;
  fs.writeFileSync(draftPath, JSON.stringify(content), "utf8");
  fs.renameSync(draftPath, filePath);
}

function listNames(directory: string): string[] {
  return fs.existsSync(directory) ? fs.readdirSync(directory).sort() : [];
}

export function createOrderRoutes(dbRoot: string): Record<string, ApiRoute> {
  const cuttingDir = path.join(dbRoot, "cutting");
  const outputDir = path.join(dbRoot, "output");
  const trashDir = path.join(dbRoot, "trash");
  const detailsPath = path.join(cuttingDir, "details", "orders.json");

  const cutOrderPath = (id: string) => {
    const filePath = /^[\w-]+$/.test(id)
      ? resolveInside(cuttingDir, `${id}.json`)
      : null;
    if (!filePath) throw new RequestError(400, "Mã đơn không hợp lệ");
    return filePath;
  };

  const readCutOrder = (id: string) => {
    const record = readJsonFile<CutOrderRecord>(cutOrderPath(id));
    if (!record) throw new RequestError(404, "Không tìm thấy đơn hàng");
    return record;
  };

  const readDetails = () =>
    readJsonFile<Record<string, OrderDetails>>(detailsPath) ?? {};

  const pathsOfFileOrder = (id: string): string[] => {
    const isLoose = id === LOOSE_FILES_ORDER_ID;
    if (
      !isLoose &&
      (RESERVED_FOLDERS.includes(id.toLowerCase()) || /[\\/]/.test(id))
    ) {
      throw new RequestError(400, "Mã đơn không hợp lệ");
    }
    const folder = isLoose ? null : resolveInside(dbRoot, id);
    const sources = isLoose
      ? listNames(dbRoot)
          .filter((name) => name.toLowerCase().endsWith(".json"))
          .map((name) => path.join(dbRoot, name))
      : folder && fs.existsSync(folder)
        ? [folder]
        : [];
    const outputs = listNames(outputDir)
      .filter((name) => name.toLowerCase().endsWith(".json"))
      .map((name) => path.join(outputDir, name))
      .filter((filePath) => {
        const output = readJsonFile<{ orderId?: string; orderCode?: string }>(
          filePath
        );
        return (output?.orderId ?? output?.orderCode) === id;
      });
    return [...sources, ...outputs];
  };

  const moveToTrash = (paths: string[]) => {
    const token = randomUUID();
    const moved: MovedPath[] = paths.map((from) => ({
      from: path.relative(dbRoot, from),
      to: path.join("trash", token, path.relative(dbRoot, from)),
    }));
    writeJsonFile(path.join(trashDir, token, "manifest.json"), moved);
    for (const { from, to } of moved) {
      const target = path.join(dbRoot, to);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.renameSync(path.join(dbRoot, from), target);
    }
    return token;
  };

  const restoreFromTrash = (token: string) => {
    if (!/^[\w-]+$/.test(token))
      throw new RequestError(400, "Mã khôi phục không hợp lệ");
    const moved = readJsonFile<MovedPath[]>(
      path.join(trashDir, token, "manifest.json")
    );
    if (!moved) throw new RequestError(404, "Không còn dữ liệu để khôi phục");
    if (moved.some(({ from }) => fs.existsSync(path.join(dbRoot, from)))) {
      throw new RequestError(409, "Đã có đơn mới trùng tên");
    }
    for (const { from, to } of moved) {
      const target = path.join(dbRoot, from);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.renameSync(path.join(dbRoot, to), target);
    }
    fs.rmSync(path.join(trashDir, token), { recursive: true, force: true });
  };

  return {
    "/api/cut-orders": {
      method: "GET",
      handle: (_request, response) => {
        const items = listNames(cuttingDir)
          .filter((name) => name.endsWith(".json"))
          .flatMap((name) => {
            const record = readJsonFile<CutOrderRecord>(
              path.join(cuttingDir, name)
            );
            if (!record) return [];
            const {
              data,
              result,
              markerResult: _markerResult,
              ...rest
            } = record;
            return [
              {
                ...rest,
                width: data.W,
                order: data.order,
                pieceCount: data.pieces.length,
                summary: result?.summary ?? null,
              },
            ];
          });
        sendJson(response, 200, { items });
      },
    },
    "/api/cut-order": {
      method: "GET",
      handle: (request, response) =>
        sendJson(response, 200, readCutOrder(readQuery(request, "id"))),
    },
    "/api/cut-order-save": {
      method: "POST",
      handle: async (request, response) => {
        const body = await readJsonBody<Partial<CutOrderRecord>>(request);
        const known = body.id ? readCutOrder(body.id) : null;
        const record = { ...known, ...body } as CutOrderRecord;
        const isComplete =
          record.data?.W > 0 &&
          typeof record.data.order === "object" &&
          Array.isArray(record.data.pieces);
        if (!isComplete)
          throw new RequestError(400, "Đơn hàng thiếu W, order hoặc pieces");
        record.id ??= randomUUID();
        record.title = String(record.title ?? "").trim() || "Đơn chưa đặt tên";
        record.customer = String(record.customer ?? "").trim();
        record.updatedAtMs = Date.now();
        writeJsonFile(cutOrderPath(record.id), record);
        sendJson(response, 200, record);
      },
    },
    "/api/order-details": {
      method: "GET",
      handle: (_request, response) => sendJson(response, 200, readDetails()),
    },
    "/api/order-details-save": {
      method: "POST",
      handle: async (request, response) => {
        const { id, title, customer } = await readJsonBody<
          { id: string } & OrderDetails
        >(request);
        if (!id || !title?.trim())
          throw new RequestError(400, "Đơn hàng cần có tên");
        const details = {
          ...readDetails(),
          [id]: {
            title: title.trim(),
            customer: String(customer ?? "").trim(),
          },
        };
        writeJsonFile(detailsPath, details);
        sendJson(response, 200, details);
      },
    },
    "/api/order-delete": {
      method: "POST",
      handle: async (request, response) => {
        const { id, kind } = await readJsonBody<{
          id: string;
          kind: "cut" | "files";
        }>(request);
        const paths =
          kind === "cut" ? [cutOrderPath(id)] : pathsOfFileOrder(id);
        if (paths.length === 0 || !paths.every((item) => fs.existsSync(item))) {
          throw new RequestError(404, "Không tìm thấy đơn hàng");
        }
        sendJson(response, 200, { restoreToken: moveToTrash(paths) });
      },
    },
    "/api/order-restore": {
      method: "POST",
      handle: async (request, response) => {
        const { restoreToken } = await readJsonBody<{ restoreToken: string }>(
          request
        );
        restoreFromTrash(restoreToken);
        sendJson(response, 200, { restored: true });
      },
    },
  };
}
