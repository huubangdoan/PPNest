import http from "node:http";
import type { Plugin } from "vite";

const FORMCUT_HOST = "127.0.0.1";
const FORMCUT_PORT = Number(process.env.FORMCUT_PORT ?? 8775);
const EMBEDDED_PORT = 8776;
const PORT_RETRY_MS = 1000;

const EMBEDDED_STYLE = `<style>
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
}
</style>`;

function forwardToFormcut(
  request: http.IncomingMessage,
  response: http.ServerResponse
) {
  const upstream = http.request(
    {
      host: FORMCUT_HOST,
      port: FORMCUT_PORT,
      path: request.url,
      method: request.method,
      headers: request.headers,
    },
    (reply) => {
      const status = reply.statusCode ?? 502;
      if (request.url?.split("?")[0] !== "/") {
        response.writeHead(status, reply.headers);
        reply.pipe(response);
        return;
      }
      const chunks: Buffer[] = [];
      reply.on("data", (chunk: Buffer) => chunks.push(chunk));
      reply.on("end", () => {
        const page = Buffer.concat(chunks)
          .toString("utf8")
          .replace("<header>", `${EMBEDDED_STYLE}<header>`);
        response.writeHead(status, {
          ...reply.headers,
          "content-length": Buffer.byteLength(page),
        });
        response.end(page);
      });
    }
  );
  upstream.on("error", () => response.destroy());
  response.on("close", () => upstream.destroy());
  request.pipe(upstream);
}

export function formcutProxyPlugin(): Plugin {
  return {
    name: "ppnest-formcut-proxy",
    configureServer(server) {
      const proxy = http.createServer(forwardToFormcut);
      let retryTimer: NodeJS.Timeout | undefined;
      const listen = () => proxy.listen(EMBEDDED_PORT, FORMCUT_HOST);

      proxy.on("error", (error: NodeJS.ErrnoException) => {
        if (error.code === "EADDRINUSE") {
          retryTimer = setTimeout(listen, PORT_RETRY_MS);
          return;
        }
        server.config.logger.warn(`Formcut: ${error.message}`);
      });
      listen();
      server.httpServer?.on("close", () => {
        clearTimeout(retryTimer);
        proxy.close();
        proxy.closeAllConnections();
      });
    },
  };
}
