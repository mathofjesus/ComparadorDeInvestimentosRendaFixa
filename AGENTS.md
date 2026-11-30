# Repository instructions

TypeScript web app (Node HTTP server, no framework) that compares CDB, LCI/LCA and Tesouro Direto.

## Commands

- `npm install` — only dev dependencies are `typescript` and `@types/node`.
- `npm run build` — compile `src/` to `dist/` (not committed).
- `npm run dev` — build, then run `dist/server.js` with `node --watch` on port 3000. Source edits need another `npm run build` (or `npx tsc --watch`) to restart the server.
- `npm test` — builds and runs `dist/test/*.test.js` with `node:test`; tests never hit the network.
- `npm run typecheck` — `tsc --noEmit`.

## Architecture

- `src/lib/calc.ts` — pure calculation, IR/IOF, ranking and tie handling.
- `src/lib/treasury.ts` — downloads and parses the official daily CSV, memory + `.cache/` disk cache (6 h TTL).
- `src/server.ts` — JSON API plus static files from `public/`. `/app.js` is aliased to `dist/web/app.js`; there is no bundler.
- `src/web/app.ts` — browser code, no framework, uses DOM APIs.
- `src/test/` — calculation and CSV-parser tests with inline fixtures.

## Data rules that are easy to get wrong

- The CSV is ~14 MB of history. Use the latest `Data Base` only, and never fetch it from the browser.
- CSV format: `;` separator, decimal comma, `dd/mm/aaaa` dates. Columns used: `Tipo Titulo`, `Data Vencimento`, `Data Base`, `Taxa Venda Manha`, `PU Base Manha`.
- `Taxa Venda Manha` is the investor's purchase rate. Tesouro Selic is quoted as a spread over Selic; IPCA+ as a real rate.
- The CSV has no CDI, Selic, IPCA or CDB/LCI rates; those are user inputs (`MarketAssumptions`).
- Excluded from projections: semiannual-coupon, Renda+, Educa+ and IGP-M titles, plus titles maturing before the chosen horizon. Keep this behavior if touching the ranking.
- Ranking keeps the best maturity per Tesouro indexer. Ties must stay explicit (`winners`, `tie`).
- IR: 22.5% / 20% / 17.5% / 15% by days; LCI/LCA are IR-exempt but still pay IOF under 30 days.
- Conventions: annual rates compounded over calendar days (`days / 365`, approximating the 252-business-day convention without a holiday calendar), money rounded to cents.

## Environment

- `TREASURY_CSV_PATH` — read a local CSV instead of downloading (offline dev).
- `TREASURY_CSV_URL` — override the dataset URL.
- `PORT`, `HOST` — server bind (default `3000`, `0.0.0.0`).

## UI

- `public/index.html` + `public/styles.css`; copy is pt-BR.
- Keep the quote's `Data Base` and the "projection, not a recommendation" caveat visible.
