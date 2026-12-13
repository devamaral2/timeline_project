---
status: accepted
date: 2026-12-04
---

# Tarefa de deploy: o pipeline local relata a execução ao Braid

> Nota ([ADR 0043](./0043-execucoes-relatadas-e-agendamento-no-agents-db.md)): a tarefa de deploy é a execução `deploy` do `agents.db` (`external_key` é o `runId`), lida em `GET /api/agent-runs/:runId/deploy` e na tela de Execuções. O protocolo de relato, a chave `deploy:report` e o log por deslocamento não mudaram; a varredura é do worker. **Correção:** o MCP `list_tracked_tasks` não devolve mais a tarefa de deploy (item 5 abaixo); as rotas `GET /api/tasks/:taskId/deploy*` e `PUT /api/tasks/:taskId/situation` são removidas com a migration 0020.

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
   `save_content`), e `list_tracked_tasks` o devolvia, com a descrição da ferramenta dizendo isso para o agente responder "o
   deploy passou?" (hoje a execução `deploy` está fora das listas de tarefas, e o MCP não tem ferramenta de status de deploy).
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
    **trabalho é cancelado** (as etapas em andamento recebem SIGTERM e nenhuma etapa nova inicia: o `main` para com
    `PipelineInterrupted`, sem marcar o commit como falho nem como implantado), o relator esvazia o que falta por até 30 s
    (`INTERRUPT_DRAIN_MS`, menor que os 5 minutos do esvaziamento de saída) e só então o processo sai com o próprio sinal; um
    segundo sinal sai na hora. O prazo curto cabe no `TimeoutStopSec=60` que o `install.sh` grava na unit: sem ele valeria os
    90 s padrão do systemd, e um esvaziamento de 5 minutos seria cortado pelo SIGKILL. O que não subir nesses 30 s fica
    para a varredura da API, que fecha a execução como interrompida em 10 minutos. A API aceita esse instantâneo sem esperar
    o log (decisão 9) e o repetido segue 200.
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
    enviado trazem o que a etapa escreveu. A redação age só nos campos de texto livre do instantâneo (mensagem do commit,
    conclusão e notas das etapas) e no texto do log, nunca em status, identidades de etapa ou nomes (um segredo igual a
    `running` não pode virar `status: "***"`). Num corte forçado de linha longa o relator lê uma margem de 4 KiB além da janela
    e move o corte para antes (ou depois) de qualquer trecho que a redação trocaria, então uma credencial, ou um `Bearer` e
    o token dele, nunca fica dividida entre dois pedaços. O limite que sobra: uma credencial de linha sem espaço maior que a
    janela mais a margem (cerca de 52 KiB) ainda pode vazar a cauda.

## Endurecimento da revisão do PR #258 (segunda rodada)

20. **O destino exige HTTPS fora de loopback.** A chave vai no primeiro pedido: `http` só vale para `localhost`,
    `*.localhost`, `127.0.0.0/8` e `[::1]`; qualquer outro endereço `http` é recusado na leitura do destino (o relato fica
    desligado, com aviso). O relator também não segue redirecionamento (`redirect: "error"`): um 307/308 reenviaria o corpo
    (mensagem do commit, log) a outro endereço, então ele desliga o relato com um aviso pedindo o endereço final do gateway.
21. **A execução é registrada antes do log.** A API recusa log de execução que nenhum instantâneo criou (404). Se o primeiro
    instantâneo falha e o pipeline termina antes do reenvio, o relator manda primeiro um instantâneo `running` (o estado mais
    novo reaberto) e só depois, com a API confirmando, sobe o log e o instantâneo final; sem isso o final esperaria um log
    que a API não aceita, até o esvaziamento desistir sem tarefa nenhuma. Desistir do registro (400, janela esgotada) encerra
    a espera e o fluxo segue como antes.
22. **Erro de E/S do log não é linha incompleta.** `readChunk` lança quando o arquivo não abre ou não lê; o envio recua com o
    mesmo recuo do restante, mas com orçamento próprio e curto (4 tentativas, cerca de 15 s) em vez da janela de 10 minutos da
    API: um arquivo ilegível não melhora esperando a rede, e esperar mais seguraria o instantâneo final até o esvaziamento
    desistir. Esgotado o orçamento, descarta o log daquela etapa com um aviso e o instantâneo declara só os bytes confirmados.
23. **O instantâneo terminal aceito não é substituído.** Com a tarefa `completed` ou `failed`, um relato posterior (até o de
    mesmo status terminal) responde 200 com a mesma tarefa e não regrava o instantâneo: o detalhe não volta a um estado mais
    velho. O 410 da interrompida segue igual.
24. **Log de execução removida é 410.** Depois da retenção a varredura não revisita a execução, então um pedaço novo (no
    deslocamento atual) de uma execução com `logs_removed_at` responde 410 e nada é guardado nem lido; para o relator o 410
    é definitivo, como o da interrompida. A operação de relato documenta também o 409 (log declarado ainda incompleto: o
    relator manda o que falta e repete).
25. **O teto do log não carrega os pedaços no JavaScript a cada anexo.** `trim` soma `text_bytes` por agregação no SQLite e só
    lê a lista de pedaços quando a etapa passa do teto; a execução comum nunca passa. A soma ainda visita as linhas de
    pedaço da etapa a cada anexo (custo linear, com constante menor). Com a etapa já no teto, cada anexo ainda lê a lista
    (no máximo 1 MiB de texto, algumas centenas de linhas): custo limitado, aceito; guardar o total em `deploy_step_logs`
    exigiria outra migration e fica para quando isso doer.
26. **O esvaziamento fica dentro do lock do pipeline.** O relator termina de subir (até 5 minutos na saída normal, 30 s num
    sinal) antes de o processo sair, então o `flock` do `run.sh` segue tomado nesse tempo. O custo é adiar o próximo deploy
    em até 5 minutos quando a API do Braid está fora (o timer só roda de novo a cada 2 minutos e uma invocação com o lock
    ocupado sai sem fazer nada); o deploy corrente e o commit marcado como implantado não esperam o relato. Separar o relato
    em outro processo, fora do lock, traria um processo órfão e um segundo ciclo de vida para um espelho que nunca deve
    segurar o pipeline: não vale. Se um dia a espera incomodar, o remédio é baixar o `drainMs` de saída.
27. **O 1Password precisa do `pnpm install` do clone.** O carregador usa o SDK do 1Password, que só existe depois do
    `pnpm install --frozen-lockfile` do clone; na primeira execução de um clone novo o `install` roda depois da resolução do
    destino e o relato fica desligado nessa execução, com um aviso que diz isso (`ERR_MODULE_NOT_FOUND`), voltando na
    seguinte. A chave por variável de ambiente não depende do SDK. Para ter relato já na primeira vez, rode
    `pnpm install --frozen-lockfile` no clone antes de ligar o timer.
28. **Limite conhecido: a lista de linhas do log no web não é virtualizada.** O log guardado é limitado (1 MiB por etapa),
    então a lista fica no máximo na casa das dezenas de milhares de linhas; o Android usa `LazyColumn`. Virtualizar o web
    fica para quando um log real pesar na rolagem do celular.

## As telas

O detalhe do deploy no web e no Android lê o instantâneo (`GET /api/tasks/:taskId/deploy`) e o log da etapa por
deslocamento (decisão 10). O painel de log mostra as cores do terminal, a hora de chegada, "Ao vivo" e o seguir do fim, e
"Log removido" depois da retenção. O Android porta as regras puras do web (`deploy-log-model`, `ansi`,
`deploy-run-model`), conferidas contra fixtures geradas das funções TypeScript. A sessão com uma etapa interrompida
(`stopped`, sem etapa falha nem rodando) tem estado próprio e terminal, "interrompida", em vez de "na fila". Um salto no
deslocamento do log é detectado pelos bytes, não pelas linhas visíveis (um prefixo só de escapes também recebe o corte).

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
