# Bateria de entrega, fila de testes e teto de memória

Como testar nesta máquina sem travá-la e sem entregar nada sem teste. O porquê está no
[ADR 0088](../adr/0088-bateria-obrigatoria-e-fila-de-testes.md).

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

## Para entregar

```bash
pnpm gate            # roda tudo, em 8 a 13 minutos sem fila: rode em segundo plano
pnpm gate --check    # só responde se o conteúdo atual já passou
pnpm gate --fresh    # roda de novo o que já tinha passado
```

| Grupo | Etapas |
| --- | --- |
| 1 | `biome`, `typecheck`, `scripts` (todo `*.test.mjs` e `*.test.sh`), `agentes` (`agents:validate`), `mobile` (ktlint, lint e testes) e `desktop` (C++ e Qt) |
| 2 | `unit` e `build` |
| 3 | `integration` |
| 4 | `e2e` |

As etapas de um grupo rodam juntas, e a primeira falha derruba as outras. Os testes que chamam modelos pagos
(`vitest.eval.workspace.ts`) ficam de fora: rodam a pedido.

- **`desktop`:** usa o CMake e o Qt 6 da máquina ou, sem eles, um container Ubuntu 24.04 com os pacotes do
  `apps/desktop/bin/setup-mint`. A primeira vez monta a imagem (uns 3 minutos, 1,9 GB) e compila tudo (outros 3); depois,
  com o cache de compilação comum às worktrees (`~/.cache/braid/desktop-ccache`), leva menos de 1 minuto. Só ela:
  `bash scripts/gate/slot.sh bash scripts/gate/desktop.sh -R nome_do_teste`. Sem Docker e sem Qt, a bateria recusa a branch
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
| Pesadas | uma a cada 4 núcleos e a cada 12 GB (3 nesta máquina) | suítes inteiras, e2e, build, Gradle |
| Rápidas | 2 | `test:related` e `typecheck` |

`[fila] ... aguardando` é a espera normal, com um aviso por minuto. A pesada também espera haver 6 GB livres, por no máximo
10 minutos. A vaga é solta quando a tarefa termina, mesmo morta à força: não há trava velha para apagar.

| Variável | Para quê |
| --- | --- |
| `BRAID_HEAVY_SLOTS`, `BRAID_QUICK_SLOTS` | quantas vagas |
| `BRAID_SLOT_MIN_FREE_MB` | memória livre exigida (6144) |
| `BRAID_GATE_WORKERS` | workers do vitest na bateria (4) |

## O teto de memória dos agentes

```bash
pnpm agents:limit install     # uma vez por máquina
pnpm agents:limit status
pnpm agents:limit uninstall
```

Limita a 66% da memória (`BRAID_AGENTS_MEMORY` muda) os agentes do T3 Code somados, com tudo o que eles iniciam. O T3 Code
já tem um teto próprio, de memória total menos 4 GB, que não deixa lugar para o navegador e o resto; vale o menor dos dois.
Passando do teto, o núcleo encerra o maior processo do grupo, e a conversa continua. Vale na hora, também para os agentes já
abertos.

Container do Docker fica fora desse teto. Quem compila ou testa num deles à mão põe o limite no comando:
`bash scripts/gate/slot.sh docker run --memory 6g --cpus 4 ...`.

Um teste que morre com `Killed` ou código 137 bateu no teto: veja `pnpm agents:limit status` e pare os servidores de dev das
worktrees que ninguém está usando (`pnpm worktree:stop-dev`).
