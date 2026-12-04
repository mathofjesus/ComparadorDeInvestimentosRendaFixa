import type { TreasuryQuote } from "./calc.js";

export const DEFAULT_CSV_URL =
  "https://www.tesourotransparente.gov.br/ckan/dataset/df56aa42-484a-4a59-8184-7676580c81e3/resource/796d2059-14e9-44e3-80c9-2d9e30b405c1/download/precotaxatesourodireto.csv";

export const CACHE_TTL_MS = 6 * 60 * 60 * 1000;

const REQUIRED_COLUMNS = [
  "Tipo Titulo",
  "Data Vencimento",
  "Data Base",
  "Taxa Compra Manha",
  "Taxa Venda Manha",
  "PU Base Manha",
] as const;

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

interface ColumnIndices {
  type: number;
  maturity: number;
  dataBase: number;
  rate: number;
  puBase: number;
}

class TreasuryCollector {
  private indices: ColumnIndices | null = null;
  private firstDate = "";
  private latest = "";
  private readonly quotes = new Map<string, TreasuryQuote>();
  private readonly skipped = new Set<string>();

  /**
   * Processa uma linha não vazia do CSV.
   * Retorna `true` quando o arquivo está em ordem decrescente de data-base
   * e todas as cotações da data-base mais recente já foram coletadas.
   */
  feed(rawLine: string): boolean {
    const line = rawLine.replace(/^\uFEFF/, "").trim();
    if (line === "") return false;

    if (!this.indices) {
      this.indices = parseHeader(line);
      return false;
    }

    const row = parseFields(line);
    const dataBase = parseDate(row[this.indices.dataBase]);
    if (!dataBase) return false;

    if (!this.firstDate) {
      this.firstDate = dataBase;
      this.latest = dataBase;
    } else if (dataBase > this.latest) {
      this.latest = dataBase;
      this.quotes.clear();
      this.skipped.clear();
    } else if (dataBase < this.latest) {
      // O arquivo oficial vem ordenado da data-base mais recente para a mais antiga.
      // Ao encontrar uma data menor mantendo a primeira data como mais recente, encerramos cedo.
      return this.latest === this.firstDate;
    }

    const type = (row[this.indices.type] ?? "").trim();
    const maturity = parseDate(row[this.indices.maturity]);
    const rate = parseNumber(row[this.indices.rate]);
    const puBase = parseNumber(row[this.indices.puBase]);

    if (!type || !maturity || rate === null || puBase === null) return false;

    if (!isComparableType(type)) {
      this.skipped.add(type);
      return false;
    }

    this.quotes.set(`${type}|${maturity}`, { type, maturity, rate, puBase });
    return false;
  }

  finish(options: { source: string; stale: boolean }): TreasurySnapshot {
    if (!this.indices) {
      throw new Error("CSV do Tesouro vazio");
    }
    if (!this.latest) {
      throw new Error("CSV do Tesouro sem data-base válida");
    }

    const ordered = [...this.quotes.values()].sort((a, b) =>
      a.type === b.type ? a.maturity.localeCompare(b.maturity) : a.type.localeCompare(b.type),
    );

    return {
      dataBase: this.latest,
      source: options.source,
      fetchedAt: new Date().toISOString(),
      stale: options.stale,
      quotes: ordered,
      skippedTypes: [...this.skipped].sort(),
    };
  }
}

export function parseTreasuryCsv(
  csv: string,
  options: { source: string; stale: boolean },
): TreasurySnapshot {
  const collector = new TreasuryCollector();
  let start = 0;

  while (start < csv.length) {
    const newline = csv.indexOf("\n", start);
    const end = newline === -1 ? csv.length : newline;
    const line = csv.slice(start, end);
    start = end + 1;
    if (collector.feed(line)) break;
  }

  return collector.finish(options);
}

/**
 * Lê o CSV em streaming e interrompe o download assim que passa da data-base mais recente
 * quando o arquivo vem ordenado do dia mais novo para o mais antigo (~5 KB em vez de ~15 MB).
 */
export async function parseTreasuryCsvStream(
  stream: ReadableStream<Uint8Array>,
  options: { source: string; stale: boolean },
): Promise<TreasurySnapshot> {
  const collector = new TreasuryCollector();
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8");
  let pending = "";
  let stopEarly = false;

  try {
    while (!stopEarly) {
      const { value, done } = await reader.read();
      if (done) break;

      pending += decoder.decode(value, { stream: true });
      let start = 0;

      while (true) {
        const newline = pending.indexOf("\n", start);
        if (newline === -1) break;
        const line = pending.slice(start, newline);
        start = newline + 1;
        if (collector.feed(line)) {
          stopEarly = true;
          break;
        }
      }

      if (start > 0) {
        pending = pending.slice(start);
      }
    }

    if (!stopEarly) {
      pending += decoder.decode();
      if (pending.length > 0) {
        collector.feed(pending);
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }

  return collector.finish(options);
}

export function isComparableType(type: string): boolean {
  return type === "Tesouro Selic" || type === "Tesouro Prefixado" || type === "Tesouro IPCA+";
}

function parseHeader(headerLine: string): ColumnIndices {
  const header = parseFields(headerLine).map((column) => column.trim());
  for (const column of REQUIRED_COLUMNS) {
    if (!header.includes(column)) {
      throw new Error(`CSV do Tesouro sem a coluna "${column}"`);
    }
  }

  const index = Object.fromEntries(header.map((column, position) => [column, position]));
  return {
    type: index["Tipo Titulo"] ?? -1,
    maturity: index["Data Vencimento"] ?? -1,
    dataBase: index["Data Base"] ?? -1,
    rate: index["Taxa Venda Manha"] ?? -1,
    puBase: index["PU Base Manha"] ?? -1,
  };
}

function parseFields(line: string): string[] {
  return line.includes('"') ? splitQuotedLine(line) : line.split(";");
}

/** Divide uma linha CSV por ';', respeitando campos entre aspas. */
function splitQuotedLine(line: string): string[] {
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
