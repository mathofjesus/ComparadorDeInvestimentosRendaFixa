# Comparador de Investimentos em Renda Fixa

Aplicação web TypeScript que compara o valor líquido de CDB, LCI/LCA e títulos do Tesouro Direto no mesmo prazo. Usa o CSV diário oficial do Tesouro Nacional como fonte única de taxas, e permite entrada manual das premissas de CDI, Selic e IPCA.

> Projeção estimada. Não é recomendação de investimento.

## Como usar

```bash
npm install
npm run dev   # dev server (hot reload) em http://localhost:3000
npm run build # compila para /dist
npm start     # sobe o servidor já compilado (porta 3000)
npm test      # roda testes unitários (sem rede)
npm run typecheck  # verifica tipos TypeScript
```

## Como funciona

- **Tesouro Direto** – o CSV diário oficial (`precotaxatesourodireto.csv`) é baixado no servidor, armazenado em cache (6 h) e usado apenas para os títulos comparáveis (Selic, Prefixado, IPCA+).  
- **CDB / LCI / LCA** – o usuário informa o percentual do CDI; o cálculo usa a taxa efetiva = CDI × percentual.  
- **IR e IOF** – regras da Receita Federal (tabela regressiva de IR por dias; IOF regressivo para resgates < 30 dias).  
- **Ranking** – mantém o melhor vencimento por indexador; empates são explicitamente indicados.  
- **Exclusões** – títulos com cupom semestral, amortização ou IGP‑M não são considerados; títulos que vencem antes do prazo informado também são descartados.

## Arquitetura

- `src/lib/calc.ts` – lógica de cálculo, tributação, ranking e tie‑handling (funções puras).  
- `src/lib/treasury.ts` – download, parse e cache (memória + `.cache/` disk).  
- `src/server.ts` – API JSON (`/api/market`, `/api/compare`) + arquivos estáticos (`/app.js`, `index.html`, `styles.css`).  
- `src/web/app.ts` – código do navegador, sem framework, DOM puro.  
- `src/test/` – testes unitários com `node:test`; não fazem chamadas de rede.

## Licença dos dados

As taxas do Tesouro Direto são publicadas sob a **Open Data Commons Open Database License (ODbL)**. O código está sob licença MIT (implícita).

## Estado atual

- 18 testes unitários (100 % de aprovação).  
- Build TypeScript sem erros.  
- Servidor HTTP funciona (porta configurável via `PORT`).  
- Arquivos estáticos, API e UI estão sincronizados.

## Próximos passos (opcional)

- Configurar CI/CD (GitHub Actions) para build automático.  
- Criar Dockerfile para implantação em contêiner.  
- Adicionar documentação de API (OpenAPI/Swagger).  
- Melhorar UI (gráficos, exportação CSV, etc.).

Se precisar de algo além do que está aqui, avise.