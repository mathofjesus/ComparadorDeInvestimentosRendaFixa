import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import type { TreasuryQuote } from "./calc.js";

export const DEFAULT_CSV_URL =
  "https://www.tesourotransparente.gov.br/ckan/dataset/df56aa42-484a-4a59-8184-7676580c81e3/resource/796d2059-14e9-44e3-80c9-2d9e30b405c1/download/precotaxatesourodireto.csv";

const CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const REQUIRED_COLUMNS = [
  "Tipo Titulo",
  "Data Vencimento",
  "Data Base",
  "Taxa Compra Manha",
  "Taxa Venda Manha",
  "PU Base Manha",
];

export interface TreasurySnapshot {
  /** Data-base das cotações, em ISO (AAAA-MM-DD). */
  dataBase: string;
  source: string;
  fetchedAt: string;
  stale: boolean;
  /** Cotações da data-base mais recente, apenas de títulos comparáveis. */
  quotes: TreasuryQuote[];
  skippedTypes: string[];
}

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

export function parseTreasuryCsv(
  csv: string,
  options: { source: string; stale: boolean },
): TreasurySnapshot {
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim() !== "");
  const headerLine = lines.shift();
  if (!headerLine) {
    throw new Error("CSV do Tesouro vazio");
  }

  const header = splitLine(headerLine).map((column) => column.trim());
  for (const column of REQUIRED_COLUMNS) {
    if (!header.includes(column)) {
      throw new Error(`CSV do Tesouro sem a coluna "${column}"`);
    }
  }

  const index = Object.fromEntries(header.map((column, position) => [column, position]));
  const rows = lines.map((line) => splitLine(line));
  let latest = "";

  for (const row of rows) {
    const dataBase = parseDate(row[index["Data Base"] ?? -1]);
    if (dataBase && dataBase > latest) latest = dataBase;
  }

  if (!latest) {
    throw new Error("CSV do Tesouro sem data-base válida");
  }

  const quotes = new Map<string, TreasuryQuote>();
  const skipped = new Set<string>();

  for (const row of rows) {
    if (parseDate(row[index["Data Base"] ?? -1]) !== latest) continue;

    const type = (row[index["Tipo Titulo"] ?? -1] ?? "").trim();
    const maturity = parseDate(row[index["Data Vencimento"] ?? -1]);
    const rate = parseNumber(row[index["Taxa Venda Manha"] ?? -1]);
    const puBase = parseNumber(row[index["PU Base Manha"] ?? -1]);

    if (!type || !maturity || rate === null || puBase === null) continue;

    if (!isComparableType(type)) {
      skipped.add(type);
      continue;
    }

    quotes.set(`${type}|${maturity}`, { type, maturity, rate, puBase });
  }

  const ordered = [...quotes.values()].sort((a, b) =>
    a.type === b.type ? a.maturity.localeCompare(b.maturity) : a.type.localeCompare(b.type),
  );

  return {
    dataBase: latest,
    source: options.source,
    fetchedAt: new Date().toISOString(),
    stale: options.stale,
    quotes: ordered,
    skippedTypes: [...skipped].sort(),
  };
}

export function isComparableType(type: string): boolean {
  return type === "Tesouro Selic" || type === "Tesouro Prefixado" || type === "Tesouro IPCA+";
}

/** Divide uma linha CSV por ';', respeitando campos entre aspas. */
function splitLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let quoted = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
    } else if (char === ";" && !quoted) {
      fields.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  fields.push(current);
  return fields;
}

/** Converte "dd/mm/aaaa" em "aaaa-mm-dd". */
function parseDate(value: string | undefined): string | null {
  const match = (value ?? "").trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!match) return null;
  return `${match[3]}-${match[2]}-${match[1]}`;
}

/** Converte números no padrão brasileiro ("1.234,56") em number. */
function parseNumber(value: string | undefined): number | null {
  const normalized = (value ?? "").trim().replace(/\./g, "").replace(",", ".");
  if (normalized === "") return null;
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}
