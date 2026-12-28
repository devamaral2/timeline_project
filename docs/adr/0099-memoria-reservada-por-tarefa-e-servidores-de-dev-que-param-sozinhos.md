---
status: accepted
date: 2026-12-27
---

# Cada tarefa reserva a memória que vai usar, e servidor de dev sem uso para sozinho

Completa o [ADR 0088](0088-bateria-obrigatoria-e-fila-de-testes.md). O uso está em
[`docs/runbook/bateria-e-fila.md`](../runbook/bateria-e-fila.md).

## Contexto

Em 27/12/2026 a máquina de 39 GB voltou ao limite com 6 threads abertas. A conta do ADR 0088 (dez tarefas em 7,5 GB) media
só testes. Ficavam de fora:

- **Os servidores de dev.** Cada worktree sobe o app ao nascer, com 1,4 a 2 GB, e nada o parava. Alguns rodavam fora do teto
  dos agentes.
- **A fila só olhava a memória na largada.** Uma tarefa que acabou de entrar ainda não ocupou nada, então a seguinte contava
  com a mesma memória livre. A rápida não contava em lugar nenhum, e um `typecheck` sem cache chega a 3,4 GB.

A bateria também ficou lenta. Pela mediana de 54 registros: e2e 491 s, unitários 174 s, integração 140 s, desktop 99 s,
scripts 94 s, em quatro grupos um depois do outro. O e2e rodava com 1 worker, porque a bateria define `CI=true`.

## Decisão

1. **A tarefa declara a memória de pico, e a fila a reserva.** A pesada entra se couber no que está livre menos o que as
   outras ainda vão usar (a reserva delas menos o que os processos já ocupam), com uma sobra. "Livre" é o menor entre a
   máquina e o teto dos agentes. A rápida reserva e não espera: é o ciclo de trabalho do agente.
2. **O e2e roda com 4 workers e ocupa 2 das 3 vagas.** Ele usa uns 8 núcleos assim; dois ao mesmo tempo estourariam os 16 e
   dariam falha por tempo.
3. **A bateria põe todas as suítes no mesmo grupo:** o que é rápido (biome, typecheck, agentes), o `build` sozinho (grava os
   `dist/` que o typecheck também grava e o e2e lê), as fixtures do mobile, e todas as suítes juntas, limitadas pela fila, menos a dos scripts, que é
   leve. No último ninguém compila: a integração regravaria os `dist/` com o e2e a lê-los. O pipeline local continua
   com os grupos dele.
4. **O servidor de dev para depois de 30 minutos sem conexão** nas portas do web e do auth. Aba aberta conta como uso.
5. **Os servidores têm slice próprio, com teto** de 4 GB por app e 25% da memória somados. O teto dos agentes desce de 66%
   para 55%, porque os servidores saíram dele.
6. **Parar o app não derruba o teste da mesma worktree.** O `stop-dev` reconhecia o `next dev` do e2e e o esbuild do vitest
   como sendo do app.
7. **A bateria roda uma vez, no final**, quando o trabalho sai por push ou PR, e não ao fim de cada pedido (dono do repo,
   27/12/2026). Até lá, só os testes dos arquivos envolvidos. O `pre-push` continua cobrando o comprovante. Isso troca o
   "todo trabalho termina com `pnpm gate`" do ADR 0088: com quatro baterias ao mesmo tempo, uma etapa chegou a esperar 9
   minutos por vaga.

8. **O e2e roda sobre o web compilado**, e não mais no `next dev`, que compilava cada tela no primeiro acesso, no meio do
   teste. Sozinho, foi de 3,4 para 2,1 minutos. O cookie `secure` não pede exceção: o Playwright o manda por HTTP a
   `localhost`. A versão compilada não emite os avisos do React que o `pages-sweep` pega no console;
   por isso a bateria o repete no `next dev` (`e2e-dev`, `BRAID_E2E_WEB=dev`). O que se ganha é testar a CSP e os cookies de produção.

## Alternativas rejeitadas

- **Unitários com 8 workers.** 150 s em vez dos 175 s da mediana, ocupando duas vagas e 7 GB: atrasaria as outras etapas.

- **Quatro vagas pesadas.** Falta CPU, não vaga: um e2e com 4 workers usa sozinho metade dos núcleos.
- **Parar o app quando não há agente na pasta.** O T3 Code deixa processos de agente vivos depois do turno, e o app nunca
  pararia.
- **Medir a tarefa em vez de declarar.** A medida só existe depois que a tarefa já entrou.

## Consequências

- Quem volta a uma worktree parada espera o app subir de novo: 16 s com `pnpm app:open`.
- A fila lê a reserva de quem usa esta versão do `slot.sh`. A worktree com a versão antiga divide as vagas, mas não aparece na
  conta da memória até receber a `main`.
- O que a tarefa usa fora da própria árvore de processos (Docker, daemon do Gradle) conta duas vezes, como usado e como
  reservado. O erro é para o lado seguro.
