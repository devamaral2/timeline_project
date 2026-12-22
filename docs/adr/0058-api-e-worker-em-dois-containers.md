---
status: superseded by 0071
date: 2026-12-21
---

# API e worker em dois containers do mesmo pod, da mesma imagem, com as migrations num initContainer

> Substituída pela [ADR 0071](./0071-api-e-worker-em-dois-pods.md): a API e o worker passam a ser dois pods (dois Deployments), com as migrations ainda só no `initContainer` da API. O que esta ADR diz de uma imagem, do `initContainer`, do arquivo de vida do worker e do encerramento continua valendo.

Substitui, na [ADR 0038](./0038-worker-em-segundo-processo-sob-supervisor.md), os itens 3 (os dois processos no mesmo
container, sob `scripts/supervisor`) e 5 (fail-fast: um cai, o pod reinicia inteiro), e o item 3 da
[ADR 0039](./0039-dois-bancos-e-dois-processos.md) no mesmo ponto. O resto das duas continua valendo.

## Contexto

Dentro de um container só, a API e o worker recebiam o mesmo ambiente: cada processo tinha os segredos do outro, e não
havia onde montar um segredo para um só. A spec #430 (segredos por serviço) precisa dessa fronteira antes de dar a cada
serviço o próprio contrato. De quebra, o supervisor fazia um worker caído derrubar a API.

## Decisão

1. **Um pod, três containers, uma imagem** (`apps/api/Dockerfile`, `ops/production/apps.template.yaml`): o
   `initContainer` `migrate` (`node scripts/db/migrate.cjs`), o `api` (o `CMD` da imagem) e o `worker` (a mesma imagem,
   outro comando). Os bancos continuam no volume `ReadWriteOnce` de um pod só, com `Recreate` (ADR 0024). Duas imagens
   não dariam nada em troca: qualquer mudança no pod recria os três containers, então não há deploy independente a
   ganhar, e viria um quinto serviço para construir, reconhecer por mudança (`service-changes.sh`) e voltar.
2. **As migrations rodam uma vez por subida do pod**, `app.db` e depois `agents.db`, antes dos dois. Se falham, nenhum
   sobe (`Init:CrashLoopBackOff`). Um container que reinicia sozinho não migra: só abre o arquivo já migrado.
3. **Cada um reinicia por conta própria.** A API tem a sonda TCP de sempre. O worker não escuta porta: cada rodada
   completa do laço de jobs reescreve um arquivo (`WORKER_ALIVE_FILE`), e as sondas `exec` do container falham quando
   ele tem mais de um minuto. Isso pega o laço parado, não só o processo morto.
4. **O Service `api` tem `publishNotReadyAddresses: true`.** Um pod só é "pronto" com todos os containers prontos; sem
   isto um worker caído tiraria a API do ar. O `rollout status` continua exigindo os dois, e o `deploy-release.sh` diz
   qual não ficou pronto.
5. **Contratos de variáveis separados** no carregador: `api-runtime` e `worker-runtime`, cada um só com o que o código
   daquele processo lê. O que não é segredo (caminhos, URLs internas, `AGENT_FILES_DIR=/data/agent-files`) vem do
   manifesto e vence o padrão do carregador.
6. **Nada do pod da API, do web, do auth, do mcp, do ai-memory e do túnel fala com o Kubernetes**: todos com
   `automountServiceAccountToken: false`. Só o controlador dos boxes recebe credencial. Os containers não dividem o
   namespace de processos. (A [ADR 0069](./0069-identidade-do-worker-em-producao.md) muda só o necessário: o pod da API
   projeta no worker a credencial própria do auth, e o auth lê o JWKS público do cluster com um token projetado só no
   contêiner dele; o resto segue sem credencial.)
7. **Encerramento**: o `SIGTERM` chega aos dois; o `exec.mjs` repassa ao filho e sai como ele saiu (código ou sinal). O
   worker devolve à fila o job em andamento. `terminationGracePeriodSeconds: 30`. O supervisor saiu do repositório.

## Os dois containers no mesmo SQLite

É o mesmo caso de antes, dois processos no mesmo arquivo: os containers de um pod dividem o kernel e o sistema de
arquivos (disco local do nó), então o WAL e os bloqueios do SQLite valem entre eles. A diferença é que o número do
processo deixa de ser único (cada container conta os seus): um nome de arquivo temporário não pode sair do PID, e a
gravação das skills e agentes (`@repo/agent-files`) passou a sortear o dela.

## Consequências

- Um worker caído não derruba mais a API: os pedidos de IA ficam na fila até ele voltar, e o pod aparece `1/2`.
- A API pode receber um pedido antes de escutar a porta (o Service não espera a prontidão); a conexão é recusada, como
  quando não havia endereço.
- Qualquer mudança de variável ou de Secret de um container é mudança do pod: os três sobem de novo.
- Os dois ainda recebem o token do 1Password (`onepassword-loader`): a separação é do contrato pedido, não do que o
  token alcança. O passo seguinte da #430 (um Secret por serviço) fecha isso.
- `WORKER_AGENTS_CANCEL_POLL_MS`, se um dia for definido, tem de ser o mesmo nos dois containers.
- Memória: o limite passa de 1280Mi (os dois juntos) para 768Mi na API e 1Gi no worker.
- Voltar para uma release anterior a esta pede `kubectl rollout undo` do Deployment `api` (o manifesto junto); trocar
  só a imagem não serve.

## Alternativas recusadas

- **Dois pods**: o volume é `ReadWriteOnce` e dois pods `Recreate` sobre os mesmos arquivos abririam a janela de um pod
  velho e um novo no banco ao mesmo tempo, além de uma corrida de migrations.
- **Manter o supervisor** em um container: não separa o ambiente, que é o motivo da mudança.
- **Uma porta de saúde no worker**: abriria um servidor HTTP num processo que não atende ninguém; o arquivo basta.
