---
status: substituída
date: 2026-12-08
---

# O Hermes de produção também atende o desenvolvimento, com o MCP dito em cada pedido

> Substituída pela [ADR 0044](./0044-o-hermes-sai-do-repositorio.md): o Hermes foi removido do repositório e do cluster.

## Contexto

Queremos verificar, numa worktree, o que o Hermes de produção consegue fazer. Ele tem uma conexão MCP só, a do
`config.yaml`, que é a da agenda de produção. A API de runs não aceita um MCP no pedido. Para o Hermes local já existe
uma linha assinada em cada entrada e um plugin que a obedece.

O Hermes não é publicado: na VPS ele é um Service ClusterIP com uma NetworkPolicy que só aceita o pod da API.

## Decisão

1. **Só a API abre conexão com o Hermes.** Ela cria a run (`POST /v1/runs`) e lê os eventos dela
   (`GET /v1/runs/{id}/events`); a resposta e o rastro voltam por essa mesma conexão, sem chamada de volta à API. O
   Hermes só sai para o MCP da agenda. Isso vale para produção, para o Docker local e para uma worktree que usa o
   Hermes de produção.
2. **Todo pedido da API ao Hermes diz o MCP a usar**: no cluster, o `MCP_URL` interno; no Docker local,
   `host.docker.internal`; numa worktree que usa o Hermes de produção (`HERMES_TARGET=producao`), o IP dela no
   Tailscale.
3. **Duas chaves, dois alcances.** O `MCP_TOKEN` do Hermes assina rotas do ambiente dele e nunca sai para a tailnet.
   `BRAID_DEV_MCP_TOKEN` (o `MCP_TOKEN` local) só vale para endereços `100.64.0.0/10`. O token de produção não precisa
   existir no computador de desenvolvimento, nem para o MCP.
4. **A API do Hermes continua sem publicação**: port-forward no loopback da VPS e túnel SSH pela tailnet.

## Alternativa descartada

**O Hermes busca o trabalho na API**, como o transcritor (ADR 0029): dispensaria o túnel até a VPS, mas pede um worker
ao lado do Hermes e reescrever o cliente de runs e eventos, que hoje funciona em produção. O ganho não paga a troca.

## Consequências

- O computador de desenvolvimento passa a ter a chave da API do Hermes de produção, que dá acesso a tudo o que o agente
  faz, não só à agenda. Ela é a própria `HERMES_API_KEY` local (uma variável só, por simplicidade), então o Hermes do
  Docker e todas as worktrees também a carregam.
- A separação vale só para as ferramentas `braid`. As demais ferramentas, a memória e as sessões são as de produção.
- Se o plugin deixar de carregar (o Hermes se atualiza todo dia pelo `hermes-update.sh`), um pedido de desenvolvimento
  grava na agenda de produção sem avisar. A API não tem como conferir isso antes; a conferência é manual, no runbook.
  O smoke test da atualização diária ainda não confere o plugin.
- Um pedido sem a linha (cron, dashboard) segue para o `config.yaml`, como antes.
