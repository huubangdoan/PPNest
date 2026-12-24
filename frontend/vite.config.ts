import { defineConfig, Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { formcutProxyPlugin } from "./formcutProxy";

function getDbRoot(): string {
  return path.resolve(__dirname, "../db");
}

function findNestingCli(): string | null {
  const envBin = process.env.NESTING_CLI_BIN;
  if (envBin && fs.existsSync(envBin)) {
    return envBin;
  }
  const candidates = [
    path.resolve(__dirname, "../backend/rust/target/release/nesting-cli.exe"),
    path.resolve(__dirname, "../backend/rust/target/release/nesting-cli"),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

interface DbTreeItemPayload {
  name: string;
  relativePath: string;
  isJson: boolean;
  valid: boolean;
  pieceCount: number;
  mtimeMs: number;
}

const dbMetaCache = new Map<string, DbTreeItemPayload>();

function scanDbDirectory(dirPath: string, rootPath: string, out: DbTreeItemPayload[]) {
  if (!fs.existsSync(dirPath)) return;
  const entries = fs.readdirSync(dirPath, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (dirPath === rootPath && entry.name.toLowerCase() === "output") {
        continue;
      }
      scanDbDirectory(fullPath, rootPath, out);
      continue;
    }
    if (!entry.isFile()) continue;

    const stat = fs.statSync(fullPath);
    const mtimeMs = Math.round(stat.mtimeMs);
    const cached = dbMetaCache.get(fullPath);
    if (cached && cached.mtimeMs === mtimeMs) {
      out.push(cached);
      continue;
    }

    const rel = path.relative(rootPath, fullPath).split(path.sep).join("/");
    const isJson = entry.name.toLowerCase().endsWith(".json");
    let valid = false;
    let pieceCount = 0;

    if (isJson) {
      try {
        const raw = fs.readFileSync(fullPath, "utf8");
        const parsed = JSON.parse(raw) as { pieces?: unknown[] };
        valid = Boolean(parsed && Array.isArray(parsed.pieces) && parsed.pieces.length > 0);
        pieceCount = Array.isArray(parsed?.pieces) ? parsed.pieces.length : 0;
      } catch {
        valid = false;
      }
    }

    const item: DbTreeItemPayload = {
      name: entry.name,
      relativePath: `db/${rel}`,
      isJson,
      valid,
      pieceCount,
      mtimeMs,
    };
    dbMetaCache.set(fullPath, item);
    out.push(item);
  }
}

function readJsonBody<T>(req: import("node:http").IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")) as T);
      } catch (err) {
        reject(err);
      }
    });
    req.on("error", reject);
  });
}

function nestingApiPlugin(): Plugin {
  return {
    name: "ppnest-local-api",
    configureServer(server) {
      server.middlewares.use("/api/db-tree", (req, res) => {
        if (req.method !== "GET") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }
        const dbRoot = getDbRoot();
        if (!fs.existsSync(dbRoot)) {
          fs.mkdirSync(dbRoot, { recursive: true });
        }
        const items: DbTreeItemPayload[] = [];
        scanDbDirectory(dbRoot, dbRoot, items);
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ items }));
      });

      server.middlewares.use("/api/db-file", (req, res) => {
        if (req.method !== "GET") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }
        const urlObj = new URL(req.url || "/", "http://localhost");
        const relParam = urlObj.searchParams.get("path") || "";
        const normalizedRel = relParam.replace(/^db[\\/]/, "");
        const dbRoot = getDbRoot();
        const targetPath = path.resolve(dbRoot, normalizedRel);

        if (!targetPath.startsWith(dbRoot) || !fs.existsSync(targetPath)) {
          res.statusCode = 404;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: "File not found" }));
          return;
        }

        const content = fs.readFileSync(targetPath, "utf8");
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/plain; charset=utf-8");
        res.end(content);
      });

      server.middlewares.use("/api/db-save-folder", async (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }
        try {
          const body = await readJsonBody<{
            files?: { relativePath: string; content: string }[];
          }>(req);
          const dbRoot = getDbRoot();
          if (!fs.existsSync(dbRoot)) {
            fs.mkdirSync(dbRoot, { recursive: true });
          }

          let savedCount = 0;
          for (const f of body.files ?? []) {
            const cleanRel = f.relativePath.replace(/^[\\/]+/, "");
            const targetPath = path.resolve(dbRoot, cleanRel);
            if (!targetPath.startsWith(dbRoot)) continue;
            fs.mkdirSync(path.dirname(targetPath), { recursive: true });
            fs.writeFileSync(targetPath, f.content ?? "", "utf8");
            savedCount += 1;
          }

          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ savedCount }));
        } catch (err) {
          res.statusCode = 400;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: String(err) }));
        }
      });

      server.middlewares.use("/api/db-outputs", (req, res) => {
        if (req.method !== "GET") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }
        const dbOutputDir = path.join(getDbRoot(), "output");
        if (!fs.existsSync(dbOutputDir)) {
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ items: [] }));
          return;
        }

        const entries = fs.readdirSync(dbOutputDir, { withFileTypes: true });
        const items: { fileName: string; mtimeMs: number; data: unknown }[] = [];

        for (const entry of entries) {
          if (!entry.isFile() || !entry.name.toLowerCase().endsWith(".json")) {
            continue;
          }
          const fullPath = path.join(dbOutputDir, entry.name);
          try {
            const stat = fs.statSync(fullPath);
            const raw = fs.readFileSync(fullPath, "utf8");
            const data = JSON.parse(raw);
            items.push({
              fileName: entry.name,
              mtimeMs: Math.round(stat.mtimeMs),
              data,
            });
          } catch {
            continue;
          }
        }

        items.sort((a, b) => b.mtimeMs - a.mtimeMs);
        res.statusCode = 200;
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ items }));
      });

      server.middlewares.use("/api/db-save-output", async (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }
        try {
          const body = await readJsonBody<{
            fileName?: string;
            content?: string;
          }>(req);
          const dbOutputDir = path.join(getDbRoot(), "output");
          fs.mkdirSync(dbOutputDir, { recursive: true });
          const safeName = path.basename(body.fileName || `output_${Date.now()}.json`);
          const targetPath = path.resolve(dbOutputDir, safeName);
          if (!targetPath.startsWith(dbOutputDir)) {
            res.statusCode = 400;
            res.end(JSON.stringify({ error: "Invalid output filename" }));
            return;
          }
          fs.writeFileSync(targetPath, body.content ?? "{}", "utf8");
          res.statusCode = 200;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ path: targetPath }));
        } catch (err) {
          res.statusCode = 400;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: String(err) }));
        }
      });

      server.middlewares.use("/api/nest", async (req, res) => {
        if (req.method !== "POST") {
          res.statusCode = 405;
          res.end("Method Not Allowed");
          return;
        }

        const bin = findNestingCli();
        if (!bin) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: "nesting-cli binary not found" }));
          return;
        }

        let body: {
          inputJson?: string;
          timeLimitSec?: number;
          threads?: number;
        };
        try {
          body = await readJsonBody(req);
        } catch {
          res.statusCode = 400;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: "Invalid request JSON" }));
          return;
        }

        const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
        const inPath = path.join(os.tmpdir(), `ppnest_web_in_${stamp}.json`);
        const outPath = path.join(os.tmpdir(), `ppnest_web_out_${stamp}.json`);

        try {
          fs.writeFileSync(inPath, body.inputJson ?? "{}", "utf8");
        } catch (err) {
          res.statusCode = 500;
          res.setHeader("Content-Type", "application/json");
          res.end(JSON.stringify({ error: String(err) }));
          return;
        }

        const timeLimit = String(Math.max(1, Number(body.timeLimitSec) || 15));
        const threads = String(Math.max(1, Number(body.threads) || 4));

        execFile(
          bin,
          [
            inPath,
            outPath,
            "--time-limit",
            timeLimit,
            "--threads",
            threads,
            "--default-sheet",
            "6000",
            "1500",
          ],
          { timeout: (Number(timeLimit) + 15) * 1000 },
          (error, _stdout, stderr) => {
            try {
              fs.unlinkSync(inPath);
            } catch {
            }

            if (error) {
              try {
                fs.unlinkSync(outPath);
              } catch {
              }
              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json");
              res.end(
                JSON.stringify({
                  error: stderr || error.message || "nesting-cli failed",
                })
              );
              return;
            }

            try {
              const resultText = fs.readFileSync(outPath, "utf8");
              fs.unlinkSync(outPath);
              res.statusCode = 200;
              res.setHeader("Content-Type", "application/json");
              res.end(resultText);
            } catch (readErr) {
              res.statusCode = 500;
              res.setHeader("Content-Type", "application/json");
              res.end(JSON.stringify({ error: String(readErr) }));
            }
          }
        );
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), nestingApiPlugin(), formcutProxyPlugin()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
