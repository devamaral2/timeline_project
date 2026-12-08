# Usar o Hermes de produção numa worktree

A worktree manda o pedido ao Hermes da VPS, e as ferramentas `mcp__braid__*` desse pedido voltam, pela tailnet, ao MCP
da própria worktree. Decisão: [ADR 0033](../adr/0033-hermes-de-producao-atende-o-desenvolvimento.md).

```text
API da worktree ──túnel SSH 127.0.0.1:18642──→ VPS 127.0.0.1:8642 ──port-forward──→ pod do Hermes
pod do Hermes ──Tailscale──→ MCP da worktree (100.x.y.z:<MCP_PORT>) ──→ API e SQLite da worktree
```

A resposta e o rastro voltam pela mesma conexão que a API abriu; não há chamada de volta.

## Antes de usar

- **Não é um ambiente de teste isolado.** Só a agenda do Braid é a da worktree. Terminal, e-mail, memória
  (`ai-memory`), skills e sessões são os de produção: um pedido que use essas ferramentas age de verdade.
- A lista de ferramentas `braid` e os esquemas vêm do `config.yaml` e do MCP de **produção**. Uma ferramenta que só
  existe na worktree, ou que falta no `include` de lá, não aparece.

## Preparar (uma vez por máquina)

1. No Environment local do 1Password, ponha no `HERMES_API_KEY` o valor do `HERMES_API_KEY` de produção. O Hermes
   do Docker lê a mesma variável: recrie-o com `pnpm hermes:up`.
2. Prepare a VPS. **Reinicia o pod do Hermes** de produção.

   Antes de rodar: o Secret guarda **um** token de desenvolvimento. Todo computador que usa o Hermes de produção
   precisa do mesmo `MCP_TOKEN` local (o mesmo Environment do 1Password): rodar o setup de uma máquina com outro token
   bloqueia as ferramentas `braid` das demais. E, como o pod reinicia, pare de mandar pedidos ao Hermes (web, Android e
   worktrees com `HERMES_TARGET=producao`) e espere a fila e os pedidos em andamento de produção e de cada worktree
   esvaziarem: uma run interrompida termina `interrupted`.

   ```bash
   pnpm hermes:producao:setup usuario@ip-da-vps-na-tailnet
   ```

   O comando cria o Secret `hermes-dev-route` (o `MCP_TOKEN` local, como `BRAID_DEV_MCP_TOKEN`), instala o plugin
   `braid-mcp-por-requisicao`, o port-forward da API na VPS e o túnel local.

## Ligar numa worktree

No `.env.local` da worktree, e depois reinicie os servidores de dev:

```dotenv
AI_AUTOMATION=on
HERMES_TARGET=producao
```

A API não sobe se o Tailscale estiver desligado ou se faltar o `MCP_TOKEN`: sem a linha do MCP, o pedido gravaria na
agenda de produção.

Troque o alvo só sem pedidos do Hermes em andamento na worktree. A fila guarda o pedido, não o Hermes: depois do
reinício, um pedido que estava esperando vai para o Hermes do alvo novo.

## Conferir antes de gravar qualquer coisa

O plugin envolve um ponto interno do Hermes, e o Hermes se atualiza todo dia. Se o plugin não carregar, o pedido segue
**calado** para a agenda de produção. Faça isto na primeira vez e depois de uma atualização:

1. No chat da worktree, peça só uma leitura: `/hermes liste os meus projetos`. A worktree nova está vazia: se vier
   projeto de produção, pare.
2. A leitura do passo 1 precisa ter respondido, e o log da VPS precisa mostrar a chamada da ferramenta,
   `braid-mcp: <ferramenta> -> http://100.…:<MCP_PORT>/mcp`, com o IP e a porta desta worktree, numa linha **escrita
   depois** do pedido do passo 1. A linha `braid-mcp: sessão …` sozinha não basta: ela sai antes de qualquer
   ferramenta. O volume guarda logs antigos: uma linha de antes da atualização não
   prova que o plugin carregou. Anote a hora (`date -u`) antes do passo 1 e compare:

   ```bash
   KUBECONFIG=/etc/rancher/k3s/k3s.yaml kubectl -n braid exec deploy/hermes -- sh -c 'grep -h braid-mcp: /opt/data/logs/*.log | tail'
   ```

3. Só então peça algo que grave, e confira que apareceu na agenda da worktree e não na de produção.

## Na produção: prepare antes do merge

Com esta mudança implantada, os pedidos de **produção** também levam a linha, com o `MCP_URL` interno assinado pelo
`MCP_TOKEN` da API. Por isso:

1. Rode o `pnpm hermes:producao:setup` antes do merge: sem o plugin, a linha entra no prompt como texto.
2. Depois do deploy, faça um pedido no chat de produção que use a agenda. O log precisa mostrar
   `braid-mcp: sessão … -> http://mcp.braid.svc.cluster.local:3003/mcp` e a ferramenta precisa responder.
3. Ao trocar o `MCP_TOKEN` de produção, atualize o Secret `hermes-env` junto e reinicie a API também: ela assina a
   linha com o token que leu ao subir. Com os dois diferentes, o plugin recusa todas as ferramentas `braid`
   (`kubectl -n braid rollout restart deployment/hermes deployment/mcp deployment/api`).
4. Se as ferramentas `braid` de produção falharem por causa da linha (plugin fora do ar, ou o `MCP_TOKEN` da API
   diferente do `hermes-env`), ponha
   `HERMES_MCP_URL=off` na API (o `set env` já recria o pod) e os pedidos voltam ao MCP do `config.yaml`, sem nova
   imagem. Antes, compare o `MCP_TOKEN` do `hermes-env` com o do MCP: o `off` não conserta um `hermes-env` com o token
   velho (o MCP do `config.yaml` usa esse token), e aí o caminho é o passo 3. Depois, confira que uma ferramenta
   `braid` responde no chat de produção, e de novo depois do próximo deploy, que reaplica o Deployment:

   ```bash
   KUBECONFIG=/etc/rancher/k3s/k3s.yaml kubectl -n braid set env deployment/api HERMES_MCP_URL=off
   ```

## Desfazer

Na worktree, volte o alvo (`HERMES_TARGET=local` no `.env.local`, ou apague a linha) e reinicie os servidores de dev:
sem isso a API continua chamando o túnel. O túnel é um só para todas as worktrees deste computador: desligue-o só
quando nenhuma delas usar mais `HERMES_TARGET=producao`.

```bash
systemctl --user disable --now hermes-api-tunnel.service
```

Só isso desliga o Hermes de produção **neste** computador. Os passos abaixo valem para todos: rode-os só quando
nenhuma worktree, em nenhum computador, usar mais o Hermes de produção, porque eles tiram o port-forward e o Secret de que todos
dependem.

Na VPS:

```bash
systemctl --user disable --now hermes-api-forward.service
```

```bash
KUBECONFIG=/etc/rancher/k3s/k3s.yaml kubectl -n braid delete secret hermes-dev-route
```

Antes de reiniciar o Hermes, pare de mandar pedidos a ele (web e Android) e espere a fila e os pedidos de produção
em andamento esvaziarem (como na rotação do
`MCP_TOKEN`, em [hermes.md](./hermes.md)): o restart interrompe a run, e a API não a repete.

```bash
KUBECONFIG=/etc/rancher/k3s/k3s.yaml kubectl -n braid rollout restart deployment/hermes
```

Sem o Secret, o Hermes recusa as rotas de desenvolvimento. O plugin pode ficar: ele também serve os pedidos de
produção.
