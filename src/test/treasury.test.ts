import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { isComparableType, parseTreasuryCsv } from "../lib/treasury.js";
import { parseTreasuryCsvStream } from "../lib/treasury-core.js";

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

  it("lê em streaming e interrompe cedo quando a data-base é decrescente", async () => {
    const encoder = new TextEncoder();
    let cancelled = false;
    let pullCount = 0;

    const chunks = [
      encoder.encode(
        "\uFEFFTipo Titulo;Data Vencimento;Data Base;Taxa Compra Manha;Taxa Venda Manha;PU Compra Manha;PU Venda Manha;PU Base Manha\r\n" +
          "Tesouro Selic;01/03/2031;28/11/2026;0,05;0,06;20370,49;",
      ),
      encoder.encode(
        "20355,49;20355,49\r\n" +
          "Tesouro Prefixado;01/01/2029;28/11/2026;13,73;13,85;766,05;763,98;763,98\r\n" +
          "Tesouro Selic;01/03/2029;27/11/2026;0,05;0,06;20370,49;20355,49;20355,49\r\n",
      ),
      encoder.encode("Tesouro IPCA+;15/05/2045;26/11/2026;6,97;7,09;1389,02;1359,91;1359,91\r\n"),
    ];

    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        const chunk = chunks[pullCount++];
        if (chunk) controller.enqueue(chunk);
        else controller.close();
      },
      cancel() {
        cancelled = true;
      },
    });

    const snapshot = await parseTreasuryCsvStream(stream, { source: "stream", stale: false });
    assert.equal(snapshot.dataBase, "2026-11-28");
    assert.equal(snapshot.quotes.length, 2);
    assert.equal(cancelled, true);
    assert.equal(pullCount, 2);
  });

  it("lê em streaming até o fim quando a data-base é crescente", async () => {
    const encoder = new TextEncoder();
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode(CSV.slice(0, 180)));
        controller.enqueue(encoder.encode(CSV.slice(180)));
        controller.close();
      },
    });

    const snapshot = await parseTreasuryCsvStream(stream, { source: "stream", stale: false });
    assert.equal(snapshot.dataBase, "2026-11-28");
    assert.equal(snapshot.quotes.length, 2);
  });
});
