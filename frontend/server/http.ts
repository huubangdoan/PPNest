import type http from "node:http";
import path from "node:path";

const MAX_BODY_BYTES = 50 * 1024 * 1024;

export interface ApiRoute {
  method: "GET" | "POST";
  handle: (
    request: http.IncomingMessage,
    response: http.ServerResponse
  ) => Promise<void> | void;
}

export class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

export function sendJson(
  response: http.ServerResponse,
  status: number,
  body: unknown
) {
  response.writeHead(status, { "Content-Type": "application/json" });
  response.end(JSON.stringify(body));
}

export async function readJsonBody<T>(
  request: http.IncomingMessage
): Promise<T> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES)
      throw new RequestError(413, "Request is too large");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
  } catch {
    throw new RequestError(400, "Invalid request JSON");
  }
}

export function readQuery(request: http.IncomingMessage, name: string): string {
  const { searchParams } = new URL(request.url ?? "/", "http://localhost");
  return searchParams.get(name) ?? "";
}

export function resolveInside(
  root: string,
  relativePath: string
): string | null {
  const target = path.resolve(root, relativePath);
  const relative = path.relative(root, target);
  const isInside =
    relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
  return isInside ? target : null;
}
