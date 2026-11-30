import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  compareInvestments,
  compound,
  incomeTaxRate,
  iofRate,
  netFixedIncome,
  treasuryAnnualRate,
  type MarketAssumptions,
  type TreasuryQuote,
} from "../lib/calc.js";

const assumptions: MarketAssumptions = { cdi: 0.149, selic: 0.15, ipca: 0.045 };

function quote(type: string, rate: number, maturity = "2031-03-01"): TreasuryQuote {
  return { type, rate, maturity, puBase: 1000 };
}

describe("tributação", () => {
  it("aplica IOF somente antes de 30 dias", () => {
    assert.equal(iofRate(1), 0.96);
    assert.equal(iofRate(29), 0.03);
    assert.equal(iofRate(30), 0);
    assert.equal(iofRate(400), 0);
  });

  it("respeita os limites da tabela regressiva de IR", () => {
    assert.equal(incomeTaxRate(180), 0.225);
    assert.equal(incomeTaxRate(181), 0.2);
    assert.equal(incomeTaxRate(360), 0.2);
    assert.equal(incomeTaxRate(361), 0.175);
    assert.equal(incomeTaxRate(720), 0.175);
    assert.equal(incomeTaxRate(721), 0.15);
  });
});

describe("capitalização", () => {
  it("usa dias corridos sobre 365", () => {
    assert.equal(compound(1000, 0.1, 365), 1100);
    assert.ok(Math.abs(compound(1000, 0.1, 730) - 1210) < 1e-9);
  });

  it("desconta IR sobre o rendimento", () => {
    const result = netFixedIncome(1000, 0.1, 365);
    assert.equal(result.gross, 1100);
    assert.equal(result.tax, 17.5);
    assert.equal(result.iof, 0);
    assert.equal(result.net, 1082.5);
  });

  it("isenta LCI/LCA de IR", () => {
    const result = netFixedIncome(1000, 0.1, 365, true);
    assert.equal(result.tax, 0);
    assert.equal(result.net, 1100);
  });

  it("cobra IOF e IR em resgate de 10 dias", () => {
    const result = netFixedIncome(1000, 0.1, 10);
    const earnings = result.gross - 1000;
    assert.ok(Math.abs(result.iof - earnings * 0.66) < 1e-9);
    assert.ok(Math.abs(result.tax - earnings * 0.225) < 1e-9);
  });
});

describe("taxa dos títulos do Tesouro", () => {
  it("soma o spread ao Selic", () => {
    const result = treasuryAnnualRate(quote("Tesouro Selic", 0.07), assumptions);
    assert.deepEqual(result, { rate: 0.1507 });
  });

  it("usa a taxa prefixada diretamente", () => {
    const result = treasuryAnnualRate(quote("Tesouro Prefixado", 13.85), assumptions);
    assert.ok("rate" in result);
    assert.ok(Math.abs(result.rate - 0.1385) < 1e-12);
  });

  it("combina IPCA e taxa real pelo efeito Fisher", () => {
    const result = treasuryAnnualRate(quote("Tesouro IPCA+", 7.09), assumptions);
    assert.ok("rate" in result);
    assert.ok(Math.abs(result.rate - (1.045 * 1.0709 - 1)) < 1e-12);
  });

  it("exclui títulos com cupom, amortização ou IGP-M", () => {
    assert.ok("reason" in treasuryAnnualRate(quote("Tesouro IPCA+ com Juros Semestrais", 7.11), assumptions));
    assert.ok("reason" in treasuryAnnualRate(quote("Tesouro Renda+ Aposentadoria Extra", 7.07), assumptions));
    assert.ok("reason" in treasuryAnnualRate(quote("Tesouro IGPM+ com Juros Semestrais", 7.75), assumptions));
  });
});

describe("comparação", () => {
  const base = {
    amount: 1000,
    days: 365,
    cdbPercentOfCdi: 1.1,
    lciPercentOfCdi: 0.95,
    assumptions,
  };

  it("coloca a LCI isenta à frente quando as taxas são próximas", () => {
    const result = compareInvestments({
      ...base,
      treasury: [quote("Tesouro Prefixado", 13.85)],
    });
    assert.equal(result.results[0]?.label, "LCI/LCA");
    assert.equal(result.results[0]?.net, 1141.55);
    assert.equal(result.winners.length, 1);
  });

  it("marca empate quando os valores líquidos são iguais", () => {
    const result = compareInvestments({
      ...base,
      cdbPercentOfCdi: 0,
      lciPercentOfCdi: 0,
      treasury: [],
    });
    assert.equal(result.winners.length, 2);
    assert.equal(result.results[0]?.rank, 1);
    assert.equal(result.results[1]?.rank, 1);
    assert.ok(result.results.every((item) => item.tie));
  });

  it("lista os títulos do Tesouro excluídos com o motivo", () => {
    const result = compareInvestments({
      ...base,
      treasury: [quote("Tesouro Renda+ Aposentadoria Extra", 7.07)],
    });
    assert.equal(result.results.length, 2);
    assert.equal(result.treasurySkipped.length, 1);
    assert.equal(result.treasurySkipped[0]?.label, "Tesouro Renda+ Aposentadoria Extra");
  });

  it("mantém só o melhor vencimento de cada indexador", () => {
    const result = compareInvestments({
      ...base,
      asOf: "2026-01-01",
      treasury: [
        quote("Tesouro Selic", 0.04, "2027-03-01"),
        quote("Tesouro Selic", 0.12, "2031-03-01"),
        quote("Tesouro Prefixado", 13.85, "2029-01-01"),
      ],
    });
    const selic = result.results.filter((item) => item.label.startsWith("Tesouro Selic"));
    assert.equal(selic.length, 1);
    assert.match(selic[0]?.detail ?? "", /0,12%/);
    assert.match(selic[0]?.detail ?? "", /melhor entre 2 vencimentos/);
  });

  it("descarta título que vence antes do prazo informado", () => {
    const result = compareInvestments({
      ...base,
      asOf: "2026-11-27",
      days: 730,
      treasury: [quote("Tesouro Prefixado", 13.85, "2027-03-01")],
    });
    assert.equal(result.results.length, 2);
    assert.deepEqual(result.treasurySkipped, [
      { label: "Tesouro Prefixado 2027", reason: "vence antes do prazo informado" },
    ]);
  });
});
