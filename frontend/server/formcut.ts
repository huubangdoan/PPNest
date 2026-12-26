import http from "node:http";

const FORMCUT_HOST = "127.0.0.1";
const FORMCUT_PORT = Number(process.env.FORMCUT_PORT ?? 8775);
const FORMCUT_PREFIX = "/formcut/";

const EMBEDDED_STYLE = `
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
  GET: /^(|work\.js|work\.css|room\.js|3d\/\w[\w.]*\.js|body-profiles|summary\.json|check-results|recognition-report|joined\.json|continuous\.json|case\/\w+\/(pattern\.json|(front|back|left|right)\.png))$/,
  POST: /^(recognize|predict|prepare|supplement|similar|fit11)$/,
};

function sendUnavailable(response: http.ServerResponse) {
  if (response.headersSent) {
    response.destroy();
    return;
  }
  response.writeHead(502, { "Content-Type": "application/json" });
  response.end(JSON.stringify({ error: "Formcut is not running" }));
}

function sendEmbeddedPage(
  reply: http.IncomingMessage,
  response: http.ServerResponse,
  style: string
) {
  const chunks: Buffer[] = [];
  reply.on("data", (chunk: Buffer) => chunks.push(chunk));
  reply.on("end", () => {
    const page = Buffer.concat(chunks)
      .toString("utf8")
      .replace("<header>", `<style>${style}</style><header>`);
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
        reply.on("error", () => sendUnavailable(response));
        if (targetPath === "") {
          sendEmbeddedPage(reply, response, style);
          return;
        }
        response.writeHead(reply.statusCode ?? 502, reply.headers);
        reply.pipe(response);
      }
    );
    upstream.on("error", () => sendUnavailable(response));
    response.on("close", () => upstream.destroy());
    request.pipe(upstream);
    return true;
  };
}
