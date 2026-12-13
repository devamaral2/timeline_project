# 08: Android: lista, detalhe e conversa

**What to build:** O Android repete cada ticket de web (mesmo PR ou PR vinculado, AGENTS.md "Paridade web ↔ mobile"):
o status Aguardando resposta (01), abrir o chat no turno (03), a lista (04), o detalhe (05), a conversa de leitura (06) e a
situação no detalhe da execução (07: Para revisar, Reservadas e Revisadas no seletor).

**Blocked by:** o ticket de web correspondente

**Status:** todo

**Leia antes:** `.agents/skills/kotlin-android/SKILL.md`; `apps/mobile/.../ui/threads/` (`ThreadsScreen.kt`,
`ThreadDetailScreen.kt`) e `ui/agentruns/` (`AgentRunDetailScreen.kt`, `AgentRunStatusIcons.kt`).

- [ ] O status `awaiting_user` no modelo do Android, publicado junto com o 01 (antes de a API mandar o valor), e a regra
      de nome e ícone copiada linha a linha do web, com teste de modelo.
- [ ] Lista: sem cabeçalho grande, Em andamento, glifo de situação com menu, balão da conversa.
- [ ] Detalhe: seletor de situação no lugar dos botões, Informações, execuções enxutas com o link do turno.
- [ ] Testes de ViewModel e de contrato (`pnpm --filter @repo/mobile run test`) verdes.
- [ ] Uma linha por tela em `docs/mobile-parity.md`.
