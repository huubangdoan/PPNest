import { ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const FORMCUT_HOST = "127.0.0.1";
const FORMCUT_PORT = Number(process.env.FORMCUT_PORT ?? 8775);
const FORMCUT_PREFIX = "/formcut/";
const PROJECT_ROOT = path.resolve(process.cwd(), "..");
const FORMCUT_ROOT = path.join(PROJECT_ROOT, "backend", "formcut", "tee");
const FORMCUT_STUDIO = path.join(FORMCUT_ROOT, "studio");
const FORMCUT_SCRIPT = path.join(FORMCUT_STUDIO, "v11.py");
const STDERR_LIMIT = 400;
const PAGE_MARK = "href=work.css";

const EMBEDDED_STYLE = `
body { --line: transparent; --green: #000; --muted: #5c5c5c; background: #ebebeb; color: #000; font-family: Inter, system-ui, sans-serif; letter-spacing: -0.01em; }
button, input, select, .import { background: #ebebeb; border-radius: 9999px; }
button:hover, .import:hover, button.selected { background: #cecccc; color: #000; }
nav button, nav button:hover { background: none; }
nav button.on, #msg, .recognition strong, .recognition small, #caption { color: #000; }
nav i { background: #fff; }
nav button::after { background: #cecccc; }
.go, .go:hover { background: #000; color: #fff; }
.go:hover { opacity: 0.75; }
aside, .workspace > article, dialog { border-radius: 2px; background: #fff; }
#photos label { border-color: transparent; border-radius: 2px; background: #ebebeb; }
#photos label:hover { background: #cecccc; }
#badge, #badge.warn, .recognition, #problems:not(:empty), .warnbox, .gallery article, .matches > div, .tiles div { background: #f7f7f7; color: #000; border-radius: 2px; }
.recognition span { border-color: transparent; background: #ebebeb; }
#busy { background: #ffffffed; }
#camera { box-shadow: none; }
.brand, .crumb, .right { display: none !important; }
header { padding: 0; border: 0; background: none; }
@media (min-width: 861px) {
  header { position: absolute; top: 25px; right: 3.5%; z-index: 1; }
  #steps { padding-right: 200px; flex-wrap: nowrap; }
  #steps button { flex: auto; white-space: nowrap; }
}
@media (max-width: 860px) {
  body { display: flex; flex-direction: column; }
  header { order: 1; justify-content: center; padding: 16px 0; }
}`;

const DEMO_STYLE = `
#samples [data-id="photo"], #drawer details:not(#diag, #inspect) { display: none; }`;

const DEMO_PATHS: Record<string, RegExp> = {
  GET: /^(|work\.js|work\.css|room\.js|3d\/\w[\w.]*\.js|summary\.json|check-results|recognition-report|joined\.json|continuous\.json|case\/\w+\/(pattern\.json|(front|back|left|right)\.png))$/,
  POST: /^(recognize|predict|prepare|supplement|similar|fit11)$/,
};

export function resolvePythonCommand(): string {
  const configured = process.env.FORMCUT_PYTHON?.trim();
  if (configured) return configured;
  const venvPython =
    process.platform === "win32"
      ? path.join(FORMCUT_ROOT, ".venv", "Scripts", "python.exe")
      : path.join(FORMCUT_ROOT, ".venv", "bin", "python");
  if (fs.existsSync(venvPython)) return venvPython;
  return process.platform === "win32" ? "python" : "python3";
}

function sendUnavailable(
  response: http.ServerResponse,
  state: "starting" | "offline",
  detail: string | null
) {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  const message =
    detail ??
    (state === "starting" ? "Đang khởi động Formcut..." : "Formcut chưa chạy");
  response.writeHead(state === "starting" ? 503 : 502, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Formcut": state,
  });
  response.end(JSON.stringify({ state, error: message }));
}

function sendEmbeddedPage(
  reply: http.IncomingMessage,
  response: http.ServerResponse,
  style: string
) {
  const chunks: Buffer[] = [];
  reply.on("data", (chunk: Buffer) => chunks.push(chunk));
  reply.on("end", () => {
    const original = Buffer.concat(chunks).toString("utf8");
    if (!original.includes(PAGE_MARK)) {
      sendUnavailable(
        response,
        "offline",
        `Cổng ${FORMCUT_PORT} đang do một bản Formcut khác dùng. Hãy tắt bản đó, hoặc đặt FORMCUT_PORT sang cổng khác rồi chạy lại web.`
      );
      return;
    }
    const page = original.replace("<header>", `<style>${style}</style><header>`);
    response.writeHead(reply.statusCode ?? 502, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Length": Buffer.byteLength(page),
      "Cache-Control": "no-store",
      "X-Formcut": "ready",
    });
    response.end(page);
  });
}

export function createFormcutHandler({ demoOnly }: { demoOnly: boolean }) {
  const style = demoOnly ? EMBEDDED_STYLE + DEMO_STYLE : EMBEDDED_STYLE;
  const autoStart = !demoOnly && process.env.FORMCUT_AUTO_START !== "0";
  let child: ChildProcess | null = null;
  let lastError: string | null = null;
  let stderrTail = "";
  let cleanupRegistered = false;

  const ensureStarted = (allowRetry: boolean): "starting" | "offline" => {
    if (child !== null) return "starting";
    if (lastError !== null && !allowRetry) return "offline";
    if (!fs.existsSync(FORMCUT_SCRIPT)) {
      lastError = "Không tìm thấy backend/formcut/tee/studio/v11.py";
      return "offline";
    }
    lastError = null;
    stderrTail = "";
    const spawned = spawn(resolvePythonCommand(), ["v11.py"], {
      cwd: FORMCUT_STUDIO,
      env: { ...process.env, FORMCUT_PORT: String(FORMCUT_PORT) },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    child = spawned;
    spawned.stderr.on("data", (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString("utf8")).slice(-STDERR_LIMIT);
    });
    spawned.on("error", (error: Error) => {
      lastError = error.message;
      if (child === spawned) child = null;
    });
    spawned.on("exit", (code: number | null) => {
      if (code !== 0) {
        lastError =
          stderrTail.trim() || `Formcut thoát với mã ${code ?? "unknown"}`;
      }
      if (child === spawned) child = null;
    });
    if (!cleanupRegistered) {
      cleanupRegistered = true;
      process.once("exit", () => {
        child?.kill();
      });
    }
    return "starting";
  };

  return (request: http.IncomingMessage, response: http.ServerResponse) => {
    const url = request.url ?? "/";
    if (!url.startsWith(FORMCUT_PREFIX)) return false;

    const target = url.slice(FORMCUT_PREFIX.length);
    const targetPath = target.split("?")[0];
    if (demoOnly && !DEMO_PATHS[request.method ?? ""]?.test(targetPath)) {
      response.writeHead(404).end();
      return true;
    }

    const headers = { ...request.headers };
    delete headers.authorization;
    const upstream = http.request(
      {
        host: FORMCUT_HOST,
        port: FORMCUT_PORT,
        path: `/${target}`,
        method: request.method,
        headers,
      },
      (reply) => {
        reply.on("error", () =>
          sendUnavailable(response, "offline", "Kết nối Formcut bị gián đoạn")
        );
        if (targetPath === "") {
          sendEmbeddedPage(reply, response, style);
          return;
        }
        response.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(response);
      }
    );
    upstream.on("error", () => {
      if (!autoStart) {
        sendUnavailable(response, "offline", "Formcut chưa chạy");
        return;
      }
      const allowRetry = target.includes("retry=1");
      const state = ensureStarted(allowRetry);
      sendUnavailable(response, state, lastError);
    });
    response.on("close", () => upstream.destroy());
    request.pipe(upstream);
    return true;
  };
}
