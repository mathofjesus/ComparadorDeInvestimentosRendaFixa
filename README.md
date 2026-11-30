# Comparador de Investimentos em Renda Fixa

Aplicação web para comparar o valor líquido de CDB, LCI/LCA e títulos do Tesouro Direto no
mesmo prazo. As taxas dos títulos públicos vêm do arquivo diário oficial do Tesouro Nacional;
CDI, Selic, IPCA e as taxas de CDB/LCI são informados por quem usa a aplicação.

> Projeção estimada. Não é recomendação de investimento.

## Fonte dos dados

O conjunto [Taxas dos Títulos Ofertados pelo Tesouro Direto](https://dados.gov.br/dados/conjuntos-dados/taxas-dos-titulos-ofertados-pelo-tesouro-direto1)
publica um CSV diário com preços e taxas de compra e venda. A aplicação baixa o arquivo no
servidor, usa a `Data Base` mais recente e mantém o resultado em cache por 6 horas.

O arquivo tem cerca de 14 MB e histórico desde 2002. Ele **não** traz CDI, Selic, IPCA nem
taxas de CDB/LCI/LCA.

## Requisitos

- Node.js 20 ou superior
- npm

## Como rodar

```bash
npm install
npm run dev
```

Acesse `http://localhost:3000`. Para usar outra porta: `PORT=8080 npm run dev`.

```bash
npm run build   # compila TypeScript para dist/
npm start       # sobe o servidor já compilado
npm test        # compila e roda os testes com node:test
```

`npm run dev` compila e sobe o servidor observando `dist/`. Depois de alterar o código-fonte,
rode `npm run build` (ou deixe `npx tsc --watch` em outro terminal) para o servidor recarregar.

### Variáveis de ambiente

| Variável | Efeito |
| --- | --- |
| `PORT` | Porta HTTP (padrão `3000`) |
| `HOST` | Endereço de escuta (padrão `0.0.0.0`) |
| `TREASURY_CSV_URL` | Substitui a URL do CSV oficial |
| `TREASURY_CSV_PATH` | Lê um CSV local em vez de baixar; útil sem internet e em testes manuais |

## Como o cálculo funciona

- Prazo e capitalização em **dias corridos**, com taxa anual composta por `dias / 365`. A
  convenção brasileira de 252 dias úteis é aproximada por essa proporção, sem calendário de
  feriados.
- **CDB:** taxa efetiva = CDI × percentual do CDI; IR regressivo sobre o rendimento.
- **LCI/LCA:** mesma taxa efetiva, sem IR.
- **Tesouro Selic:** Selic informada + spread da taxa de venda do CSV.
- **Tesouro Prefixado:** taxa de venda do CSV.
- **Tesouro IPCA+:** taxa real do CSV combinada com o IPCA informado pelo efeito Fisher.
- **IR:** 22,5% até 180 dias, 20% até 360, 17,5% até 720 e 15% acima disso.
- **IOF:** tabela regressiva sobre o rendimento em resgates com menos de 30 dias.
- Títulos com cupom semestral, amortização (`Renda+`, `Educa+`) ou indexados ao IGP-M ficam
  fora da projeção, porque uma única taxa anual não representa o fluxo de caixa.
- Títulos que vencem antes do prazo informado também ficam fora.
- Para cada indexador do Tesouro, o ranking mostra o vencimento com maior valor líquido.

Limitações: a projeção mantém a taxa constante, não modela oscilação de mercado, custódia da
B3 nem venda antecipada. A tabela regressiva de IR do Tesouro é aplicada como na renda fixa
privada.

## Estrutura

```
src/
  lib/calc.ts       cálculos, tributação e ranking (funções puras)
  lib/treasury.ts   download, cache e leitura do CSV oficial
  server.ts         API HTTP e arquivos estáticos
  web/app.ts        código do navegador (compilado para /app.js)
  test/             testes com node:test
public/
  index.html        página da aplicação
  styles.css        estilos
```

Endpoints:

- `GET /api/market` — data-base, cotações e tipos excluídos.
- `POST /api/compare` — recebe valor, prazo, percentuais e premissas; devolve o ranking.

## Licença dos dados

As taxas do Tesouro Direto são publicadas sob a Open Data Commons Open Database License
(ODbL).
