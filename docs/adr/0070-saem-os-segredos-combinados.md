---
status: accepted
date: 2026-12-21
---

# Saem os segredos combinados à mão: os serviços se reconhecem só pelo que o auth assina e pela regra de rede

Fecha a spec #431 (ticket 9/9, #470). Conclui a [ADR 0061](./0061-token-por-execucao-assinado-pelo-auth.md) (o token por execução
assinado pelo auth), a [ADR 0060](./0060-chave-de-acesso-da-pessoa.md) (a chave de acesso da pessoa) e a
[ADR 0069](./0069-identidade-do-worker-em-producao.md) (a identidade do worker), e muda o que as ADRs
[0053](./0053-mcp-do-app-para-o-agente-e-para-pessoas-de-fora.md) e [0057](./0057-um-box-por-usuario.md) diziam sobre as credenciais.

## Contexto

Até a versão anterior, cada par de serviços combinava um segredo à mão, guardado no 1Password e copiado para os Secrets: a
`AUTH_INTERNAL_SERVICE_KEY` (o auth provava à API que era o auth), o `MCP_TOKEN` (o dono no MCP), o `AGENT_RUN_TOKEN_SECRET` (o
worker assinava o token por execução e o MCP o conferia), o `AGENT_BOX_MASTER_SECRET` (de onde saía o segredo de cada box) e o
`BOX_CONTROLLER_TOKEN` (o auth ao controlador). Cada um era um segredo a mais para guardar, trocar e vazar, e o mesmo valor ficava
em mais de um lugar. As tickets 2/9 a 8/9 puseram o caminho novo ao lado do antigo; esta tira o antigo.

## Decisão

1. **Saem** `AUTH_INTERNAL_SERVICE_KEY`, `MCP_TOKEN` (e `MCP_URL`, `BRAID_MCP_URL`, `BRAID_MCP_TOKEN`), `AGENT_RUN_TOKEN_SECRET`,
   `AGENT_RUN_TOKEN_TTL_MS`, `AGENT_BOX_MASTER_SECRET`, `AGENT_BOX_TOKEN_SECRET` e `BOX_CONTROLLER_TOKEN`, e com eles o
   `@repo/runtime/run-token`, o ramo HMAC do MCP, os tokens `v1.` do box, o segredo derivado por usuário
   (`deriveUserBoxSecret`) e o Bearer do controlador. O que ficou escrito nas tickets 2/9 a 8/9 como "caminho anterior" deixa de existir.
2. **A API só é alcançada pelo auth, e confia nos cabeçalhos `x-auth-*` dele.** No cluster, a regra de rede `api-from-auth-only`
   aceita só o pod do auth (e, por dentro do pod, o worker); o MCP tem a sua, `mcp-from-auth-only`. Fora do cluster (sem
   `KUBERNETES_SERVICE_HOST`), a API e o MCP só escutam na própria máquina: `assertLocalBind` (`@repo/runtime/local-bind`) recusa
   subir com `API_HOST` ou `MCP_HOST` que não seja loopback.
3. **A API ignora o cabeçalho da chave antiga, não o recusa.** Os testes e os clientes que ainda mandam `x-auth-gateway-key`
   continuam valendo, e a limpeza deles pode vir depois. O esquema `gateway-key` do `openapi.json` fica só como marca da API interna,
   que o `scripts/mobile/release.sh` procura para recusar um app apontado para ela.
4. **Os cabeçalhos de identidade são sempre do auth.** O auth apaga todo `x-auth-*` e o `x-braid-run-id` que o cliente mandar e
   preenche os seus, nos três caminhos até a API e o MCP: pedido comum, stream e WebSocket (cada um com teste de cabeçalho forjado).
   Um pedido sem identidade recebe `401` da API.
5. **O MCP e o controlador dos boxes sobem sem segredo próprio.** O MCP só aceita a chave de acesso (`bak_`) ou o token por
   execução do auth, conferidos pelo auth (`AUTH_SERVICE_URL`). O controlador só aceita o pedido assinado pelo auth
   (`x-braid-box-request`), conferido pelo JWKS (`BOX_CONTROLLER_AUTH_JWKS_URL`), e entrega a cada box o JWKS público
   (`AGENT_BOX_AUTH_JWKS_URL`). Os escopos `mcp-runtime` e `box-controller-runtime` do 1Password deixam de existir.
6. **O WebSocket `/api/ai/chat` do auth para a API sai** (`api-upgrade-proxy.ts`): a tela do computador (ADR 0065) é o único
   WebSocket que o auth repassa.
7. **O dono da máquina é o usuário da chave de acesso que ela guarda** (emenda de 2026-12-22; antes o `MCP_OWNER_USER_ID` ficava como
   exceção nomeada, e o `AGENT_BOX_LOCAL_OWNER_USER_ID` do box local o seguia). Nenhuma variável fixa o dono por id, e nenhum papel
   (`admin`) faz as vezes dele. A máquina guarda a chave de acesso (`bak_`, ADR 0060) do dono em `BRAID_OWNER_ACCESS_KEY`, só no
   `.env.local` (não vai ao 1Password, a manifesto nem ao ambiente do processo `claude`); o dono é o usuário que o auth devolve
   para ela, na porta interna (`POST /internal/access-keys/owner`, a mesma verificação da chave de acesso: revogada, vencida ou de
   usuário inativo é recusada). O provedor `claude_code`, o modo modelo com ferramentas e o computador local atendem só esse
   usuário; sem a chave, ou com a chave recusada ou revogada, ficam desligados (falha fechada). Revogar a chave vale na API e no
   worker em até 30 s (5 s a recusa fica guardada) e no box local no próximo início dele. Em produção ninguém define a chave, e tudo
   isso fica desligado. O `worktree:new`/`t3-setup` cria ou reaproveita a chave do admin da worktree (`pnpm worktree:owner-key`).
   `test/residuos/dono-da-maquina.test.ts` falha se os nomes antigos voltarem.
8. **Um teste de arquitetura impede a volta.** `test/arquitetura/segredos-antigos.test.ts` falha se algum app, pacote, manifesto,
   escopo de segredos ou script de worktree ler um dos nomes removidos ou importar o `@repo/runtime/run-token`.

## Publicação

Em duas versões, para que nenhum pedido seja recusado e a volta atrás exista:

1. A versão com os dois caminhos (a #419, com a #469) vai ao ar e é conferida.
2. Só depois vai esta, que remove o caminho antigo. Voltar à release anterior depende dos segredos antigos no 1Password e nos
   Secrets, que só saem desta versão: [o runbook](../runbook/deploy-k3s.md#saem-os-segredos-antigos-470-adr-0070) traz a ordem
   dos serviços, o que reinicia e o que o dono apaga no 1Password no fim.

A spec #431 sugeria uma versão só, junto com a #419. A ticket #470 pede as duas, e foi o que se seguiu: a versão intermediária é o
que permite desfazer.

## Consequências

- Menos segredos para guardar, trocar e vazar; nenhum valor combinado em dois lugares.
- A API antiga recusa tudo o que o auth novo manda (sem a chave): na troca, a API e o worker sobem antes do auth.
- O Secret de cada box perde o segredo; o pod deixa de levar a anotação `braid.dev/secret-version`, e por isso todo computador
  ligado reinicia uma vez.
- Voltar a uma release anterior a esta exige que os segredos antigos ainda existam: o dono só os apaga depois de a release nova
  estar estável.
- Novas rotas na porta interna do auth usam a mesma credencial do worker (`workerCredential`).
