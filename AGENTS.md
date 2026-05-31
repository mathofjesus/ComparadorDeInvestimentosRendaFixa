# ComparadorDeInvestimentosRendaFixa

Java CLI — compara CDB vs LCI/LCA vs Tesouro Selic.

## Repo facts

- **Single file** `ComparadorInvestimentos.java` — no build tool, no packages, no tests.
- **Compile**: `javac ComparadorInvestimentos.java`
- **Run**: `java ComparadorInvestimentos`
- **Market data constants** (lines 12-13): update `CDI_ANUAL` and `SELIC_ANUAL` periodically.
- **Recommendation bug**: tie between CDB and LCI falls through to Tesouro Selic (line 49 `else`). Both `>` checks must be true for CDB/LCI to win.
- **Known limitations**: `double` (not `BigDecimal`), no IOF, no regressive IR on Tesouro (uses mesma tabela do CDB).

## Skills

- `brainstorming` — antes de refatorar ou adicionar funcionalidades
- `writing-plans` — planejar refatoração (BigDecimal, IOF, separação em classes)
- `tdd` — red-green-refactor para lógica financeira
- `systematic-debugging` / `diagnose` — para bugs (ex: recomendação errada em empate)
- `verification-before-completion` — verificar antes de concluir
