---
status: accepted
date: 2026-12-04
---

# Tarefa de deploy: o pipeline local relata a execução ao Braid

Spec #249; primeiro ticket #250 (a tarefa, a chave e a rota do estado). Os tickets seguintes acrescentam o relator no
pipeline, o log por deslocamento, a limpeza dos logs e as telas de detalhe (web e Android).

## Contexto

O deploy roda no computador de casa (o pipeline local: testes, build, APK, extensão e o `braid-deploy` da VPS) e só se
acompanha por um painel em `127.0.0.1:4747`. Quem está longe do computador não vê se o deploy da `origin/main` está
rodando, em que etapa está nem por que falhou. O computador de casa não abre porta, então só ele pode procurar o Braid.

## Decisão

1. **A execução do pipeline é uma tarefa de agente do tipo `deploy`**, uma por execução. Fica **fora da agenda** e **sem
   situação** (ADR 0021 e 0023): o deploy não pede revisão, e terminado cai em Finalizadas; rodando, aparece na gaveta de
   execução (não é passo nem execução agendada, então `KINDS_OUTSIDE_EXECUTION_DRAWER` não o lista). Nasce no projeto
   padrão do dono (`diario`), como a tarefa de chat. Entra nos conjuntos fechados: `AGENT_KINDS` e `OFF_AGENDA_KINDS` da
   API, os dois checks e o índice da agenda de `tasks` (migration `0007_tarefa_de_deploy`), `AgentRequestKind` e
   `KINDS_WITHOUT_SITUATION` dos contratos, o web e o Android.
2. **Quem relata é o pipeline, com uma chave de dispositivo própria** (ADR 0029): a permissão `deploy:report`, ao lado de
   `transcription:work`, que só vale nas rotas `/api/deploy-report/*`. O gateway do auth guarda o prefixo de cada
   permissão e recusa (403) a chave que pede o prefixo de outra, conferindo o caminho que a API vai receber (com `..`
   resolvido). A chave é de um dispositivo do dono: a tarefa nasce no nome dele. A rota de deploy tem teto de corpo
   próprio no gateway (64 KiB). A chave de deploy não lê nem altera tarefas, nem reserva transcrição.
3. **O estado da execução é o instantâneo inteiro, em `PUT /api/deploy-report/runs/:runId`**, um *upsert* pela identidade
   que o pipeline dá à execução (por dono). A primeira chamada cria a tarefa "Deploy braid DD/MM/YYYY HH:MM:SS" (o início
   da execução em `America/Sao_Paulo`, montado pela API, fixo depois); as seguintes substituem o estado, então reenviar é
   seguro. Duas execuções do mesmo commit, com identidades diferentes, são duas tarefas. O instantâneo guarda commit,
   mensagem, disparo (`timer` ou `manual`), início, fim, status, conclusão e as sessões com as etapas (estado, se é leve,
   tempos, nota e o tamanho do log em disco). A linha fica em `deploy_runs`, na mesma migration que o tipo novo.
4. **O status da tarefa é o do pipeline** (`running`, `completed`, `failed`, `interrupted`) e só caminha pela tabela de
   transições da ADR 0023: a execução que terminou não volta a rodar por um instantâneo atrasado. Etapa leve (APK,
   extensão) que falha chega como `warning` e não derruba o deploy. Nenhum outro status de agente é usado.
5. **Fora da lista de pedidos.** O deploy não é pedido ao agente: `GET /api/requests` e a leitura e o cancelamento de um
   pedido o ignoram (404), como o passo. O MCP não o oferece no filtro de tipo da agenda (a rota o recusa com 400, como
   `save_content`), mas `list_tracked_tasks` o devolve, e a descrição da ferramenta diz isso para o agente responder "o
   deploy passou?".
   O usuário também não a edita nem a apaga: como toda tarefa de agente, `PATCH /api/tasks/:taskId` a recusa (400) e
   `DELETE /api/tasks/:taskId` não a encontra (404). Só o pipeline muda a tarefa, pelo relato.
6. **Vocabulário.** "Sessão de deploy" é o grupo do pipeline e não é a **Sessão** do glossário; "Etapa de deploy" não é o
   **Passo**. A tela mantém "sessões" e "etapas".

## Ainda por vir (outros tickets da spec)

O pedaço de log por deslocamento em bytes, com 409 para buraco e a regra de só aceitar o instantâneo final com o log
completo; os tetos de 1 MiB por etapa e 8 MiB por execução; o apagamento do texto aos 30 dias; o status `interrupted`
quando a API fica 10 minutos sem relato; o relator no pipeline; e os detalhes web e Android. O instantâneo já traz o
tamanho do log de cada etapa (`logBytes`) para a regra do fim.

## Alternativas rejeitadas

- **Reaproveitar `request` ou `cron`**: o primeiro aparece na lista de pedidos e pede revisão, o segundo é sempre
  Contínuas e fica na agenda; o deploy precisa de um tipo próprio, sem situação e na gaveta de execução.
- **Uma operação por transição de etapa**: o instantâneo tem uma dúzia de etapas, e substituir o estado inteiro torna o
  reenvio seguro sem ordem entre as chamadas.
- **A chave de transcrição ganhar a rota de deploy**: uma chave vazada do computador de casa abriria as duas coisas.
  Uma permissão por serviço mantém cada chave com o menor alcance.

## Consequências

- Uma migration reconstrói `tasks` (os seis índices voltam junto) e `device_keys` do auth (a `0002_chave_de_deploy`,
  `AUTH_SCHEMA_VERSION` 11). As tarefas e chaves existentes não mudam.
- A chave do pipeline é emitida no banco de cada ambiente (`pnpm --filter @repo/auth run device-key issue --email EMAIL
  --permission deploy:report`) e não é compartilhada entre ambientes; em produção fica no 1Password.
- A API de produção reinicia no meio do `braid-deploy`: o relator precisa repetir por alguns minutos (ticket do
  relator), e a tarefa só vira `completed` depois do relato final do próprio deploy.
