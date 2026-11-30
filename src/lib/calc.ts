export interface MarketAssumptions {
  /** Taxa CDI anual, em decimal (0.149 = 14,9% a.a.). */
  cdi: number;
  /** Taxa Selic anual, em decimal. */
  selic: number;
  /** Expectativa de IPCA anual, em decimal. */
  ipca: number;
}

export interface TreasuryQuote {
  type: string;
  /** Data de vencimento no formato ISO (AAAA-MM-DD). */
  maturity: string;
  /** Taxa de compra do investidor (coluna "Taxa Venda Manha"), em % a.a. */
  rate: number;
  /** PU base do dia, em reais. */
  puBase: number;
}

export interface FixedIncomeResult {
  id: string;
  label: string;
  product: "CDB" | "LCI/LCA" | "Tesouro Direto";
  detail: string;
  annualRate: number;
  gross: number;
  tax: number;
  iof: number;
  net: number;
  rank: number;
  isWinner: boolean;
  tie: boolean;
}

export interface ComparisonInput {
  amount: number;
  days: number;
  cdbPercentOfCdi: number;
  lciPercentOfCdi: number;
  assumptions: MarketAssumptions;
  treasury: TreasuryQuote[];
  /** Data-base das cotações (AAAA-MM-DD); usada para descartar títulos que vencem antes do prazo. */
  asOf?: string;
}

export interface Comparison {
  amount: number;
  days: number;
  results: FixedIncomeResult[];
  winners: FixedIncomeResult[];
  treasurySkipped: Array<{ label: string; reason: string }>;
}

/**
 * IOF sobre o rendimento em resgates antes de 30 dias corridos.
 * Fonte: tabela regressiva da Receita Federal (Decreto 6.306/2007).
 */
const IOF_TABLE = [
  0.96, 0.93, 0.9, 0.86, 0.83, 0.8, 0.76, 0.73, 0.7, 0.66, 0.63, 0.6, 0.56,
  0.53, 0.5, 0.46, 0.43, 0.4, 0.36, 0.33, 0.3, 0.26, 0.23, 0.2, 0.16, 0.13,
  0.1, 0.06, 0.03,
];

export function iofRate(days: number): number {
  if (days >= 30) return 0;
  if (days < 1) return IOF_TABLE[0] ?? 0;
  return IOF_TABLE[Math.ceil(days) - 1] ?? 0;
}

/** Alíquota de IR para renda fixa, conforme prazo em dias corridos. */
export function incomeTaxRate(days: number): number {
  if (days <= 180) return 0.225;
  if (days <= 360) return 0.2;
  if (days <= 720) return 0.175;
  return 0.15;
}

/** Montante bruto com capitalização composta e prazo em dias corridos. */
export function compound(amount: number, annualRate: number, days: number): number {
  return amount * Math.pow(1 + annualRate, days / 365);
}

export interface NetResult {
  gross: number;
  tax: number;
  iof: number;
  net: number;
}

export function netFixedIncome(
  amount: number,
  annualRate: number,
  days: number,
  taxExempt = false,
): NetResult {
  const gross = compound(amount, annualRate, days);
  const earnings = gross - amount;
  const iof = earnings * iofRate(days);
  const tax = taxExempt ? 0 : earnings * incomeTaxRate(days);
  return { gross, tax, iof, net: gross - tax - iof };
}

/**
 * Taxa anual projetada de um título do Tesouro, conforme o indexador.
 * Títulos com cupom semestral ou amortização não são comparáveis por uma
 * única taxa anual e ficam de fora.
 */
export function treasuryAnnualRate(
  quote: TreasuryQuote,
  assumptions: MarketAssumptions,
): { rate: number } | { reason: string } {
  const quoted = quote.rate / 100;

  if (quote.type === "Tesouro Selic") {
    return { rate: assumptions.selic + quoted };
  }
  if (quote.type === "Tesouro Prefixado") {
    return { rate: quoted };
  }
  if (quote.type === "Tesouro IPCA+") {
    // Fisher: (1 + nominal) = (1 + real) * (1 + inflação)
    return { rate: (1 + assumptions.ipca) * (1 + quoted) - 1 };
  }
  if (quote.type.includes("Juros Semestrais") || quote.type.includes("Renda+") || quote.type.includes("Educa+")) {
    return { reason: "tem cupom ou amortização; a taxa única não representa o fluxo de caixa" };
  }
  if (quote.type.includes("IGPM+")) {
    return { reason: "indexado ao IGP-M, que não faz parte das premissas" };
  }
  return { reason: "indexador não suportado" };
}

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

export function compareInvestments(input: ComparisonInput): Comparison {
  const { amount, days, assumptions } = input;
  const results: FixedIncomeResult[] = [];
  const skipped = new Map<string, { label: string; reason: string }>();
  const asOf = input.asOf ?? new Date().toISOString().slice(0, 10);
  const horizon = addDays(asOf, days);

  const skip = (label: string, reason: string): void => {
    skipped.set(`${label}|${reason}`, { label, reason });
  };

  const cdbRate = assumptions.cdi * input.cdbPercentOfCdi;
  const cdb = netFixedIncome(amount, cdbRate, days);
  results.push({
    id: "cdb",
    label: "CDB",
    product: "CDB",
    detail: `${formatPercent(input.cdbPercentOfCdi * 100)} do CDI`,
    annualRate: cdbRate,
    ...cdb,
    rank: 0,
    isWinner: false,
    tie: false,
  });

  const lciRate = assumptions.cdi * input.lciPercentOfCdi;
  const lci = netFixedIncome(amount, lciRate, days, true);
  results.push({
    id: "lci",
    label: "LCI/LCA",
    product: "LCI/LCA",
    detail: `${formatPercent(input.lciPercentOfCdi * 100)} do CDI, isenta de IR`,
    annualRate: lciRate,
    ...lci,
    rank: 0,
    isWinner: false,
    tie: false,
  });

  const treasuryResults = new Map<string, { result: FixedIncomeResult; maturities: number }>();

  for (const quote of input.treasury) {
    const label = `${quote.type} ${quote.maturity.slice(0, 4)}`;

    if (quote.maturity < horizon) {
      skip(label, "vence antes do prazo informado");
      continue;
    }

    const rate = treasuryAnnualRate(quote, assumptions);
    if ("reason" in rate) {
      skip(quote.type, rate.reason);
      continue;
    }

    const net = netFixedIncome(amount, rate.rate, days);
    const result: FixedIncomeResult = {
      id: `tesouro-${quote.type}-${quote.maturity}`,
      label,
      product: "Tesouro Direto",
      detail: describeTreasury(quote),
      annualRate: rate.rate,
      ...net,
      rank: 0,
      isWinner: false,
      tie: false,
    };

    const existing = treasuryResults.get(quote.type);
    const maturities = (existing?.maturities ?? 0) + 1;
    if (!existing || result.net > existing.result.net) {
      treasuryResults.set(quote.type, { result, maturities });
    } else {
      existing.maturities = maturities;
    }
  }

  for (const { result, maturities } of treasuryResults.values()) {
    if (maturities > 1) {
      result.detail += ` · melhor entre ${maturities} vencimentos`;
    }
    results.push(result);
  }

  const ordered = [...results].sort((a, b) => b.net - a.net);

  for (const result of ordered) {
    result.gross = roundMoney(result.gross);
    result.tax = roundMoney(result.tax);
    result.iof = roundMoney(result.iof);
    result.net = roundMoney(result.net);
  }

  const best = ordered[0]?.net ?? 0;
  const winners = ordered.filter((result) => result.net === best);
  const isTie = winners.length > 1;

  let currentRank = 0;
  let previousNet = Number.NaN;
  ordered.forEach((result, index) => {
    if (index === 0 || result.net !== previousNet) currentRank = index + 1;
    result.rank = currentRank;
    result.isWinner = result.net === best;
    result.tie = isTie && result.isWinner;
    previousNet = result.net;
  });

  return {
    amount,
    days,
    results: ordered,
    winners,
    treasurySkipped: [...skipped.values()],
  };
}

function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function describeTreasury(quote: TreasuryQuote): string {
  const maturity = quote.maturity.split("-").reverse().join("/");
  if (quote.type === "Tesouro Selic") {
    return `Selic + ${formatPercent(quote.rate)} a.a. · vence ${maturity}`;
  }
  if (quote.type === "Tesouro IPCA+") {
    return `IPCA + ${formatPercent(quote.rate)} a.a. · vence ${maturity}`;
  }
  return `${formatPercent(quote.rate)} a.a. · vence ${maturity}`;
}

function formatPercent(value: number): string {
  return `${value.toLocaleString("pt-BR", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  })}%`;
}
