import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { compareInvestments, type ComparisonInput, type MarketAssumptions } from "./lib/calc.js";
import { loadTreasurySnapshot } from "./lib/treasury.js";

const PORT = Number(process.env.PORT ?? 3000);
const HOST = process.env.HOST ?? "0.0.0.0";
const MAX_BODY_BYTES = 64 * 1024;
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const publicDir = path.join(projectRoot, "public");
const staticAliases: Record<string, string> = {
  "/app.js": path.join(projectRoot, "dist", "web", "app.js"),
};

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".webmanifest": "application/manifest+json",
};

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`);

    if (url.pathname === "/api/market") {
      await handleMarket(response);
      return;
    }
    if (url.pathname === "/api/compare") {
      await handleCompare(request, response);
      return;
    }
    if (url.pathname.startsWith("/api/")) {
      sendJson(response, 404, { error: "Rota não encontrada" });
      return;
    }
    await serveStatic(url.pathname, response);
  } catch (error) {
    if (error instanceof HttpError) {
      sendJson(response, error.status, { error: error.message });
      return;
    }
    console.error(error);
    sendJson(response, 500, {
      error: error instanceof Error ? error.message : "Erro inesperado",
    });
  }
});

async function handleMarket(response: ServerResponse): Promise<void> {
  const snapshot = await loadTreasurySnapshot();
  sendJson(response, 200, {
    dataBase: snapshot.dataBase,
    fetchedAt: snapshot.fetchedAt,
    stale: snapshot.stale,
    source: snapshot.source,
    quotes: snapshot.quotes,
    skippedTypes: snapshot.skippedTypes,
  });
}

async function handleCompare(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.method !== "POST") {
    sendJson(response, 405, { error: "Use POST" });
    return;
  }

  const body = await readJsonBody(request);
  const input = parseComparisonInput(body);
  const snapshot = await loadTreasurySnapshot();
  const comparison = compareInvestments({
    ...input,
    treasury: snapshot.quotes,
    asOf: snapshot.dataBase,
  });

  sendJson(response, 200, {
    dataBase: snapshot.dataBase,
    stale: snapshot.stale,
    comparison,
  });
}

function parseComparisonInput(value: unknown): Omit<ComparisonInput, "treasury"> {
  if (typeof value !== "object" || value === null) {
    throw new HttpError(400, "Corpo da requisição inválido");
  }
  const body = value as Record<string, unknown>;
  const assumptions = body.assumptions as Partial<MarketAssumptions> | undefined;
  if (typeof assumptions !== "object" || assumptions === null) {
    throw new HttpError(400, "Informe as premissas de CDI, Selic e IPCA");
  }

  return {
    amount: numberField(body.amount, "valor investido", 0.01, 1_000_000_000),
    days: Math.round(numberField(body.days, "prazo em dias", 1, 36_500)),
    cdbPercentOfCdi: percentField(body.cdbPercentOfCdi, "percentual do CDI do CDB"),
    lciPercentOfCdi: percentField(body.lciPercentOfCdi, "percentual do CDI da LCI/LCA"),
    assumptions: {
      cdi: rateField(assumptions.cdi, "CDI"),
      selic: rateField(assumptions.selic, "Selic"),
      ipca: rateField(assumptions.ipca, "IPCA"),
    },
  };
}

function numberField(value: unknown, name: string, min: number, max: number): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) {
    throw new HttpError(400, `Valor inválido para ${name}`);
  }
  return parsed;
}

function percentField(value: unknown, name: string): number {
  const parsed = numberField(value, name, 0, 1000);
  return parsed / 100;
}

function rateField(value: unknown, name: string): number {
  const parsed = numberField(value, name, -99, 1000);
  return parsed / 100;
}

async function readJsonBody(request: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;

  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) {
      throw new HttpError(413, "Corpo da requisição muito grande");
    }
    chunks.push(Buffer.from(chunk));
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new HttpError(400, "JSON inválido");
  }
}

async function serveStatic(pathname: string, response: ServerResponse): Promise<void> {
  const alias = staticAliases[pathname];
  const requested = pathname === "/" ? "/index.html" : pathname;
  const filePath = alias ?? path.join(publicDir, requested);
  const normalized = path.normalize(filePath);

  const insidePublic =
    normalized === publicDir || normalized.startsWith(publicDir + path.sep);
  if (!alias && !insidePublic) {
    sendJson(response, 403, { error: "Acesso negado" });
    return;
  }

  try {
    const file = await readFile(normalized);
    const contentType = MIME_TYPES[path.extname(normalized)] ?? "application/octet-stream";
    response.writeHead(200, {
      "Content-Type": contentType,
      "Cache-Control": pathname === "/" || alias ? "no-cache" : "public, max-age=3600",
    });
    response.end(file);
  } catch {
    sendJson(response, 404, { error: "Arquivo não encontrado" });
  }
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  response.end(JSON.stringify(body));
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

server.listen(PORT, HOST, () => {
  console.log(`Comparador de renda fixa em http://localhost:${PORT}`);
});
