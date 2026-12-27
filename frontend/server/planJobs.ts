import { ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { resolvePythonCommand } from "./formcut";
import {
  ApiRoute,
  readJsonBody,
  readQuery,
  RequestError,
  sendJson,
} from "./http";

const DEFAULT_PLAN_SECONDS = 60;
const DEFAULT_SOLVER_THREADS = 16;
const SOLVER_GRACE_SEC = 30;
const KEPT_JOB_COUNT = 20;
const MAX_LAYERS_LIMIT = 80;
const MAX_TABLE_LENGTH_MM = 8000;
const MAX_PLAN_SECONDS = Math.max(600, Number(process.env.MAX_PLAN_SECONDS) || 86400);

const SHORTEST_CLUSTER_RUN_SEC = 20;
const PROJECT_ROOT = path.resolve(process.cwd(), "..");
const PLAN_SCRIPT = path.join(PROJECT_ROOT, "backend/nesting/plan_order.py");
const CLUSTER_DIR = path.join(
  PROJECT_ROOT,
  "backend/rust/vendor/giac90/cc90"
);
const CLUSTER_PROGRAMS = ["bin1", "bin6"].map((name) =>
  path.join(CLUSTER_DIR, name)
);

type Solver = "cluster" | "rounds" | "direct";

interface PlanJob {
  state: "queued" | "running" | "done" | "error" | "cancelled";
  progress: {
    stage: string;
    done: number;
    total: number;
    fabricMeters?: number | null;
    version?: number;
  } | null;
  partial: unknown;
  partialVersion: number;
  result: unknown;
  error: string | null;
  child: ChildProcess | null;
}

interface PlanJobOptions {
  cliPath: string;
  enqueue: <T>(run: () => Promise<T>) => Promise<T>;
}

function resolveSolverPython(): string {
  const configured = process.env.SOLVER_PYTHON?.trim();
  if (configured) return configured;
  const venvPython = path.join(
    PROJECT_ROOT,
    "backend/.venv",
    process.platform === "win32" ? "Scripts/python.exe" : "bin/python"
  );
  return fs.existsSync(venvPython) ? venvPython : resolvePythonCommand();
}

function solverThreads(): number {
  const configured = Number(process.env.SOLVER_THREADS);
  return Number.isFinite(configured) && configured >= 1
    ? Math.floor(configured)
    : DEFAULT_SOLVER_THREADS;
}

function usesClusterSolver(
  options: Record<string, unknown>,
  timeLimitSec: number
): boolean {
  const hasFixedAngles = [options.rotations, options.setDirections].some(
    (angles) => Object.keys(angles ?? {}).length > 0
  );
  return (
    options.mode === "plan" &&
    !hasFixedAngles &&
    timeLimitSec >= SHORTEST_CLUSTER_RUN_SEC &&
    CLUSTER_PROGRAMS.every((program) => fs.existsSync(program))
  );
}

function enforcePlanLimits(
  options: Record<string, unknown>
): Record<string, unknown> {
  let maxLayers: number | null = null;
  if (options.maxLayers !== undefined && options.maxLayers !== null) {
    const parsed = Number(options.maxLayers);
    if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_LAYERS_LIMIT) {
      throw new RequestError(
        400,
        "Số lớp tối đa mỗi bàn phải là số nguyên từ 1 đến 80"
      );
    }
    maxLayers = parsed;
  }
  let maxLength: number | null = null;
  if (options.maxLength !== undefined && options.maxLength !== null) {
    const parsed = Number(options.maxLength);
    if (!Number.isFinite(parsed) || parsed <= 0 || parsed > MAX_TABLE_LENGTH_MM) {
      throw new RequestError(
        400,
        "Chiều dài bàn cắt phải lớn hơn 0 và không vượt quá 8000 mm (8 m)"
      );
    }
    maxLength = parsed;
  }
  return {
    ...options,
    maxLayers: maxLayers ?? (options.mode === "plan" ? MAX_LAYERS_LIMIT : null),
    maxLength: maxLength ?? MAX_TABLE_LENGTH_MM,
  };
}

function chooseSolver(
  options: Record<string, unknown>,
  timeLimitSec: number
): Solver {
  if (usesClusterSolver(options, timeLimitSec)) return "cluster";
  return options.mode === "plan" && timeLimitSec >= SHORTEST_CLUSTER_RUN_SEC
    ? "rounds"
    : "direct";
}

function runPlan(
  job: PlanJob,
  cliPath: string,
  requestJson: string,
  timeLimitSec: number,
  solver: Solver
) {
  if (job.state === "cancelled") return Promise.resolve();
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "ppnest-plan-"));
  const inputPath = path.join(workDir, "request.json");
  const outputPath = path.join(workDir, "result.json");
  fs.writeFileSync(inputPath, requestJson, "utf8");
  job.state = "running";
  return new Promise<void>((resolve) => {
    const [command, args] =
      solver === "direct"
        ? [cliPath, ["plan", inputPath, outputPath]]
        : [
            resolveSolverPython(),
            ["-B", PLAN_SCRIPT, cliPath, inputPath, outputPath, solver],
          ];
    const child = spawn(command, args, {
      timeout: (timeLimitSec + SOLVER_GRACE_SEC) * 1000,
    });
    job.child = child;
    let pending = "";
    let errorText = "";
    child.stdout.on("data", (chunk: Buffer) => {
      const lines = (pending + chunk.toString("utf8")).split("\n");
      pending = lines.pop() ?? "";
      const latest = lines.filter(Boolean).pop();
      if (!latest) return;
      job.progress = JSON.parse(latest) as PlanJob["progress"];
      const version = job.progress?.version ?? 0;
      if (version > job.partialVersion) {
        job.partial = JSON.parse(fs.readFileSync(outputPath, "utf8"));
        job.partialVersion = version;
      }
    });
    child.stderr.on("data", (chunk: Buffer) => {
      errorText += chunk.toString("utf8");
    });
    const finish = (error: string | null) => {
      job.child = null;
      if (job.state !== "cancelled") {
        job.state = error ? "error" : "done";
        job.error = error;
      }
      resolve();
    };
    child.on("error", (error) => finish(error.message));
    child.on("close", (code) => {
      if (job.state === "cancelled" || code !== 0) {
        finish(errorText.trim() || "Bộ giải dừng trước khi có kết quả");
        return;
      }
      try {
        job.result = JSON.parse(fs.readFileSync(outputPath, "utf8"));
        finish(null);
      } catch {
        finish("Không đọc được kết quả của bộ giải");
      }
    });
  }).finally(() => fs.rmSync(workDir, { recursive: true, force: true }));
}

export function createPlanRoutes({
  cliPath,
  enqueue,
}: PlanJobOptions): Record<string, ApiRoute> {
  const jobs = new Map<string, PlanJob>();

  const findJob = (id: string) => {
    const job = jobs.get(id);
    if (!job) throw new RequestError(404, "Không tìm thấy lượt tính");
    return job;
  };

  const forgetOldJobs = () => {
    const finished = [...jobs].filter(
      ([, job]) => job.state !== "queued" && job.state !== "running"
    );
    for (const [id] of finished.slice(
      0,
      Math.max(0, finished.length - KEPT_JOB_COUNT)
    )) {
      jobs.delete(id);
    }
  };

  return {
    "/api/plan": {
      method: "POST",
      handle: async (request, response) => {
        const { data, options } = await readJsonBody<{
          data: unknown;
          options: Record<string, unknown>;
        }>(request);
        if (!fs.existsSync(cliPath)) {
          throw new RequestError(
            500,
            "Chưa có bộ giải nesting-cli trên máy chủ"
          );
        }
        const normalizedOptions = enforcePlanLimits(options ?? {});
        const requested = Number(normalizedOptions.timeLimitSec) || DEFAULT_PLAN_SECONDS;
        const timeLimitSec = Math.min(MAX_PLAN_SECONDS, Math.max(1, requested));
        const requestJson = JSON.stringify({
          data,
          options: { ...normalizedOptions, timeLimitSec, threads: solverThreads() },
        });
        forgetOldJobs();
        const jobId = randomUUID();
        const job: PlanJob = {
          state: "queued",
          progress: null,
          partial: null,
          partialVersion: 0,
          result: null,
          error: null,
          child: null,
        };
        jobs.set(jobId, job);
        const solver = chooseSolver(normalizedOptions, timeLimitSec);
        void enqueue(() =>
          runPlan(job, cliPath, requestJson, timeLimitSec, solver)
        );
        sendJson(response, 200, { jobId, timeLimitSec });
      },
    },
    "/api/plan-status": {
      method: "GET",
      handle: (request, response) => {
        const { child: _child, partial, ...visible } = findJob(
          readQuery(request, "id")
        );
        const seen = Number(readQuery(request, "seen")) || 0;
        sendJson(response, 200, {
          ...visible,
          partial: visible.partialVersion > seen ? partial : null,
        });
      },
    },
    "/api/plan-cancel": {
      method: "POST",
      handle: async (request, response) => {
        const { jobId } = await readJsonBody<{ jobId: string }>(request);
        const job = findJob(jobId);
        if (job.state === "queued" || job.state === "running") {
          job.state = "cancelled";
          job.child?.kill();
        }
        sendJson(response, 200, { state: job.state });
      },
    },
  };
}
