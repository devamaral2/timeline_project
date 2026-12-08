# ADR 0033: o Hermes de produção também atende o desenvolvimento, com o MCP dito em cada pedido

- Status: proposto
- Data: 2026-12-07

## Contexto

Queremos verificar, numa worktree, o que o Hermes de produção consegue fazer. Ele tem uma conexão MCP só, a do
`config.yaml`, que é a da agenda de produção. A API de runs não aceita um MCP no pedido. Para o Hermes local já existe
uma linha assinada em cada entrada e um plugin que a obedece.

## Decisão

1. **Todo pedido da API ao Hermes diz o MCP a usar**: no cluster, o `MCP_URL` interno; no Docker local,
   `host.docker.internal`; numa worktree que usa o Hermes de produção (`HERMES_TARGET=producao`), o IP dela no
   Tailscale.
2. **Duas chaves, dois alcances.** O `MCP_TOKEN` do Hermes assina rotas do ambiente dele e nunca sai para a tailnet.
   `BRAID_DEV_MCP_TOKEN` (o `MCP_TOKEN` local) só vale para endereços `100.64.0.0/10`. O token de produção não precisa
   existir no computador de desenvolvimento, nem para o MCP.
3. **A API do Hermes continua sem publicação**: port-forward no loopback da VPS e túnel SSH pela tailnet.
4. **A resposta volta pela conexão que a API abriu** (runs e eventos), sem chamada de volta.

## Consequências

- O computador de desenvolvimento passa a ter a chave da API do Hermes de produção, que dá acesso a tudo o que o agente
  faz, não só à agenda. Ela é a própria `HERMES_API_KEY` local (uma variável só, por simplicidade), então o Hermes do
  Docker e todas as worktrees também a carregam.
- A separação vale só para as ferramentas `braid`. As demais ferramentas, a memória e as sessões são as de produção.
- Se o plugin deixar de carregar (o Hermes se atualiza todo dia), um pedido de desenvolvimento grava na agenda de
  produção sem avisar. A API não tem como conferir isso antes; a conferência é manual, no runbook.
- Um pedido sem a linha (cron, dashboard) segue para o `config.yaml`, como antes.
