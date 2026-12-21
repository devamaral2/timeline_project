---
status: proposed
date: 2026-12-21
---

# O auth assina o token por execução, e quem recebe confere com a chave pública

## Contexto

Na [ADR 0053](./0053-mcp-do-app-para-o-agente-e-para-pessoas-de-fora.md) o worker assina o **token por execução** com um segredo
combinado (`AGENT_RUN_TOKEN_SECRET`), que o MCP do app também guarda. Na [ADR 0057](./0057-um-box-por-usuario.md) cada box confere o
mesmo formato com um segredo derivado de um segredo mestre, que o worker e o controlador guardam. Quem sabe conferir também sabe
assinar, os segredos são criados e trocados à mão, e ninguém confere se a pessoa da execução continua ativa.

A spec #431 decidiu: o auth, que já assina a sessão e sabe quem está ativo, passa a emitir o token.

## Decisão

1. **O auth assina** um JWT EdDSA com a mesma chave de assinatura da sessão, de `typ` próprio (`run+jwt`; a sessão é `at+jwt`).
   Cada conferidor exige o seu tipo, então um nunca passa pelo outro.
2. **Conteúdo**, exatamente estes campos: `sub` (pessoa), `run` (execução), `role` (papel), `prj` (projeto, ou `null`), `aud`
   (destino), `iat`, `exp` e `jti`. O destino é um só: `app-mcp` (o MCP do app) ou `computer` (o computador da pessoa).
3. **Validade de 10 minutos** (`SECURITY_POLICY.runTokenTtlSeconds`), menor que os 930 s em que uma chave de assinatura aposentada
   continua publicada: uma troca de chave não invalida token no prazo.
4. **Conferência** em `@repo/runtime/auth-run-token`, só Node e sem dependência, para o auth, o worker, o box e o controlador. Ele
   recebe as chaves por uma porta (`publicKeyFor(kid)`): o auth passa o próprio serviço de chaves; os demais usam
   `createAuthPublicKeys`, que guarda o JWKS e o busca de novo quando aparece um `kid` desconhecido, no máximo uma vez a cada 5 s.
5. **Emissão numa porta interna** do auth (`POST /internal/run-tokens`, `{userId, runId, projectId, role, destination}` →
   `{token, expiresIn}`), num servidor separado do público. A porta pública responde 404, e nenhum Ingress nem Service aponta a
   interna. Só sai token para pessoa ativa; para as demais, `403 {"code":"user_inactive"}`, distinto de uma falha passageira.
   Renovar é pedir de novo.
6. **Sem identidade do worker ainda**: a porta interna só existe fora de produção, em `127.0.0.1`, e só atende quem a chama por um
   nome da própria máquina (`AUTH_INTERNAL_PORT`; cada worktree tem a sua, na faixa 3700-3799). Em produção ela não sobe, qualquer
   que seja o ambiente, e o worker segue no caminho anterior. O ticket 8/9 lhe dá a identidade e a liga. Fora de produção, qualquer
   processo da máquina de desenvolvimento pode pedir um token de qualquer pessoa ativa do banco local.
7. **O worker renova** (`apps/worker/src/agents/run-token`, `AUTH_INTERNAL_URL`): pede ao abrir a execução, renova a dois terços da
   validade, tenta de novo as falhas passageiras, para de vez quando o auth recusa a pessoa e para quando a execução acaba. Quem usa
   o token o lê a cada chamada.

## O que muda nas ADRs anteriores

Nada muda ainda: o token HMAC (`@repo/runtime/run-token`) segue valendo, e nenhum chamador usa o do auth.

- **0053**, itens 2 e 4: o token deixa de ser assinado pelo worker com `AGENT_RUN_TOKEN_SECRET`. O ticket 6/9 passa as ferramentas
  do app para o token do auth, de destino `app-mcp`.
- **0057**, itens 1 e 2: o box deixa de conferir um segredo derivado do mestre. O ticket 7/9 passa o computador e o controlador a
  conferir o que o auth assina, com destino `computer`.
- O ticket 9/9 retira `AGENT_RUN_TOKEN_SECRET`, `AGENT_BOX_MASTER_SECRET` e o caminho antigo.

## Consequências

- O auth passa a ser necessário durante a execução: com ele fora do ar por mais tempo que a validade, as chamadas esperam.
- Suspender uma pessoa impede a renovação na hora; um token já emitido vale no máximo até o fim do prazo para quem só confere a
  assinatura. Por isso o auth confere a pessoa de novo nos pedidos que passam por ele.
- O JWKS é a única coisa que um conferidor precisa alcançar.
