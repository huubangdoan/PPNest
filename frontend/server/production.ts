import { createHash, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { createFormcutHandler } from "./formcut";
import { createNestingApi } from "./nestingApi";

const PORT = Number(process.env.PORT ?? 8080);
const USERNAME = process.env.APP_USERNAME ?? "ppnest";
const PASSWORD = process.env.APP_PASSWORD ?? "";
const MAX_TIME_LIMIT_SEC = Number(process.env.MAX_NESTING_SECONDS ?? 120);
const DIST_DIR = path.resolve(process.cwd(), "dist");
const MIN_PASSWORD_LENGTH = 8;

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".css": "text/css",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
};

if (PASSWORD.length < MIN_PASSWORD_LENGTH) {
  console.error(`APP_PASSWORD must have at least ${MIN_PASSWORD_LENGTH} characters`);
  process.exit(1);
}

const digest = (text: string) => createHash("sha256").update(text).digest();
const expectedCredentials = digest(`${USERNAME}:${PASSWORD}`);
const handleNestingApi = createNestingApi({ maxTimeLimitSec: MAX_TIME_LIMIT_SEC });
const handleFormcut = createFormcutHandler({ demoOnly: true });

function isAuthorized(request: http.IncomingMessage): boolean {
  const [scheme, encoded = ""] = (request.headers.authorization ?? "").split(" ");
  const credentials = Buffer.from(encoded, "base64").toString("utf8");
  return (
    scheme.toLowerCase() === "basic" &&
    timingSafeEqual(digest(credentials), expectedCredentials)
  );
}

function isCrossSiteWrite(request: http.IncomingMessage): boolean {
  return (
    request.method !== "GET" && request.headers["sec-fetch-site"] === "cross-site"
  );
}

function sendStaticFile(pathname: string, response: http.ServerResponse) {
  const relativePath = pathname === "/" ? "index.html" : pathname.slice(1);
  const filePath = path.join(DIST_DIR, relativePath);
  const isServable =
    filePath.startsWith(DIST_DIR + path.sep) &&
    fs.statSync(filePath, { throwIfNoEntry: false })?.isFile();
  if (!isServable) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, {
    "Content-Type":
      CONTENT_TYPES[path.extname(filePath)] ?? "application/octet-stream",
    "Cache-Control": pathname.startsWith("/assets/")
      ? "private, max-age=31536000, immutable"
      : "no-cache",
  });
  fs.createReadStream(filePath).pipe(response);
}

function decodePathname(url: string): string | null {
  try {
    const pathname = decodeURIComponent(url.split("?")[0]);
    return pathname.includes("\0") ? null : pathname;
  } catch {
    return null;
  }
}

const server = http.createServer((request, response) => {
  const pathname = decodePathname(request.url ?? "/");
  response.setHeader("X-Content-Type-Options", "nosniff");
  if (pathname === "/healthz") {
    response.end("ok");
    return;
  }
  if (!isAuthorized(request)) {
    response.writeHead(401, { "WWW-Authenticate": 'Basic realm="PPNest"' }).end();
    return;
  }
  if (isCrossSiteWrite(request)) {
    response.writeHead(403).end();
    return;
  }
  if (handleNestingApi(request, response) || handleFormcut(request, response)) {
    return;
  }
  if (request.method !== "GET" || pathname === null) {
    response.writeHead(404).end();
    return;
  }
  sendStaticFile(pathname, response);
});

server.listen(PORT, () => console.log(`PPNest is listening on port ${PORT}`));
process.on("SIGTERM", () => process.exit(0));
