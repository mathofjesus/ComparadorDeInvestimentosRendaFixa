import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  CACHE_TTL_MS,
  DEFAULT_CSV_URL,
  isComparableType,
  parseTreasuryCsv,
  type TreasurySnapshot,
} from "./treasury-core.js";

export { DEFAULT_CSV_URL, isComparableType, parseTreasuryCsv, type TreasurySnapshot };

interface CachedSnapshot {
  snapshot: TreasurySnapshot;
  expiresAt: number;
}

let memoryCache: CachedSnapshot | null = null;
let inflight: Promise<TreasurySnapshot> | null = null;

const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
const cacheFile = path.join(projectRoot, ".cache", "precotaxatesourodireto.csv");

export async function loadTreasurySnapshot(): Promise<TreasurySnapshot> {
  if (memoryCache && Date.now() < memoryCache.expiresAt) {
    return memoryCache.snapshot;
  }

  // Evita baixar o arquivo de ~14 MB várias vezes em requisições simultâneas.
  inflight ??= fetchSnapshot().finally(() => {
    inflight = null;
  });
  return inflight;
}

async function fetchSnapshot(): Promise<TreasurySnapshot> {
  const csvUrl = process.env.TREASURY_CSV_URL ?? DEFAULT_CSV_URL;
  const localPath = process.env.TREASURY_CSV_PATH;

  if (localPath) {
    const csv = await readFile(localPath, "utf8");
    return remember(parseTreasuryCsv(csv, { source: localPath, stale: false }));
  }

  try {
    const response = await fetch(csvUrl, { signal: AbortSignal.timeout(90_000) });
    if (!response.ok) {
      throw new Error(`Tesouro respondeu HTTP ${response.status}`);
    }
    const csv = await response.text();
    await saveCache(csv);
    return remember(parseTreasuryCsv(csv, { source: csvUrl, stale: false }));
  } catch (error) {
    const cached = await readCache();
    if (cached) {
      return remember(parseTreasuryCsv(cached, { source: csvUrl, stale: true }));
    }
    throw error;
  }
}

function remember(snapshot: TreasurySnapshot): TreasurySnapshot {
  // Se veio do cache em disco por falha de rede, tenta atualizar de novo em 5 minutos.
  const ttl = snapshot.stale ? 5 * 60 * 1000 : CACHE_TTL_MS;
  memoryCache = { snapshot, expiresAt: Date.now() + ttl };
  return snapshot;
}

async function saveCache(csv: string): Promise<void> {
  try {
    await mkdir(path.dirname(cacheFile), { recursive: true });
    await writeFile(cacheFile, csv, "utf8");
  } catch {
    // O cache em disco é opcional; a aplicação segue com o cache em memória.
  }
}

async function readCache(): Promise<string | null> {
  try {
    return await readFile(cacheFile, "utf8");
  } catch {
    return null;
  }
}
