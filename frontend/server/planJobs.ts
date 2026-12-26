import { ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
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
const MAX_TABLE_LENGTH_MM = 8000;
const MAX_LAYERS_PER_SPREAD = 80;
const MAX_PLAN_SECONDS = Math.max(600, Number(process.env.MAX_PLAN_SECONDS) || 86400);

interface PlanJob {
  state: "queued" | "running" | "done" | "error" | "cancelled";
  progress: { stage: string; done: number; total: number } | null;
  result: unknown;
  error: string | null;
  child: ChildProcess | null;
}

interface PlanJobOptions {
  cliPath: string;
  giac90Dir: string;
  resolveGiac90Python: () => string;
  enqueue: <T>(run: () => Promise<T>) => Promise<T>;
}

function shouldUseGiac90(options: Record<string, unknown> | undefined): boolean {
  const mode = options?.mode ?? "plan";
  const direction = options?.direction;
  const rotations = options?.rotations;
  const setDirections = options?.setDirections;
  const hasPinned = (obj: unknown) =>
    obj != null &&
    typeof obj === "object" &&
    Object.keys(obj as Record<string, unknown>).length > 0;
  const supportedDirection =
    direction === "free" || direction === "per-set" || direction === "one-way";
  return (
    mode === "plan" &&
    supportedDirection &&
    !hasPinned(rotations) &&
    !hasPinned(setDirections)
  );
}

function killProcessTree(child: ChildProcess | null) {
  if (!child) return;
  if (process.platform === "win32" && child.pid) {
    spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], {
      stdio: "ignore",
    });
  }
  try {
    child.kill("SIGTERM");
  } catch {
    // Process may already have exited.
  }
}

function solverThreads(): number {
  const configured = Number(process.env.SOLVER_THREADS);
  return Number.isFinite(configured) && configured >= 1
    ? Math.floor(configured)
    : DEFAULT_SOLVER_THREADS;
}

function runPlan(
  job: PlanJob,
  command: string,
  args: string[],
  cwd: string | undefined,
  inputPath: string,
  outputPath: string,
  workDir: string,
  requestJson: string,
  timeLimitSec: number
) {
  if (job.state === "cancelled") {
    fs.rmSync(workDir, { recursive: true, force: true });
    return Promise.resolve();
  }
  fs.writeFileSync(inputPath, requestJson, "utf8");
  job.state = "running";
  return new Promise<void>((resolve) => {
    const child = spawn(command, args, {
      cwd,
      timeout: (timeLimitSec + SOLVER_GRACE_SEC) * 1000,
    });
    job.child = child;
    let pending = "";
    let errorText = "";
    child.stdout.on("data", (chunk: Buffer) => {
      const lines = (pending + chunk.toString("utf8")).split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const parsed = JSON.parse(trimmed) as { stage?: unknown } | null;
          if (parsed && typeof parsed.stage === "string") {
            job.progress = parsed as PlanJob["progress"];
          }
        } catch {
          // Ignore non-progress output lines.
        }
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
  giac90Dir,
  resolveGiac90Python,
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
        const useGiac90 = shouldUseGiac90(options);
        const bridgePath = path.join(giac90Dir, "web_bridge.py");
        if (useGiac90) {
          if (
            !fs.existsSync(bridgePath) ||
            !fs.existsSync(path.join(giac90Dir, "bin1")) ||
            !fs.existsSync(path.join(giac90Dir, "bin6"))
          ) {
            throw new RequestError(
              500,
              "Chưa build xong bộ giải giac90 (cần web_bridge.py, bin1, bin6)"
            );
          }
        } else if (!fs.existsSync(cliPath)) {
          throw new RequestError(
            500,
            "Chưa có bộ giải nesting-cli trên máy chủ"
          );
        }
        if (options?.maxLayers != null) {
          const maxLayers = Number(options.maxLayers);
          if (
            !Number.isFinite(maxLayers) ||
            !Number.isInteger(maxLayers) ||
            maxLayers < 1 ||
            maxLayers > MAX_LAYERS_PER_SPREAD
          ) {
            throw new RequestError(
              400,
              `Số lớp tối đa mỗi bàn chỉ được nhập tối đa ${MAX_LAYERS_PER_SPREAD} lớp`
            );
          }
        }
        if (options?.maxLength != null) {
          const maxLength = Number(options.maxLength);
          if (
            !Number.isFinite(maxLength) ||
            maxLength <= 0 ||
            maxLength > MAX_TABLE_LENGTH_MM
          ) {
            throw new RequestError(
              400,
              "Chiều dài bàn cắt chỉ được nhập tối đa 8,000 mm"
            );
          }
        }
        const requested = Number(options?.timeLimitSec) || DEFAULT_PLAN_SECONDS;
        const timeLimitSec = Math.min(MAX_PLAN_SECONDS, Math.max(1, requested));
        const requestJson = JSON.stringify({
          data,
          options: { ...options, timeLimitSec, threads: solverThreads() },
        });
        forgetOldJobs();
        const jobId = randomUUID();
        const job: PlanJob = {
          state: "queued",
          progress: null,
          result: null,
          error: null,
          child: null,
        };
        jobs.set(jobId, job);
        const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "ppnest-plan-"));
        const inputPath = path.join(workDir, "request.json");
        const outputPath = path.join(workDir, "result.json");
        const command = useGiac90 ? resolveGiac90Python() : cliPath;
        const args = useGiac90
          ? [bridgePath, inputPath, outputPath]
          : ["plan", inputPath, outputPath];
        const cwd = useGiac90 ? giac90Dir : undefined;
        void enqueue(() =>
          runPlan(
            job,
            command,
            args,
            cwd,
            inputPath,
            outputPath,
            workDir,
            requestJson,
            timeLimitSec
          )
        );
        sendJson(response, 200, { jobId, timeLimitSec });
      },
    },
    "/api/plan-status": {
      method: "GET",
      handle: (request, response) => {
        const { child: _child, ...visible } = findJob(readQuery(request, "id"));
        sendJson(response, 200, visible);
      },
    },
    "/api/plan-cancel": {
      method: "POST",
      handle: async (request, response) => {
        const { jobId } = await readJsonBody<{ jobId: string }>(request);
        const job = findJob(jobId);
        if (job.state === "queued" || job.state === "running") {
          job.state = "cancelled";
          killProcessTree(job.child);
        }
        sendJson(response, 200, { state: job.state });
      },
    },
  };
}
