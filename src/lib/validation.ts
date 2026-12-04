import type { ComparisonInput, MarketAssumptions } from "./calc.js";

export class InputValidationError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function parseComparisonInput(value: unknown): Omit<ComparisonInput, "treasury"> {
  if (typeof value !== "object" || value === null) {
    throw new InputValidationError(400, "Corpo da requisição inválido");
  }
  const body = value as Record<string, unknown>;
  const assumptions = body.assumptions as Partial<MarketAssumptions> | undefined;
  if (typeof assumptions !== "object" || assumptions === null) {
    throw new InputValidationError(400, "Informe as premissas de CDI, Selic e IPCA");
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
    throw new InputValidationError(400, `Valor inválido para ${name}`);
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
