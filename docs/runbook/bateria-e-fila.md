# Bateria de entrega, fila de testes e teto de memória

Como testar nesta máquina sem travá-la e sem entregar nada sem teste. O porquê está no
[ADR 0088](../adr/0088-bateria-obrigatoria-e-fila-de-testes.md) e no
[ADR 0099](../adr/0099-memoria-reservada-por-tarefa-e-servidores-de-dev-que-param-sozinhos.md).

## Enquanto trabalha

```bash
pnpm test:related apps/web/src/lib/x.ts packages/domain/src/y.ts   # os unitários que importam esses arquivos
pnpm test:related:integration apps/api/src/z.ts                    # o mesmo, na integração
pnpm typecheck
pnpm --filter @repo/mobile run test --tests '*NomeDaClasse*'        # Android, uma classe
pnpm run test:e2e:ai test/e2e/agenda.e2e.spec.ts                    # um arquivo do e2e
node --test scripts/worktree/hosts.test.mjs                         # o teste de um script
```

`No test files found` (código 1) quer dizer que nenhum teste daquela suíte importa o arquivo: confira o caminho e tente a outra.

O pedido termina aqui, com o aviso de que a bateria falta. Ela roda uma vez, no final.

## No final

Quando o trabalho da conversa está fechado e vai sair por push ou PR:

```bash
pnpm gate            # roda tudo, em 8 a 13 minutos sem fila: rode em segundo plano
pnpm gate --check    # só responde se o conteúdo atual já passou
pnpm gate --fresh    # roda de novo o que já tinha passado
```

| Grupo | Etapas |
| --- | --- |
| 1 | `biome`, `typecheck` e `agentes` (`agents:validate`) |
| 2 | `build` |
| 3 | `fixtures` (as do mobile, para a desatualizada aparecer logo) |
| 4 | `unit`, `e2e`, `integration`, `e2e-dev` (a varredura de páginas no `next dev`), `desktop` (C++ e Qt), `mobile` (ktlint, lint e testes) e `scripts` (todo `*.test.mjs` e `*.test.sh`) |

As etapas de um grupo rodam juntas, e a primeira falha derruba as outras. As suítes esperam vaga na fila, menos `scripts`, que é
leve. No grupo 4 a integração e o e2e usam os `dist/` do grupo 2 (`BRAID_DIST_READY=1`) em vez de compilar de novo: um apagaria o
que o outro está lendo. Os testes que chamam modelos pagos
(`vitest.eval.workspace.ts`) ficam de fora: rodam a pedido.

- **`desktop`:** usa o CMake e o Qt 6 da máquina ou, sem eles, um container Ubuntu 24.04 com os pacotes do
  `apps/desktop/bin/setup-mint`. A primeira vez monta a imagem (uns 3 minutos, 1,9 GB) e compila tudo (outros 3); depois,
  com o cache de compilação comum às worktrees (`~/.cache/braid/desktop-ccache`), leva menos de 1 minuto. Só ela:
  `bash scripts/gate/slot.sh --memory 6144 bash scripts/gate/desktop.sh -R nome_do_teste`. Sem Docker e sem Qt, a bateria recusa a branch
  que mexe em `apps/desktop` e avisa nas demais.
- **O que o comprovante cobre:** o conteúdo exato da pasta, inclusive arquivo novo ainda fora do git. Commitar, refazer o
  commit ou mudar a mensagem não o invalida. Editar, trazer a `main` ou deixar um arquivo de fora do commit, sim.
- **Interrompida**, a próxima chamada retoma do que faltava, se nada mudou.
- **"Os arquivos mudaram durante a bateria":** houve uma edição no meio ou uma etapa regravou um arquivo do git. O caso
  comum são as fixtures do mobile (`scripts/mobile/generate-fixtures.ts`): commite as novas e rode de novo.
- **Onde ficam:** `.git/braid-gate/<árvore>/` do clone principal, com os logs e, se o e2e falhar, o rastro. Saem depois de
  7 dias.

O `git push` de uma branch confere o comprovante do commit (`scripts/gate/pre-push.sh`, copiado para a pasta de hooks do
clone, que vale para todas as worktrees). O hook é instalado no provisionamento da worktree e a cada `pnpm gate`; à mão,
`node scripts/gate/install-hook.mjs`. Só passam sem comprovante apagar branch remota e empurrar tag.

**Branch anterior à bateria** (sem `scripts/gate`) também é recusada. Traga a `main` e rode `pnpm gate`. Enquanto a `main`
não tem a bateria, traga a `feat/agente-b` (PR 419).

Claude Code e OpenCode recusam os comandos que pulariam o hook, `git push --no-verify` e a troca de `core.hooksPath`
(`.claude/hooks/block-destructive.sh` e `.opencode/plugins/bateria`).

## A fila

`scripts/gate/slot.sh` segura uma vaga enquanto a tarefa roda. Os scripts `test:*`, `typecheck` e `build` da raiz e os do
`@repo/mobile` já passam por ela, e o pipeline local também. O comando chamado direto (`vitest`, `playwright`, `turbo`,
`./gradlew`) não passa; para um que não tem script, `bash scripts/gate/slot.sh <comando>`.

| Vagas | Quantas | Quem usa |
| --- | --- | --- |
| Pesadas | uma a cada 4 núcleos e a cada 12 GB (3 nesta máquina) | suítes inteiras, build, Gradle; o e2e ocupa 2 |
| Rápidas | 2 | `test:related` e `typecheck` |

Cada tarefa também reserva a memória que costuma usar no pico. A pesada só começa se couber: memória livre, menos o que as
outras reservaram e ainda não ocuparam, menos a dela, com 3 GB de sobra. A rápida reserva e não espera. Depois de 10 minutos
sem memória, a pesada começa assim que nenhuma outra pesada estiver rodando.

`[fila] ... aguardando` é a espera normal, com o motivo e um aviso por minuto. A vaga e a reserva são soltas quando a tarefa
termina, mesmo morta à força: não há trava velha para apagar.

Tarefa nova que passa do padrão declara no comando: `slot.sh --slots 2 --memory 6144 <comando>`. O padrão é 1 vaga e 4096 MB,
ou 1536 MB na rápida.

| Variável | Para quê |
| --- | --- |
| `BRAID_HEAVY_SLOTS`, `BRAID_QUICK_SLOTS` | quantas vagas |
| `BRAID_SLOT_MIN_FREE_MB` | memória que precisa sobrar (3072) |
| `BRAID_GATE_WORKERS` | workers do vitest na bateria (4) |
| `BRAID_E2E_WORKERS` | workers do e2e (um a cada 4 núcleos, até 4) |

## Os servidores de dev

O app de uma worktree ocupa de 1,4 a 2 GB. Ele para sozinho depois de 30 minutos sem conexão no web e no auth, e aba aberta
conta como uso. O fim do `.agents/runtime/dev.log` diz quando foi isso. `pnpm app:open` sobe de novo em uns 16 segundos.

- **Parar já:** `pnpm worktree:stop-dev`. Os testes que estiverem rodando na mesma worktree continuam.
- **Outro prazo:** `BRAID_DEV_IDLE_MIN=120 pnpm app:open`; com `0`, nunca para.
- **Com o serviço do transcritor ligado** (`apps/transcriber`), o app não para sozinho: ele consulta o auth de cada worktree a
  cada 30 segundos, e isso conta como uso. Use o `stop-dev`.
- **Teto:** 4 GB por app (`BRAID_DEV_MEMORY`). Passando dele, o app cai, e o `dev.log` termina sem aviso.

## Os tetos de memória

```bash
pnpm agents:limit install     # uma vez por máquina
pnpm agents:limit status
pnpm agents:limit uninstall
```

Limita a 55% da memória (`BRAID_AGENTS_MEMORY` muda) os agentes do T3 Code somados, com tudo o que eles iniciam, e a 25%
(`BRAID_DEV_SLICE_MEMORY`) os servidores de dev de todas as worktrees somados, que ficam fora do primeiro. O T3 Code
já tem um teto próprio, de memória total menos 4 GB, que não deixa lugar para o navegador e o resto; vale o menor dos dois.
Passando do teto, o núcleo encerra o maior processo do grupo, e a conversa continua. Vale na hora, também para os agentes já
abertos.

Container do Docker fica fora desse teto. Quem compila ou testa num deles à mão põe o limite no comando:
`bash scripts/gate/slot.sh docker run --memory 6g --cpus 4 ...`.

Um teste que morre com `Killed` ou código 137 bateu no teto: veja `pnpm agents:limit status` e pare os servidores de dev das
worktrees que ninguém está usando (`pnpm worktree:stop-dev`).
