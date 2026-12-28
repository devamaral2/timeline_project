---
status: accepted
date: 2026-12-23
---

# Nada é entregue sem a bateria inteira, e as tarefas pesadas da máquina passam por uma fila

Todo trabalho sai com `pnpm gate`, uma vez, no final ([ADR 0099](0099-memoria-reservada-por-tarefa-e-servidores-de-dev-que-param-sozinhos.md)): biome, typecheck, build e todos os testes do repositório, sobre o conteúdo exato que
vai ser entregue. O `git push` recusa o que não passou. No meio do trabalho, o agente roda só os testes que a mudança
alcança. Teste, typecheck, build e Gradle entram numa fila comum a todas as worktrees, e os agentes do T3 Code têm um teto
de memória somado. O uso está em [`docs/runbook/bateria-e-fila.md`](../runbook/bateria-e-fila.md).

## Contexto

Vários agentes trabalham ao mesmo tempo numa máquina de 39 GB e 16 núcleos. Em 23/12/2026 ela travou e precisou ser
desligada: foram 244 execuções do Gradle no dia, até 4 ao mesmo tempo, com a memória em 37 GB.

O que cada tarefa pesa, medido com ela sozinha na máquina:

| Tarefa | Memória | CPU | Tempo |
| --- | --- | --- | --- |
| Unitários, um worker por núcleo (como era) | 3,8 GB | 1104 s | 82 s |
| Unitários, 4 workers | 1,8 GB | 709 s | 154 s |
| Só os testes que um arquivo alcança | 0,9 a 1,1 GB | 41 s | 18 a 21 s |
| Typecheck sem cache | 3,4 GB | 232 s | 26 s |
| Typecheck em cache | mínima | mínima | 0,1 s |
| e2e | 5,3 GB | 1203 s | 271 s |
| Testes do Android com os daemons do Gradle e do Kotlin | 5,3 GB, e 4,5 GB continuam ocupados depois | | |
| Testes do Android sem daemon, primeira vez | 3,7 GB e nada depois | | 214 s |
| Os mesmos, em outra worktree com o mesmo código | 0,9 GB | | 14 s |

Três causas se somavam. O vitest abria um worker por núcleo, em cada worktree. O Gradle deixava um daemon grande por
worktree. E a skill de testes mandava rodar a suíte unitária inteira a cada mudança.

Do outro lado, nenhum teste roda no GitHub, e o pipeline local só testa a `main` depois do merge. Um PR verde não provava
que alguém tinha rodado os testes.

## Decisão

1. **A bateria é inteira e não tem exceção por tamanho.** `scripts/gate/battery.mjs` parte dos grupos do pipeline local e
   acrescenta o que ele não roda por PR: os testes de todos os scripts, a validação dos agentes e o mobile sempre. Um teste
   falha se um arquivo de teste do repositório ficar fora de todas as suítes.
2. **O comprovante é do conteúdo, não do commit.** A chave é o hash da árvore do git. Rodar antes de commitar vale para o
   commit que sair dali, e mudar um byte exige outra bateria. Mora no `.git`, comum às worktrees.
3. **O `pre-push` cobra o comprovante, de qualquer branch.** É o ponto por onde todo PR feito nesta máquina passa, com
   qualquer agente. A branch anterior à bateria também é recusada, até receber a `main`: em 24/12/2026 eram 20 das 24
   worktrees, e deixá-las passar deixaria a regra sem efeito.
4. **A fila limita a máquina, não o agente.** São 3 vagas pesadas aqui (uma a cada 4 núcleos e 12 GB) e 2 rápidas, por ordem
   de chegada. A tarefa pesada também espera caber na memória livre ([ADR 0099](0099-memoria-reservada-por-tarefa-e-servidores-de-dev-que-param-sozinhos.md)).
5. **Cada tarefa ficou menor.** Vitest com 4 workers; Gradle sem daemon e com o cache de build comum às worktrees; turbo com
   o cache consertado (o log dele próprio entrava na chave, e o `.env.local` de cada worktree também).
6. **Um teto de memória para os agentes, como rede de segurança.** Quem passa dele perde o maior processo, em geral um
   teste. O computador segue respondendo. Os servidores de dev têm o deles (ADR 0099).

## Alternativas rejeitadas

- **Limitar o número de agentes.** O que pesa é o que o agente roda, não a conversa.
- **Bateria menor para mudança pequena.** Decidir o que é pequeno é justamente onde o erro passa. O cache já encurta o que
  não mudou.
- **`--no-isolate` e `--pool=threads` no vitest.** Sem isolamento, 1287 testes quebram. Com threads não houve ganho e 5
  quebraram.
- **Trocar as ferramentas por outras em Rust.** O biome e o turbo já são. O peso está em executar o código da aplicação, no
  Chromium e no Next, e isso não muda com o executor.
- **Status obrigatório no GitHub.** Fecharia também o push feito fora desta máquina, mas o dono do repo preferiu a trava
  local (24/12/2026).

## Consequências

- Dez tarefas pedidas no mesmo instante, em duas worktrees (quatro suítes unitárias, dois e2e, a integração, o mobile, um
  typecheck sem cache e um `test:related`), usaram no máximo 7,5 GB, com 9,5 núcleos em média, e todas passaram em 8min30s.
  Somando os picos medidos um a um na configuração antiga, seriam uns 35 GB.
- A entrega fica mais lenta: a bateria leva de 8 minutos (com o cache quente) a uns 13, e mais quando há fila.
- O `git push --no-verify` ainda existe para uma pessoa. O Claude Code e o OpenCode, os agentes usados aqui, o bloqueiam,
  assim como a troca de `core.hooksPath`. Num agente novo vale a regra do `AGENTS.md` até ele ganhar o mesmo bloqueio.
- Sessão na nuvem e commit feito pelo site do GitHub não passam pelo hook. O que vier deles precisa da bateria nesta
  máquina antes do merge, e isso é regra, não trava.
- O `apps/desktop` é testado num container Ubuntu 24.04 (a base do Linux Mint 22, o sistema mais antigo que ele aceita) quando
  a máquina não tem CMake e Qt 6. Sem Docker também, a bateria recusa a branch que mexe nele e avisa nas demais.
