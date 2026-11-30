import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { isComparableType, parseTreasuryCsv } from "../lib/treasury.js";

const CSV = `\uFEFFTipo Titulo;Data Vencimento;Data Base;Taxa Compra Manha;Taxa Venda Manha;PU Compra Manha;PU Venda Manha;PU Base Manha
Tesouro Selic;01/03/2031;27/11/2026;0,11;0,12;20299,92;20280,90;20280,90
Tesouro Prefixado;01/01/2029;27/11/2026;13,73;13,85;766,05;763,98;763,98
Tesouro IPCA+ com Juros Semestrais;15/08/2060;27/11/2026;6,99;7,11;4286,92;4220,06;4220,06
Tesouro Selic;01/03/2029;28/11/2026;0,05;0,06;20370,49;20355,49;20355,49
Tesouro IPCA+;15/05/2045;28/11/2026;6,97;7,09;1.389,02;1.359,91;1.359,91
Tesouro IPCA+ com Juros Semestrais;15/08/2060;28/11/2026;6,99;7,11;4286,92;4220,06;4220,06
`;

describe("CSV do Tesouro", () => {
  it("usa a data-base mais recente e converte números e datas", () => {
    const snapshot = parseTreasuryCsv(CSV, { source: "teste", stale: false });
    assert.equal(snapshot.dataBase, "2026-11-28");
    assert.deepEqual(
      snapshot.quotes.map((quote) => [quote.type, quote.maturity, quote.rate, quote.puBase]),
      [
        ["Tesouro IPCA+", "2045-05-15", 7.09, 1359.91],
        ["Tesouro Selic", "2029-03-01", 0.06, 20355.49],
      ],
    );
    assert.deepEqual(snapshot.skippedTypes, ["Tesouro IPCA+ com Juros Semestrais"]);
  });

  it("falha quando falta uma coluna obrigatória", () => {
    assert.throws(
      () => parseTreasuryCsv("Tipo Titulo;Data Base\nTesouro Selic;27/11/2026", {
        source: "teste",
        stale: false,
      }),
      /Data Vencimento/,
    );
  });

  it("classifica apenas os indexadores suportados como comparáveis", () => {
    assert.equal(isComparableType("Tesouro Selic"), true);
    assert.equal(isComparableType("Tesouro Prefixado"), true);
    assert.equal(isComparableType("Tesouro IPCA+"), true);
    assert.equal(isComparableType("Tesouro Educa+"), false);
  });
});
