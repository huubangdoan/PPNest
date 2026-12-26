import { execFile } from "node:child_process";
import fs from "node:fs";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { ApiRoute, readJsonBody, readQuery, RequestError, resolveInside, sendJson } from "./http";
import { createOrderRoutes } from "./orderStore";
import { createPlanRoutes } from "./planJobs";

const PROJECT_ROOT = path.resolve(process.cwd(), "..");
const DB_ROOT = path.join(PROJECT_ROOT, "db");
const DB_OUTPUT = path.join(DB_ROOT, "output");
const RELEASE_DIR = path.join(PROJECT_ROOT, "backend/rust/target/release");
const CLI_NAME = process.platform === "win32" ? "nesting-cli.exe" : "nesting-cli";
const INTERNAL_FOLDERS = ["output", "cutting", "trash"];
const CLI_PATH = process.env.NESTING_CLI_BIN || path.join(RELEASE_DIR, CLI_NAME);
const GIAC90_DIR = path.join(PROJECT_ROOT, "backend/giac90/cc90");
const GIAC90_VENV_PYTHON = path.join(
  PROJECT_ROOT,
  "backend/giac90/.venv",
  process.platform === "win32" ? "Scripts/python.exe" : "bin/python"
);
function resolveGiac90Python(): string {
  const configured = process.env.GIAC90_PYTHON?.trim();
  if (configured) return configured;
  if (fs.existsSync(GIAC90_VENV_PYTHON)) return GIAC90_VENV_PYTHON;
  return process.platform === "win32" ? "python" : "python3";
}
const DEFAULT_TIME_LIMIT_SEC = 15;
const DEFAULT_THREADS = 16;
const DEFAULT_SOLVER_JOBS = 2;
const MAX_SOLVER_JOBS = Math.max(
  1,
  Math.floor(Number(process.env.SOLVER_JOBS)) || DEFAULT_SOLVER_JOBS
);
const SOLVER_GRACE_SEC = 15;

interface DbTreeItem {
  name: string;
  relativePath: string;
  isJson: boolean;
  valid: boolean;
  pieceCount: number;
  mtimeMs: number;
}

const dbItemCache = new Map<string, DbTreeItem>();
let activeSolverJobs = 0;
const waitingSolvers: (() => void)[] = [];

function countPieces(filePath: string): number {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8")) as {
      pieces?: unknown[];
    } | null;
    return Array.isArray(parsed?.pieces) ? parsed.pieces.length : 0;
  } catch {
    return 0;
  }
}

function describeDbFile(filePath: string): DbTreeItem {
  const mtimeMs = Math.round(fs.statSync(filePath).mtimeMs);
  const cached = dbItemCache.get(filePath);
  if (cached?.mtimeMs === mtimeMs) return cached;

  const name = path.basename(filePath);
  const isJson = name.toLowerCase().endsWith(".json");
  const pieceCount = isJson ? countPieces(filePath) : 0;
  const relative = path.relative(DB_ROOT, filePath).split(path.sep).join("/");
  const item: DbTreeItem = {
    name,
    relativePath: `db/${relative}`,
    isJson,
    valid: pieceCount > 0,
    pieceCount,
    mtimeMs,
  };
  dbItemCache.set(filePath, item);
  return item;
}

function listDbFiles(directory: string): DbTreeItem[] {
  if (!fs.existsSync(directory)) return [];
  return fs
    .readdirSync(directory, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((entry) => {
      const fullPath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        const isInternal =
          directory === DB_ROOT &&
          INTERNAL_FOLDERS.includes(entry.name.toLowerCase());
        return isInternal ? [] : listDbFiles(fullPath);
      }
      return entry.isFile() ? [describeDbFile(fullPath)] : [];
    });
}

function sendDbFile(request: http.IncomingMessage, response: http.ServerResponse) {
  const relativePath = readQuery(request, "path").replace(/^db[\\/]/, "");
  const filePath = resolveInside(DB_ROOT, relativePath);
  if (!filePath || !fs.existsSync(filePath)) {
    throw new RequestError(404, "File not found");
  }
  response.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  response.end(fs.readFileSync(filePath, "utf8"));
}

async function saveDbFolder(
  request: http.IncomingMessage,
  response: http.ServerResponse
) {
  const { files = [] } = await readJsonBody<{
    files?: { relativePath: string; content: string }[];
  }>(request);
  let savedCount = 0;
  for (const file of files) {
    const filePath = resolveInside(
      DB_ROOT,
      file.relativePath.replace(/^[\\/]+/, "")
    );
    if (!filePath) continue;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, file.content ?? "", "utf8");
    savedCount += 1;
  }
  sendJson(response, 200, { savedCount });
}

function readOutput(fileName: string) {
  const filePath = path.join(DB_OUTPUT, fileName);
  try {
    return [
      {
        fileName,
        mtimeMs: Math.round(fs.statSync(filePath).mtimeMs),
        data: JSON.parse(fs.readFileSync(filePath, "utf8")) as unknown,
      },
    ];
  } catch {
    return [];
  }
}

function listOutputs(_request: http.IncomingMessage, response: http.ServerResponse) {
  const fileNames = fs.existsSync(DB_OUTPUT) ? fs.readdirSync(DB_OUTPUT) : [];
  const items = fileNames
    .filter((fileName) => fileName.toLowerCase().endsWith(".json"))
    .flatMap(readOutput)
    .sort((a, b) => b.mtimeMs - a.mtimeMs);
  sendJson(response, 200, { items });
}

async function saveOutput(
  request: http.IncomingMessage,
  response: http.ServerResponse
) {
  const body = await readJsonBody<{ fileName?: string; content?: string }>(request);
  const fileName = path.basename(body.fileName || `output_${Date.now()}.json`);
  const filePath = resolveInside(DB_OUTPUT, fileName);
  if (!filePath) throw new RequestError(400, "Invalid output filename");
  fs.mkdirSync(DB_OUTPUT, { recursive: true });
  fs.writeFileSync(filePath, body.content ?? "{}", "utf8");
  sendJson(response, 200, { path: filePath });
}

function runSolver(
  cliPath: string,
  inputJson: string,
  timeLimitSec: number,
  threads: number
): Promise<string> {
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "ppnest-"));
  const inputPath = path.join(workDir, "input.json");
  const outputPath = path.join(workDir, "output.json");
  fs.writeFileSync(inputPath, inputJson, "utf8");
  const solverArguments = [
    inputPath,
    outputPath,
    "--time-limit",
    String(timeLimitSec),
    "--threads",
    String(threads),
    "--default-sheet",
    "6000",
    "1500",
  ];
  return new Promise<string>((resolve, reject) => {
    execFile(
      cliPath,
      solverArguments,
      { timeout: (timeLimitSec + SOLVER_GRACE_SEC) * 1000 },
      (error, _stdout, stderr) => {
        if (error) {
          reject(new Error(stderr || error.message));
          return;
        }
        try {
          resolve(fs.readFileSync(outputPath, "utf8"));
        } catch (readError) {
          reject(readError);
        }
      }
    );
  }).finally(() => fs.rmSync(workDir, { recursive: true, force: true }));
}

function enqueueSolver<T>(run: () => Promise<T>): Promise<T> {
  const execute = (): Promise<T> => {
    activeSolverJobs += 1;
    return Promise.resolve()
      .then(run)
      .finally(() => {
        activeSolverJobs -= 1;
        waitingSolvers.shift()?.();
      });
  };
  if (activeSolverJobs < MAX_SOLVER_JOBS) {
    return execute();
  }
  return new Promise<T>((resolve, reject) => {
    waitingSolvers.push(() => {
      execute().then(resolve, reject);
    });
  });
}

function clamp(value: unknown, fallback: number, maximum: number): number {
  return Math.min(maximum, Math.max(1, Number(value) || fallback));
}

function createNestRoute(maxTimeLimitSec: number): ApiRoute {
  return {
    method: "POST",
    handle: async (request, response) => {
      const body = await readJsonBody<{
        inputJson?: string;
        timeLimitSec?: number;
        threads?: number;
      }>(request);
      if (!fs.existsSync(CLI_PATH)) {
        throw new RequestError(500, "nesting-cli binary not found");
      }
      const result = await enqueueSolver(() =>
        runSolver(
          CLI_PATH,
          body.inputJson ?? "{}",
          clamp(body.timeLimitSec, DEFAULT_TIME_LIMIT_SEC, maxTimeLimitSec),
          clamp(body.threads, DEFAULT_THREADS, Math.max(DEFAULT_THREADS, os.availableParallelism()))
        )
      );
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(result);
    },
  };
}

export function createNestingApi({ maxTimeLimitSec }: { maxTimeLimitSec: number }) {
  const routes: Record<string, ApiRoute> = {
    "/api/db-tree": {
      method: "GET",
      handle: (_request, response) =>
        sendJson(response, 200, { items: listDbFiles(DB_ROOT) }),
    },
    "/api/db-file": { method: "GET", handle: sendDbFile },
    "/api/db-save-folder": { method: "POST", handle: saveDbFolder },
    "/api/db-outputs": { method: "GET", handle: listOutputs },
    "/api/db-save-output": { method: "POST", handle: saveOutput },
    "/api/nest": createNestRoute(maxTimeLimitSec),
    ...createOrderRoutes(DB_ROOT),
    ...createPlanRoutes({
      cliPath: CLI_PATH,
      giac90Dir: GIAC90_DIR,
      resolveGiac90Python,
      enqueue: enqueueSolver,
    }),
  };

  return (request: http.IncomingMessage, response: http.ServerResponse) => {
    const pathname = (request.url ?? "/").split("?")[0];
    if (!Object.hasOwn(routes, pathname)) return false;
    const route = routes[pathname];
    if (request.method !== route.method) {
      sendJson(response, 405, { error: "Method Not Allowed" });
      return true;
    }
    Promise.resolve()
      .then(() => route.handle(request, response))
      .catch((error: unknown) => {
        const status = error instanceof RequestError ? error.status : 500;
        const message = error instanceof Error ? error.message : String(error);
        sendJson(response, status, { error: message });
      });
    return true;
  };
}
