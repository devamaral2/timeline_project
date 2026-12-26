---
status: accepted
date: 2026-12-21
---

# Saem os segredos combinados à mão: os serviços se reconhecem só pelo que o auth assina e pela regra de rede

> Atualizada em 2026-12-22: a API e o MCP passam a conferir um **crachá** que o auth assina em cada pedido repassado (itens 2 a 4 e a seção "O crachá"), e a publicação é uma só.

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
2. **A API só é alcançada pelo auth, e só atende o que ele assinou.** A regra de rede continua: no cluster, `api-from-auth-only`
   aceita só o pod do auth (e, por dentro do pod, o worker); o MCP tem a sua, `mcp-from-auth-only`. Fora do cluster (sem
   `KUBERNETES_SERVICE_HOST`), a API e o MCP só escutam na própria máquina: `assertLocalBind` (`@repo/runtime/local-bind`) recusa
   subir com `API_HOST` ou `MCP_HOST` que não seja loopback. A regra de rede deixou de ser a única defesa: quem chega à porta
   sem passar pelo auth ainda precisa do crachá (seção abaixo).
3. **A chave antiga não existe mais.** A API não lê `x-auth-gateway-key` nem o recusa por nome: ela só olha o crachá. O esquema
   `gateway-key` e o `user-id` saem do `openapi.json`, que descreve só o esquema `badge`, e o `scripts/mobile/release.sh`
   reconhece a API interna pelo `401` que ela dá ao `/openapi.json` (o do auth é aberto). Desde o #545 a documentação não é
   publicada em produção e o roteiro usa o JWKS ([ADR 0083](./0083-sessao-endereco-real-e-limites.md)).
4. **A identidade vem só do crachá.** O auth apaga todo `x-auth-*` que o cliente mandar (o `x-auth-badge` também), assina o crachá e
   é só dele que a API tira pessoa, credencial, papel, permissão e execução. Nenhum cabeçalho solto (`x-auth-user-id`,
   `x-auth-credential`, `x-auth-admin`, `x-auth-permissions`, `x-auth-access`, `x-braid-run-id`) é lido: os constantes
   `CREDENTIAL_HEADER`, `ADMIN_HEADER`, `RUN_HEADER`, `DEVICE_PERMISSIONS_HEADER`, `ACCESS_MODE_HEADER` e `SHARED_ACCESS_MODE` saíram
   de `@repo/contracts`. Um pedido sem crachá válido recebe `401` da API, inclusive para rota que não existe e para a documentação.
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

## O crachá

O auth assina, em **cada pedido que repassa** à API ou ao MCP, um JWT EdDSA curto (`typ` `badge+jwt`), com a mesma chave ativa que
assina a sessão, o token por execução e a credencial da tela, publicada no mesmo JWKS (`/.well-known/jwks.json`). Nenhuma chave
compartilhada nova.

- **O que diz:** `sub` (a pessoa), `crd` (a credencial: `session`, `access-key`, `device-key`, `share-link` ou `run-token`), `sid`
  (a sessão), `adm` (o papel de administradora, só vale numa sessão), `prm` (a permissão da chave de dispositivo), `run` (a execução
  do token por execução), `mth` e `pth` (o método e o caminho **com a query**, como o serviço os recebe), `aud` (`api` ou `mcp`),
  `iat`, `exp` e `jti`. Os campos sem valor vão `null`; campo a mais ou a menos invalida.
- **Quanto dura:** 30 segundos (`BADGE_TTL_SECONDS`), com 30 s de tolerância de relógio. Cada pedido, inclusive o de um stream (o
  crachá vale só para abrir o stream), leva o seu; o crachá de um pedido não serve para outro método, outro caminho, outra
  audiência nem para o outro serviço.
- **Como segue:** no cabeçalho `x-auth-badge`. A API o confere num gancho `onRequest` global (rotas, documentação, rota que não
  existe) e deixa só as afirmações no pedido; as rotas leem identidade dali e nunca de cabeçalho. No WebSocket da tela do computador
  o crachá vai no pedido de upgrade (`GET /api/computer/screen`) e é conferido antes de abrir o socket. O MCP o confere (audiência
  `mcp`, `POST /mcp`) e ainda exige que ele **combine com o Bearer**: o token por execução é da mesma pessoa e da mesma execução do
  crachá, e a chave de acesso chega como `access-key`.
- **Falha fechada:** sem o JWKS (auth fora do ar, rede) nenhum pedido passa: `401`. A API sobe sem esperar o auth (`AUTH_SERVICE_URL`)
  e atende `401` até conseguir ler as chaves; o `/health` do MCP e as sondas do kubelet (TCP) não precisam de crachá.
- **Custo:** uma assinatura Ed25519 por pedido repassado, e nenhuma escrita no banco: o auth guarda a chave ativa por um minuto
  (a troca de chave mantém a antiga publicada por mais de 930 s, muito mais que esse minuto somado aos 30 s do crachá), em vez de
  abrir a transação de escrita que marca o `last_used_at` a cada pedido.
- **Quem pede o crachá e quem não:** o worker não usa o crachá de um pedido numa execução longa. Ele pede o **próprio** token por
  execução ao auth, como antes (ADR 0061 e 0069), e chama o `/mcp` e a API pelo auth, que assina um crachá novo em cada chamada.

### Os saltos

| Salto | Conferência |
| --- | --- |
| web → auth (cookie, Bearer de sessão, chave de acesso, chave de dispositivo, link da agenda) | já conferia: o auth valida a credencial |
| worker → auth (porta interna, token por execução) | já conferia: a credencial de serviço do Kubernetes (ADR 0069) |
| auth → API (pedido, stream/SSE) | **passa a conferir**: crachá `aud api`, método e caminho |
| auth → API (WebSocket da tela) | **passa a conferir**: crachá no upgrade, e a credencial da tela segue para o box |
| auth → MCP | **passa a conferir**: crachá `aud mcp`, que combina com o Bearer; o Bearer já era conferido (token por execução pelo JWKS; chave de acesso pelo auth) |
| MCP → auth → API | já conferia (o auth valida o Bearer) e agora o auth assina o crachá do pedido que repassa |
| auth → controlador dos boxes | já conferia: pedido assinado (`x-braid-box-request`), JWKS |
| worker/API → box do computador | já conferia: token por execução `computer` e credencial da tela, JWKS |
| `/health` do auth, do MCP, do box e do controlador; sondas TCP da API e do worker | sem crachá, de propósito: não carregam identidade |
| documentação da API (`/openapi.json`, `/docs`) | **passa a exigir o crachá**: é o sinal que o `release.sh` usa |

## Publicação

**Uma publicação só.** Esta ADR não tem versão intermediária nem dois caminhos convivendo: o crachá entra e os segredos combinados
saem na mesma release (regra do dono: nada deprecado nem duas versões da aplicação antes de a produção valer). A API e o auth
reiniciam juntos, e os pedidos entre um assentar e o outro levam `401` por alguns segundos: nenhuma ordem evita isso sem manter um
caminho antigo, e o `deploy-release.sh` não segura mais o auth. Voltar à release anterior depende dos segredos antigos no 1Password
e nos Secrets, que o dono só apaga depois de a release estar estável:
[o runbook](../runbook/deploy-k3s.md#saem-os-segredos-antigos-470-adr-0070) traz a ordem dos serviços, o que reinicia e o que o dono
apaga no fim.

## Consequências

- Menos segredos para guardar, trocar e vazar; nenhum valor combinado em dois lugares.
- A API nova recusa tudo o que o auth antigo manda (sem crachá), e a antiga recusa o do auth novo: na troca há uma janela curta de
  `401`, aceita no lugar de manter dois caminhos.
- A API depende do auth para ler o JWKS (`AUTH_SERVICE_URL`): sem ele atende `401`, e sobe sem esperá-lo.
- Cada pedido repassado paga uma assinatura Ed25519 no auth e uma verificação na API (e no MCP).
- O Secret de cada box perde o segredo; o pod deixa de levar a anotação `braid.dev/secret-version`, e por isso todo computador
  ligado reinicia uma vez.
- Voltar a uma release anterior a esta exige que os segredos antigos ainda existam: o dono só os apaga depois de a release nova
  estar estável.
- Novas rotas na porta interna do auth usam a mesma credencial do worker (`workerCredential`).
