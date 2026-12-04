import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";

import type { TreasurySnapshot } from "../lib/treasury-core.js";
import worker, {
  resetWorkerMemoryCache,
  type WorkerEnv,
  type WorkerExecutionContext,
  type WorkerKVNamespace,
} from "../worker.js";

function createMemoryKv(initial?: Record<string, unknown>): {
  kv: WorkerKVNamespace;
  store: Map<string, string>;
} {
  const store = new Map<string, string>();
  if (initial) {
    for (const [key, value] of Object.entries(initial)) {
      store.set(key, JSON.stringify(value));
    }
  }
  const kv: WorkerKVNamespace = {
    async get<T = string>(key: string): Promise<T | null> {
      const raw = store.get(key);
      return raw ? (JSON.parse(raw) as T) : null;
    },
    async put(key: string, value: string): Promise<void> {
      store.set(key, value);
    },
  };
  return { kv, store };
}

function createContext(): { ctx: WorkerExecutionContext; waitPromises: Promise<unknown>[] } {
  const waitPromises: Promise<unknown>[] = [];
  return {
    waitPromises,
    ctx: {
      waitUntil(promise: Promise<unknown>) {
        waitPromises.push(promise);
      },
    },
  };
}

const sampleSnapshot: TreasurySnapshot = {
  dataBase: "2026-11-27",
  source: "https://example.test/csv",
  fetchedAt: "2026-11-27T12:00:00.000Z",
  stale: false,
  quotes: [
    { type: "Tesouro Selic", maturity: "2031-03-01", rate: 0.12, puBase: 20280.9 },
    { type: "Tesouro Prefixado", maturity: "2029-01-01", rate: 13.85, puBase: 763.98 },
  ],
  skippedTypes: ["Tesouro Educa+"],
};

describe("Cloudflare Worker", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    resetWorkerMemoryCache();
    globalThis.fetch = originalFetch;
  });

  it("serve /api/market a partir do KV quando dentro do TTL", async () => {
    const { kv } = createMemoryKv({
      "treasury:latest": { snapshot: sampleSnapshot, cachedAt: Date.now() },
    });
    const { ctx } = createContext();
    const env: WorkerEnv = { TREASURY_CACHE: kv };

    const response = await worker.fetch(new Request("https://example.test/api/market"), env, ctx);
    assert.equal(response.status, 200);
    const body = (await response.json()) as TreasurySnapshot;
    assert.equal(body.dataBase, "2026-11-27");
    assert.equal(body.stale, false);
    assert.equal(body.quotes.length, 2);
  });

  it("calcula comparação em POST /api/compare", async () => {
    const { kv } = createMemoryKv({
      "treasury:latest": { snapshot: sampleSnapshot, cachedAt: Date.now() },
    });
    const { ctx } = createContext();
    const env: WorkerEnv = { TREASURY_CACHE: kv };

    const response = await worker.fetch(
      new Request("https://example.test/api/compare", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: 10000,
          days: 365,
          cdbPercentOfCdi: 110,
          lciPercentOfCdi: 95,
          assumptions: { cdi: 14.9, selic: 15, ipca: 4.5 },
        }),
      }),
      env,
      ctx,
    );

    assert.equal(response.status, 200);
    const body = (await response.json()) as {
      dataBase: string;
      comparison: { results: Array<{ label: string }> };
    };
    assert.equal(body.dataBase, "2026-11-27");
    assert.equal(body.comparison.results.length, 4);
  });

  it("rejeita método incorreto, JSON inválido e payload acima do limite", async () => {
    const { kv } = createMemoryKv({
      "treasury:latest": { snapshot: sampleSnapshot, cachedAt: Date.now() },
    });
    const { ctx } = createContext();
    const env: WorkerEnv = { TREASURY_CACHE: kv };

    const wrongMethod = await worker.fetch(
      new Request("https://example.test/api/compare", { method: "GET" }),
      env,
      ctx,
    );
    assert.equal(wrongMethod.status, 405);

    const badJson = await worker.fetch(
      new Request("https://example.test/api/compare", {
        method: "POST",
        body: "{",
      }),
      env,
      ctx,
    );
    assert.equal(badJson.status, 400);

    const tooBig = await worker.fetch(
      new Request("https://example.test/api/compare", {
        method: "POST",
        body: JSON.stringify({ pad: "x".repeat(70_000) }),
      }),
      env,
      ctx,
    );
    assert.equal(tooBig.status, 413);
  });

  it("usa snapshot stale do KV quando o Tesouro falha", async () => {
    const { kv } = createMemoryKv({
      "treasury:latest": { snapshot: sampleSnapshot, cachedAt: Date.now() - 8 * 60 * 60 * 1000 },
    });
    const { ctx } = createContext();
    const env: WorkerEnv = { TREASURY_CACHE: kv };

    globalThis.fetch = (async () => {
      throw new Error("network down");
    }) as typeof fetch;

    const response = await worker.fetch(new Request("https://example.test/api/market"), env, ctx);
    assert.equal(response.status, 200);
    const body = (await response.json()) as TreasurySnapshot;
    assert.equal(body.stale, true);
    assert.equal(body.dataBase, "2026-11-27");
  });

  it("encaminha rotas não-API para ASSETS quando disponível", async () => {
    const { kv } = createMemoryKv();
    const { ctx } = createContext();
    const env: WorkerEnv = {
      TREASURY_CACHE: kv,
      ASSETS: {
        async fetch() {
          return new Response("<h1>ok</h1>", { status: 200 });
        },
      },
    };

    const response = await worker.fetch(new Request("https://example.test/"), env, ctx);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "<h1>ok</h1>");
  });
});
