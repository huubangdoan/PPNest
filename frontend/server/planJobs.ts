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
const SOLVER_GRACE_SEC = 30;
const KEPT_JOB_COUNT = 20;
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
  enqueue: <T>(run: () => Promise<T>) => Promise<T>;
}

function solverThreads(): number {
  const maxThreads = Math.max(1, os.availableParallelism());
  const configured = Number(process.env.SOLVER_THREADS);
  return configured >= 1
    ? Math.min(Math.floor(configured), maxThreads)
    : maxThreads;
}

function runPlan(
  job: PlanJob,
  cliPath: string,
  requestJson: string,
  timeLimitSec: number
) {
  if (job.state === "cancelled") return Promise.resolve();
  const workDir = fs.mkdtempSync(path.join(os.tmpdir(), "ppnest-plan-"));
  const inputPath = path.join(workDir, "request.json");
  const outputPath = path.join(workDir, "result.json");
  fs.writeFileSync(inputPath, requestJson, "utf8");
  job.state = "running";
  return new Promise<void>((resolve) => {
    const child = spawn(cliPath, ["plan", inputPath, outputPath], {
      timeout: (timeLimitSec + SOLVER_GRACE_SEC) * 1000,
    });
    job.child = child;
    let pending = "";
    let errorText = "";
    child.stdout.on("data", (chunk: Buffer) => {
      const lines = (pending + chunk.toString("utf8")).split("\n");
      pending = lines.pop() ?? "";
      const latest = lines.filter(Boolean).pop();
      if (latest) job.progress = JSON.parse(latest) as PlanJob["progress"];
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
        void enqueue(() => runPlan(job, cliPath, requestJson, timeLimitSec));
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
          job.child?.kill();
        }
        sendJson(response, 200, { state: job.state });
      },
    },
  };
}
