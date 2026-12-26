---
status: accepted
date: 2026-12-12
---

# Dois bancos SQLite e dois processos: o domínio em `app.db`, os agentes em `agents.db`

> Nota ([ADR 0058](./0058-api-e-worker-em-dois-containers.md)): o item 3 mudou: os dois processos continuam na mesma imagem e no mesmo pod, agora um por container, sem `scripts/supervisor`; um que cai não derruba o outro. A [ADR 0071](./0071-api-e-worker-em-dois-pods.md) os põe em dois pods (o volume `ReadWriteOnce` é por nó, e o k3s tem um só).

Estende a [ADR 0024](./0024-api-em-sqlite-sem-orm.md) (a API em SQLite, com SQL à mão) e emenda a
[ADR 0038](./0038-worker-em-segundo-processo-sob-supervisor.md) (o worker como segundo processo): o que ficou na API ali
(as varreduras) mudou de processo, e o cancelamento deixou de depender do lease.

## Contexto

Pela ADR 0013 a IA vivia no mesmo banco da agenda: pedidos, passos, entradas e a fila `jobs` eram tarefas e tabelas do
`api.sqlite`, e a API rodava o trabalho de IA no próprio processo. O Hermes (um agente de terceiros) e três pipelines de LLM
(JEV por passos, modo modelo, edição por IA) davam ao produto quatro jeitos de executar IA, cada um com o próprio rastro.
A spec #346 pede um runtime único de agentes, que possa ser testado e substituído sem tocar nos dados do produto, e um
processo que rode o trabalho de fundo fora do HTTP.

## Decisão

1. **Dois arquivos SQLite no mesmo volume, que nunca se juntam em SQL.**
   - `app.db` é o `api.sqlite` de sempre (`API_DATABASE_PATH`, `packages/domain`): usuários da agenda, tarefas de pessoa,
     artefatos, projetos, relações. O nome do arquivo não muda.
   - `agents.db` (`AGENTS_DATABASE_PATH`, padrão `.data/agents.sqlite`, `packages/agents`): os agentes, as execuções
     (`agent_runs`), o log de atualizações de cada uma, os jobs, as conversas, o log por fluxo de bytes e os agendamentos.
   Quem junta os dois é a API, em dois acessos independentes (`GetAgentRunUseCase`: a execução e, por `created_by_run_id`,
   o que ela criou no `app.db`). Não há `ATTACH`, chave estrangeira nem transação entre eles.
2. **Um pacote por banco, e a API nunca carrega o pi.** `@repo/agents/store` (o repositório do `agents.db`) é CommonJS e
   não importa o pi (os pacotes do pi são ESM e só entram por `await import()`, no worker). `apps/api` só importa esse
   subcaminho; `test/arquitetura` impõe a fronteira. Como o vitest resolve do código-fonte e esconde erro de módulo, a
   aceitação de cada mudança de pacote inclui um teste de fumaça do que o build gera (`node dist/...`).
3. **Dois processos, um container, uma imagem.** A ADR 0038 continua valendo no resto: `apps/api` (HTTP) e `apps/worker`
   (o trabalho de IA e as varreduras) rodam sob `scripts/supervisor`, que migra `app.db` e depois `agents.db` uma vez,
   antes de subir os dois, e cai inteiro se um deles cair. **Nenhum fluxo de IA roda dentro da API**: ela cria e lê
   execuções, o worker as roda. O worker abre os dois bancos; a API abre os dois também.
4. **O que o agente escreve em `app.db` é idempotente e leva a procedência.** O fencing (a ficha do lease) só protege o
   `agents.db`: um worker que perdeu o lease não consegue mais gravar o log nem fechar o job, mas pode ainda chegar ao
   `app.db`. Por isso toda tarefa e todo artefato que um agente grava levam `created_by_run_id` e `idempotency_key =
   sha256(runId:toolCallId)` (a migration 0019 do `app.db`): repetir a mesma chamada de ferramenta devolve a linha que já
   existe. O fim de um lote no domínio e o registro dele na execução não são uma transação (não há como); o que fecha a
   janela é a repetição idempotente.
5. **Os fluxos relatados de fora vão primeiro à execução.** Quando um fluxo grava no `app.db` e também registra uma
   execução (conteúdo guardado, transcrição, geração de alimento), a ordem é: abrir a execução (idempotente por
   `external_key`), gravar no `app.db` com `created_by_run_id` e depois fechar a execução. Uma queda no meio deixa uma
   execução órfã `running`, que uma varredura do worker fecha como falha ou interrompida (exceção: o alimento enfileira
   depois do commit, porque o handler termina `skipped` quando o artefato ainda não está gravado). Ver a
   [ADR 0043](./0043-execucoes-relatadas-e-agendamento-no-agents-db.md).
6. **As varreduras de ciclo de vida moram no worker, no contexto `agents`.** A de deploy, a do chat local, a das tarefas
   agendadas, a do conteúdo guardado e a da geração de alimento são features do worker (`reported-runs/`, `scheduled-tasks/`)
   sobre o `agents.db`. O contexto `domain` do worker continua como esqueleto, sem feature, até existir um job determinístico
   de verdade. Isso emenda a seção "O que ficou na API" da ADR 0038 (a varredura do chat local e a das tarefas agendadas
   não ficam mais na API) e o exemplo dela (a varredura de deploy não é mais um job de `domain`).
7. **O cancelamento entre processos não espera o lease.** A API grava `cancel_requested` no job e o worker o vê numa
   consulta própria, a cada `WORKER_AGENTS_CANCEL_POLL_MS` (2 s por padrão), seja qual for o lease (60 s). Isso troca o
   item 6 da ADR 0038 ("um terço do lease, 20 s"). A API lê o mesmo valor para dizer a espera de pior caso (`maxLatencyMs`)
   e os dois processos precisam rodar com ele igual, o que acontece no mesmo container. Uma execução na fila cancela na hora.
8. **Cada migration nova do `agents.db` é de uma fatia só por vez**: os números são sequenciais e não há como mesclar duas.
   Hoje o `agents.db` tem as migrations 0000 (agentes, execuções, atualizações, jobs) e 0001 (fase, conversa, chave externa e
   meta nas execuções; conversas; log por fluxo; agendamentos).

## Alternativas rejeitadas

- **Um banco só, com as tabelas dos agentes ao lado das da agenda.** É o que a ADR 0013 fazia. Misturaria o ritmo de escrita
  do log de uma execução (centenas de linhas por turno) com o da agenda, tornaria o worker dono de tabelas do produto e
  impediria trocar o runtime sem uma migration do domínio.
- **`ATTACH` do `agents.db` no `app.db` para ler e gravar nos dois numa transação.** Daria atomicidade, mas amarraria os
  dois arquivos (o backup, as migrations e o rollback passariam a ser de um par) e traria o SQL de um para o outro.
- **Um segundo container ou pod para o worker.** Os dois arquivos moram num volume `ReadWriteOnce`: um segundo pod no mesmo
  volume não é possível sem trocar o armazenamento. A ADR 0038 já tinha descartado isso.
- **Cancelar pelo batimento do lease.** Deixava a espera em 20 s com o lease padrão e tornava o lease um botão de latência.

## Consequências

- O backup passa a levar dois arquivos: `ops/production/backup.sh` copia o `agents.sqlite` junto do `api.sqlite`, do
  próprio pod ou, com o container fora, pelo volume. Os dois são cópias consistentes de SQLite, mas **não do mesmo
  instante**: restaurar um sem o outro deixa execuções que apontam para tarefas que não existem, ou o contrário.
- Voltar a imagem anterior (rollback) é seguro para o `agents.db` (a migration 0001 só acrescenta), mas uma migration do
  `app.db` que apaga linhas não se desfaz: a API recusa um arquivo vindo de um build mais novo. Ver a migration 0020 em
  `docs/runbook/agent-runs.md`.
- A criação por qualquer rota de IA responde 503 quando a API sobe sem `agents.db`; o container sempre o tem.
- Cada fluxo de produto que antes era uma transação única no `app.db` (tarefa de agente mais passos mais job) vira vários
  passos idempotentes entre os dois arquivos; os testes de queda no meio (`test/agent-runs/`) são a prova de que repetir
  converge.
- O `pnpm dev` e o `pnpm worktree:new` migram os dois bancos antes de subir, e o worker faz parte dos servidores de
  desenvolvimento.
