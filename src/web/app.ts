interface TreasuryQuote {
  type: string;
  maturity: string;
  rate: number;
  puBase: number;
}

interface MarketResponse {
  dataBase: string;
  fetchedAt: string;
  stale: boolean;
  source: string;
  quotes: TreasuryQuote[];
  skippedTypes: string[];
}

interface ResultItem {
  id: string;
  label: string;
  product: string;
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

interface CompareResponse {
  dataBase: string;
  stale: boolean;
  comparison: {
    amount: number;
    days: number;
    results: ResultItem[];
    winners: ResultItem[];
    treasurySkipped: Array<{ label: string; reason: string }>;
  };
}

const money = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const percent = new Intl.NumberFormat("pt-BR", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const longDate = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "long",
  year: "numeric",
});
const shortDate = new Intl.DateTimeFormat("pt-BR", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

function el<T extends HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Elemento #${id} não encontrado`);
  return element as T;
}

const form = el<HTMLFormElement>("form");
const submitButton = el<HTMLButtonElement>("submit");
const formStatus = el<HTMLParagraphElement>("form-status");
const dataBase = el<HTMLParagraphElement>("data-base");
const selicQuote = el<HTMLParagraphElement>("selic-quote");
const marketStatus = el<HTMLParagraphElement>("market-status");
const resultsSummary = el<HTMLParagraphElement>("results-summary");
const resultsEmpty = el<HTMLParagraphElement>("results-empty");
const ranking = el<HTMLOListElement>("ranking");
const resultsCaveat = el<HTMLParagraphElement>("results-caveat");
const quotesPanel = el<HTMLDetailsElement>("quotes-panel");
const quotesBody = el<HTMLTableSectionElement>("quotes-body");
const quotesNote = el<HTMLParagraphElement>("quotes-note");

let market: MarketResponse | null = null;

function input(id: string): HTMLInputElement {
  return el<HTMLInputElement>(id);
}

function isoDate(iso: string): Date {
  return new Date(`${iso}T12:00:00`);
}

function formatRate(rate: number): string {
  return `${percent.format(rate)}% a.a.`;
}

async function loadMarket(): Promise<void> {
  try {
    const response = await fetch("/api/market");
    if (!response.ok) throw new Error("Não foi possível carregar as cotações");
    market = (await response.json()) as MarketResponse;
    renderMarket(market);
    await runComparison();
  } catch (error) {
    dataBase.textContent = "Indisponível";
    selicQuote.textContent = "—";
    marketStatus.textContent =
      error instanceof Error
        ? `${error.message}. Tente recarregar a página em instantes.`
        : "Não foi possível carregar as cotações do Tesouro.";
  }
}

function renderMarket(snapshot: MarketResponse): void {
  dataBase.textContent = longDate.format(isoDate(snapshot.dataBase));

  const selic = snapshot.quotes.find((quote) => quote.type === "Tesouro Selic");
  if (selic) {
    const year = selic.maturity.slice(0, 4);
    selicQuote.textContent = `Tesouro Selic ${year} · Selic + ${percent.format(selic.rate)}%`;
  } else {
    selicQuote.textContent = "Sem Tesouro Selic na data-base";
  }

  const updated = new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(snapshot.fetchedAt));

  marketStatus.textContent = snapshot.stale
    ? `Sem conexão com o Tesouro. Exibindo o arquivo em cache, consultado em ${updated}.`
    : `Arquivo diário do Tesouro consultado em ${updated}.`;

  quotesBody.replaceChildren();
  for (const quote of snapshot.quotes) {
    const row = document.createElement("tr");
    const cells = [
      quote.type,
      shortDate.format(isoDate(quote.maturity)),
      formatRate(quote.rate),
      money.format(quote.puBase),
    ];
    cells.forEach((value, position) => {
      const cell = document.createElement("td");
      cell.textContent = value;
      if (position > 1) cell.className = "num";
      row.append(cell);
    });
    quotesBody.append(row);
  }

  if (snapshot.skippedTypes.length > 0) {
    quotesNote.textContent = `Fora da projeção por terem cupom, amortização ou indexador não informado: ${snapshot.skippedTypes.join(", ")}.`;
  }
  quotesPanel.hidden = snapshot.quotes.length === 0;
}

function readForm(): {
  amount: number;
  days: number;
  cdbPercentOfCdi: number;
  lciPercentOfCdi: number;
  assumptions: { cdi: number; selic: number; ipca: number };
} {
  return {
    amount: Number(input("amount").value),
    days: Number(input("days").value),
    cdbPercentOfCdi: Number(input("cdb").value),
    lciPercentOfCdi: Number(input("lci").value),
    assumptions: {
      cdi: Number(input("cdi").value),
      selic: Number(input("selic").value),
      ipca: Number(input("ipca").value),
    },
  };
}

async function runComparison(): Promise<void> {
  const payload = readForm();
  if (!Number.isFinite(payload.amount) || payload.amount <= 0 || !Number.isFinite(payload.days) || payload.days < 1) {
    setFormStatus("Informe um valor maior que zero e um prazo em dias.", "error");
    return;
  }

  setBusy(true);
  setFormStatus("Calculando com as taxas da data-base…", "ok");

  try {
    const response = await fetch("/api/compare", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = (await response.json()) as CompareResponse & { error?: string };
    if (!response.ok) throw new Error(body.error ?? "Não foi possível comparar");
    renderComparison(body);
    setFormStatus(`Projeção para ${payload.days} dias, a partir de ${shortDate.format(isoDate(body.dataBase))}.`, "ok");
  } catch (error) {
    setFormStatus(
      error instanceof Error ? error.message : "Não foi possível comparar as opções.",
      "error",
    );
  } finally {
    setBusy(false);
  }
}

function renderComparison(body: CompareResponse): void {
  const { results, winners, treasurySkipped } = body.comparison;
  resultsEmpty.hidden = true;
  ranking.replaceChildren();

  const best = results[0];
  const second = results[1];

  if (winners.length > 1) {
    resultsSummary.textContent = `Empate entre ${winners.map((item) => item.label).join(" e ")}: ${money.format(winners[0]?.net ?? 0)} líquidos.`;
  } else if (best) {
    const difference = second ? best.net - second.net : 0;
    resultsSummary.textContent = second
      ? `${best.label} lidera por ${money.format(difference)} sobre ${second.label}.`
      : `${best.label} é a única opção comparável.`;
  }

  for (const result of results) {
    ranking.append(renderResult(result, best?.net ?? result.net));
  }

  const notes: string[] = [
    "Projeção com taxa constante até o resgate, sem oscilações de mercado, custódia da B3 ou venda antecipada do Tesouro.",
  ];
  if (treasurySkipped.length > 0) {
    notes.push(
      `Fora da comparação: ${treasurySkipped
        .map((item) => `${item.label} (${item.reason})`)
        .join("; ")}.`,
    );
  }
  if (body.stale) {
    notes.push("A cotação exibida veio do cache local, não do arquivo mais recente do Tesouro.");
  }
  resultsCaveat.textContent = notes.join(" ");
  resultsCaveat.hidden = false;
}

function renderResult(result: ResultItem, bestNet: number): HTMLLIElement {
  const item = document.createElement("li");
  item.className = "result";
  if (result.isWinner) item.classList.add("result--winner");

  const rank = document.createElement("span");
  rank.className = "result__rank";
  rank.textContent = String(result.rank);

  const name = document.createElement("span");
  name.className = "result__name";
  name.append(result.label);
  if (result.isWinner) {
    const tag = document.createElement("span");
    tag.className = "result__tag";
    tag.textContent = result.tie ? "empate" : "melhor";
    name.append(tag);
  }
  const detail = document.createElement("span");
  detail.className = "result__detail";
  detail.textContent = result.detail;
  name.append(detail);

  const rate = document.createElement("span");
  rate.className = "result__rate";
  rate.textContent = formatRate(result.annualRate * 100);

  const net = document.createElement("span");
  net.className = "result__net";
  net.textContent = money.format(result.net);

  const bar = document.createElement("span");
  bar.className = "result__bar";
  const fill = document.createElement("span");
  fill.style.width = `${Math.max(2, Math.min(100, (result.net / bestNet) * 100))}%`;
  bar.append(fill);

  item.append(rank, name, rate, net, bar);
  return item;
}

function setBusy(busy: boolean): void {
  submitButton.disabled = busy;
  submitButton.textContent = busy ? "Comparando…" : "Comparar aplicação";
}

function setFormStatus(message: string, kind: "ok" | "error"): void {
  formStatus.textContent = message;
  formStatus.dataset.kind = kind;
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void runComparison();
});

void loadMarket();
