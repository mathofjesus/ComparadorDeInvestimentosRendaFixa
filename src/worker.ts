import { compareInvestments } from "./lib/calc.js";
import {
  CACHE_TTL_MS,
  DEFAULT_CSV_URL,
  parseTreasuryCsvStream,
  type TreasurySnapshot,
} from "./lib/treasury-core.js";
import { InputValidationError, parseComparisonInput } from "./lib/validation.js";

const MAX_BODY_BYTES = 64 * 1024;
const KV_CACHE_KEY = "treasury:latest";
const STALE_RETRY_MS = 5 * 60 * 1000;
const UPSTREAM_TIMEOUT_MS = 15_000;

export interface WorkerKVNamespace {
  get<T = string>(key: string, type: "json"): Promise<T | null>;
  put(key: string, value: string): Promise<void>;
}

export interface WorkerFetcher {
  fetch(input: Request | string, init?: RequestInit): Promise<Response>;
}

export interface WorkerExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
}

export interface WorkerScheduledController {
  cron: string;
  scheduledTime: number;
}

export interface WorkerEnv {
  TREASURY_CACHE: WorkerKVNamespace;
  ASSETS?: WorkerFetcher;
  TREASURY_CSV_URL?: string;
}

interface CachedRecord {
  snapshot: TreasurySnapshot;
  cachedAt: number;
}

let memoryCache: { snapshot: TreasurySnapshot; expiresAt: number } | null = null;

export function resetWorkerMemoryCache(): void {
  memoryCache = null;
}

const worker = {
  async fetch(
    request: Request,
    env: WorkerEnv,
    ctx: WorkerExecutionContext,
  ): Promise<Response> {
    const url = new URL(request.url);

    try {
      if (url.pathname === "/api/market") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return jsonResponse(405, { error: "Use GET" });
        }
        return await handleMarket(env, ctx);
      }

      if (url.pathname === "/api/compare") {
        if (request.method !== "POST") {
          return jsonResponse(405, { error: "Use POST" });
        }
        return await handleCompare(request, env, ctx);
      }

      if (url.pathname.startsWith("/api/")) {
        return jsonResponse(404, { error: "Rota não encontrada" });
      }

      if (env.ASSETS) {
        return await env.ASSETS.fetch(request);
      }

      return jsonResponse(404, { error: "Arquivo não encontrado" });
    } catch (error) {
      if (error instanceof RequestError || error instanceof InputValidationError) {
        return jsonResponse(error.status, { error: error.message });
      }
      console.error(
        JSON.stringify({
          message: "unhandled worker error",
          path: url.pathname,
          method: request.method,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return jsonResponse(500, {
        error: error instanceof Error ? error.message : "Erro inesperado",
      });
    }
  },

  async scheduled(
    controller: WorkerScheduledController,
    env: WorkerEnv,
    ctx: WorkerExecutionContext,
  ): Promise<void> {
    ctx.waitUntil(
      refreshTreasurySnapshot(env, ctx, true).catch((error) => {
        console.error(
          JSON.stringify({
            message: "scheduled treasury refresh failed",
            cron: controller.cron,
            error: error instanceof Error ? error.message : String(error),
          }),
        );
      }),
    );
  },
};

export default worker;

async function handleMarket(
  env: WorkerEnv,
  ctx: WorkerExecutionContext,
): Promise<Response> {
  const snapshot = await loadWorkerTreasurySnapshot(env, ctx);
  return jsonResponse(200, {
    dataBase: snapshot.dataBase,
    fetchedAt: snapshot.fetchedAt,
    stale: snapshot.stale,
    source: snapshot.source,
    quotes: snapshot.quotes,
    skippedTypes: snapshot.skippedTypes,
  });
}

async function handleCompare(
  request: Request,
  env: WorkerEnv,
  ctx: WorkerExecutionContext,
): Promise<Response> {
  const body = await readJsonBody(request);
  const input = parseComparisonInput(body);
  const snapshot = await loadWorkerTreasurySnapshot(env, ctx);
  const comparison = compareInvestments({
    ...input,
    treasury: snapshot.quotes,
    asOf: snapshot.dataBase,
  });

  return jsonResponse(200, {
    dataBase: snapshot.dataBase,
    stale: snapshot.stale,
    comparison,
  });
}

export async function loadWorkerTreasurySnapshot(
  env: WorkerEnv,
  ctx: WorkerExecutionContext,
): Promise<TreasurySnapshot> {
  const now = Date.now();
  if (memoryCache && now < memoryCache.expiresAt) {
    return memoryCache.snapshot;
  }

  const kvRecord = await env.TREASURY_CACHE.get<CachedRecord>(KV_CACHE_KEY, "json").catch(
    (error) => {
      console.error(
        JSON.stringify({
          message: "failed to read treasury cache from KV",
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      return null;
    },
  );

  if (kvRecord && now - kvRecord.cachedAt < CACHE_TTL_MS) {
    remember(kvRecord.snapshot, kvRecord.cachedAt + CACHE_TTL_MS);
    return kvRecord.snapshot;
  }

  try {
    return await refreshTreasurySnapshot(env, ctx, false);
  } catch (error) {
    if (kvRecord) {
      console.error(
        JSON.stringify({
          message: "serving stale treasury snapshot after upstream failure",
          dataBase: kvRecord.snapshot.dataBase,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
      const staleSnapshot: TreasurySnapshot = { ...kvRecord.snapshot, stale: true };
      remember(staleSnapshot, Date.now() + STALE_RETRY_MS);
      return staleSnapshot;
    }
    throw error;
  }
}

async function refreshTreasurySnapshot(
  env: WorkerEnv,
  ctx: WorkerExecutionContext,
  awaitPersist: boolean,
): Promise<TreasurySnapshot> {
  const csvUrl = env.TREASURY_CSV_URL ?? DEFAULT_CSV_URL;
  const response = await fetch(csvUrl, {
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
  });
  if (!response.ok || !response.body) {
    throw new Error(`Tesouro respondeu HTTP ${response.status}`);
  }

  const snapshot = await parseTreasuryCsvStream(response.body, {
    source: csvUrl,
    stale: false,
  });

  const cachedAt = Date.now();
  remember(snapshot, cachedAt + CACHE_TTL_MS);

  const persistPromise = env.TREASURY_CACHE.put(
    KV_CACHE_KEY,
    JSON.stringify({ snapshot, cachedAt } satisfies CachedRecord),
  ).catch((error) => {
    console.error(
      JSON.stringify({
        message: "failed to write treasury cache to KV",
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  });

  if (awaitPersist) {
    await persistPromise;
  } else {
    ctx.waitUntil(persistPromise);
  }

  console.log(
    JSON.stringify({
      message: "treasury snapshot refreshed",
      dataBase: snapshot.dataBase,
      quotesCount: snapshot.quotes.length,
    }),
  );

  return snapshot;
}

function remember(snapshot: TreasurySnapshot, expiresAt: number): void {
  memoryCache = { snapshot, expiresAt };
}

async function readJsonBody(request: Request): Promise<unknown> {
  const declaredLength = request.headers.get("content-length");
  if (declaredLength !== null && Number(declaredLength) > MAX_BODY_BYTES) {
    throw new RequestError(413, "Corpo da requisição muito grande");
  }

  if (!request.body) {
    throw new RequestError(400, "JSON inválido");
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        throw new RequestError(413, "Corpo da requisição muito grande");
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  try {
    return JSON.parse(new TextDecoder("utf-8").decode(combined));
  } catch {
    throw new RequestError(400, "JSON inválido");
  }
}

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
