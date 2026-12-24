import { ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { Plugin } from "vite";

const BACKEND_DIR = path.resolve(__dirname, "../backend");
const START_TIMEOUT_MS = 90_000;
const SETUP_HINT =
  "Chưa khởi động được bộ tạo rập. Cài môi trường Python trong backend/.venv theo README rồi thử lại.";

let service: ChildProcess | null = null;
let startingPort: Promise<number> | null = null;

function findPython(): string {
  const candidates = [
    process.env.FORMCUT_PYTHON,
    path.join(BACKEND_DIR, ".venv/bin/python"),
    path.join(BACKEND_DIR, ".venv/Scripts/python.exe"),
  ];
  const found = candidates.find((item) => item && fs.existsSync(item));
  if (!found) throw new Error(SETUP_HINT);
  return found;
}

function launchService(): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(
      findPython(),
      ["-B", "-m", "formcut.service", "0", "--follow-parent"],
      {
        cwd: BACKEND_DIR,
        env: { ...process.env, OPENBLAS_NUM_THREADS: "1", OMP_NUM_THREADS: "2" },
        stdio: ["pipe", "pipe", "inherit"],
      }
    );
    service = child;
    let printed = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(SETUP_HINT));
    }, START_TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      printed = (printed + chunk.toString()).slice(-4000);
      const match = printed.match(/FORMCUT_PORT=(\d+)/);
      if (!match) return;
      clearTimeout(timer);
      resolve(Number(match[1]));
    });
    child.on("error", () => {
      clearTimeout(timer);
      startingPort = null;
      reject(new Error(SETUP_HINT));
    });
    child.on("exit", () => {
      clearTimeout(timer);
      startingPort = null;
      reject(new Error(SETUP_HINT));
    });
  });
}

function ensureService(): Promise<number> {
  if (!startingPort) {
    startingPort = Promise.resolve()
      .then(launchService)
      .catch((error: Error) => {
        startingPort = null;
        throw error;
      });
  }
  return startingPort;
}

function replyError(res: http.ServerResponse, message: string) {
  if (res.headersSent) {
    res.end();
    return;
  }
  res.statusCode = 503;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ error: message }));
}

export function formcutPlugin(): Plugin {
  return {
    name: "formcut-service",
    configureServer(server) {
      server.middlewares.use("/api/formcut", async (req, res) => {
        try {
          const port = await ensureService();
          const upstream = http.request(
            {
              host: "127.0.0.1",
              port,
              path: req.url,
              method: req.method,
              headers: {
                "content-type": "application/json",
                "content-length": req.headers["content-length"] ?? "0",
              },
            },
            (answer) => {
              res.writeHead(answer.statusCode ?? 502, answer.headers);
              answer.pipe(res);
            }
          );
          upstream.on("error", () => replyError(res, SETUP_HINT));
          req.pipe(upstream);
        } catch (error) {
          replyError(res, error instanceof Error ? error.message : SETUP_HINT);
        }
      });
      server.httpServer?.on("close", () => service?.kill());
    },
  };
}
