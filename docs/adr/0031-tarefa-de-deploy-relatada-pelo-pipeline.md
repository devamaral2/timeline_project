---
status: accepted
date: 2026-12-04
---

# Tarefa de deploy: o pipeline local relata a execução ao Braid

Spec #249, entregue em oito tickets (#250 a #257): a tarefa, a chave e a rota do estado; o relator no pipeline; o log por
deslocamento; o ciclo de vida e a limpeza dos logs; e o detalhe do deploy no web e no Android.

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

## O log da etapa (ticket #253)

7. **Deslocamento em bytes do arquivo.** O relator manda o log da etapa em pedaços
   (`PUT /api/deploy-report/runs/:runId/steps/:stepId/log`, corpo `{ offset, bytes, text }`). `offset` e `bytes` contam bytes
   do ARQUIVO de log do pipeline, o mesmo espaço do `logBytes` do instantâneo; `text` é o que saiu do computador, já sem
   segredos, então o tamanho dele não é `bytes` (a redação troca `bdk_...` por `***`). A API guarda por etapa quantos bytes
   do arquivo recebeu (`received`) e só anexa quando `offset` é esse número; o pedaço repetido (`offset` menor) é
   ignorado e responde `{ size }`; o buraco (`offset` maior) responde 409 com `{ size }`, e o relator reenvia dali. Execução
   ou etapa que ainda não existem respondem 404 (o instantâneo vem antes). O texto de um pedaço vai até 64 KiB e o corpo até
   512 KiB, com limite próprio no gateway (bytes ESC viram 6 em JSON); o NUL sai do texto guardado.
8. **Tetos.** 1 MiB de texto guardado por etapa e 8 MiB por execução: passando, o começo (os primeiros pedaços, até 64 KiB)
   e o último pedaço ficam, os do meio mais antigos saem e a etapa fica marcada como cortada; o `received` segue contando o
   arquivo inteiro, para o instantâneo final não travar. Com a execução no teto, cada etapa ainda guarda ao menos 128 KiB
   (`floorBytes`). Por isso o teto de 8 MiB é aproximado: a etapa que passou do teto guarda no mínimo `floorBytes` e as
   etapas anteriores não são podadas, então a soma pode passar de 8 MiB por esse mínimo vezes o número de etapas.
9. **O instantâneo final espera o log.** `completed` e `failed` só entram quando a API recebeu, de cada etapa, ao menos o
   `logBytes` que o instantâneo declara (409 antes); `interrupted` não espera, porque o pipeline que morreu não completa o
   que faltou. O relator só manda o instantâneo final depois de o log inteiro subir e declara o tamanho do arquivo de cada
   etapa (de uma etapa cujo log foi desistido, declara só o que chegou).
10. **Leitura.** `GET /api/tasks/:taskId/deploy/steps/:stepId/log?offset=N` devolve os pedaços que começam em `N` ou depois
    (cada um com a hora de chegada), `nextOffset` (de onde continuar), `cut` e `running`. O leitor e o escritor são
    conexões diferentes: um anexo pode cair entre a leitura do tamanho recebido e a dos pedaços, então só entram os
    pedaços que começam antes do tamanho lido, e `nextOffset` é de fato onde o cliente continua (nenhum pedaço chega duas
    vezes). Só o dono lê (a resposta de quem
    não é dono é a da leitura de tarefa) e o visitante com o link da agenda não alcança a rota.

## O ciclo de vida (ticket #255)

11. **Execução parada vira interrompida.** Uma execução `running` sem nenhum relato (instantâneo, batimento ou pedaço de log:
    o sinal é `deploy_runs.updated_at`) por 10 minutos (`DEPLOY_STALE_AFTER_MS`) passa a `interrupted`: a tarefa fecha (fim =
    hora do último relato, sem situação) e o instantâneo guardado é reescrito (`interruptedSnapshot`): status e fim, as etapas
    que rodavam viram `stopped`, as que não rodaram ficam como estão, e o `logBytes` de cada etapa passa ao tamanho de log
    que a API recebeu. É isso que faz a tela parar: ela só deixa de reler a execução quando o instantâneo não é mais
    `running`, e o painel de log só quando o deslocamento alcança o `logBytes`.
12. **A interrompida é final.** Relato tardio (instantâneo que não seja `interrupted`, ou pedaço de log) responde **410** e não
    muda nada; o `interrupted` repetido responde 200 sem sobrescrever a reescrita. O relator trata o 410 como definitivo:
    desliga o relato daquela execução na hora, sem repetir por 10 minutos (404 e 409 repetem; 400 e 413 descartam; 401 e 403
    desligam). O pipeline que voltar abre uma nova execução, com outra identidade.
13. **Retenção.** 30 dias (`DEPLOY_LOG_RETENTION_MS`) depois do fim da execução o texto dos logs (`deploy_log_chunks`) é
    apagado; a tarefa, o instantâneo, as etapas, os tempos e o tamanho recebido ficam, e `deploy_runs.logs_removed_at` marca
    a limpeza. A leitura do log passa a trazer `removed: true` nas etapas que tinham texto, e o web diz "Log removido".
14. **Quem varre.** `SweepDeployRunsUseCase` (relógio injetado) roda no processo da API, a cada minuto
    (`DeploySweeper`, parado antes do worker de jobs no shutdown). A primeira varredura espera um intervalo depois de a API
    subir, e não roda na hora: com a API fora por mais que os 10 minutos, uma execução viva ainda não reenviou o relato, e
    varrer ao subir a interromperia. A escrita acontece por varredura, para a lista e a gaveta de execução refletirem;
    nenhuma leitura grava.

## A interrupção, a chave local e a redação (revisão do PR #258)

15. **O pipeline relata `interrupted`.** `SIGTERM` e `SIGINT` (o `systemctl stop`, o desligamento, o Ctrl-C) fecham a
    execução como `interrupted` (`reportInterruptions`, em `scripts/pipeline/run.mjs`): a etapa que rodava vira `stopped`, o
    relator esvazia o que falta (até o prazo de 5 minutos, nunca além) e só então o processo sai com o próprio sinal; um
    segundo sinal sai na hora. A API aceita esse instantâneo sem esperar o log (decisão 9) e o repetido segue 200.
16. **As etapas que não rodaram ficam `pending`**, na tela "na fila", tanto na execução interrompida pelo pipeline quanto na
    varrida pela API. Não viram `skipped`: foi a interrupção que decidiu que não rodariam, não o pipeline. `skipped` fica
    para o que uma falha deixou sem rodar.
17. **A interrompida não é retomada.** O pipeline que volta depois de um 410 não retoma aquela execução: o relato dela fica
    desligado até o fim (decisão 12), e a execução seguinte abre uma tarefa nova. O custo é que o resto daquele deploy não
    aparece no Braid; o painel local segue mostrando tudo.
18. **A chave local é exceção à regra do segredo só no 1Password**, como a do transcritor (ADR 0029). A chave `bdk_...` de
    `.agents/runtime/deploy-key.json` (`pnpm worktree:deploy-key`, `scripts/worktree/deploy-key.sh`, modo `0600`, fora do
    git) é emitida no banco local do checkout, descartável, e não serve em produção; lá a chave vem do 1Password.
19. **A redação é limitada.** O relator troca por `***` a chave do dispositivo, o token do 1Password, qualquer `bdk_...`,
    `Bearer <token>` e os valores de segredo que o 1Password carregou. Não cobre um segredo arbitrário que um comando
    imprima: as etapas rodam sem o 1Password e sem a chave do relato, então não deveriam conhecê-lo, mas o log local e o
    enviado trazem o que a etapa escreveu.

## As telas

O detalhe do deploy no web e no Android lê o instantâneo (`GET /api/tasks/:taskId/deploy`) e o log da etapa por
deslocamento (decisão 10). O painel de log mostra as cores do terminal, a hora de chegada, "Ao vivo" e o seguir do fim, e
"Log removido" depois da retenção. O Android porta as regras puras do web (`deploy-log-model`), conferidas contra uma
fixture gerada da função TypeScript.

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
- A API de produção reinicia no meio do `braid-deploy`: o relator repete por até 10 minutos, e a tarefa só vira
  `completed` depois do relato final do próprio deploy.
