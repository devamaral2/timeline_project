---
status: proposed
date: 2026-12-21
---

# O auth assina o token por execução, e quem recebe confere com a chave pública

> Emendada pela [ADR 0102](./0102-cinco-permissoes-no-lugar-dos-tres-niveis.md): o token também abre três rotas de apagar, que a chave de
> acesso não tem.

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
6. **Sem identidade do worker ainda (até o #469)**: no desenho original a porta interna só existia fora de produção, em
   `127.0.0.1`, e só atendia quem a chama por um nome da própria máquina (`AUTH_INTERNAL_PORT`; cada worktree tem a sua, na faixa
   3700-3799). Em produção ela não subia, e o worker seguia no caminho anterior. Fora de produção, qualquer processo da máquina de
   desenvolvimento pode pedir um token de qualquer pessoa ativa do banco local. Em produção, a [ADR 0069](./0069-identidade-do-worker-em-producao.md)
   dá ao worker a credencial de conta de serviço do Kubernetes e liga a porta interna só para o pod dele; o caminho de
   desenvolvimento continua sendo o desta ADR.
7. **O worker renova** (`apps/worker/src/agents/run-token`, `AUTH_INTERNAL_URL`): pede ao abrir a execução, renova a dois terços da
   validade, tenta de novo as falhas passageiras, para de vez quando o auth recusa a pessoa e para quando a execução acaba. Quem usa
   o token o lê a cada chamada.
8. **As ferramentas do app usam o token** (ticket 6/9): com o emissor, o agente geral e o `claude_code` chamam
   `<AUTH_SERVICE_URL>/mcp` (`worker → auth → MCP → auth → API`). O auth aceita o token de destino `app-mcp` no `/mcp` e na mesma
   lista fechada da chave de acesso ([ADR 0060](./0060-chave-de-acesso-para-agentes-de-fora.md)), com o mesmo recorte pelo papel, e
   recusa o resto. A cada pedido ele confere a assinatura, o prazo e se a pessoa continua ativa. A pessoa e a execução
   que a API recebe (desde a [ADR 0070](./0070-saem-os-segredos-combinados.md), no crachá que o auth assina no pedido, e não em
   cabeçalho) saem do token, e toda escrita exige `Idempotency-Key` começando por `<execução>:`. O MCP
   confere o token com o JWKS, só para saber a execução e o projeto dela (o projeto do que nasce sem projeto dito), e o repassa ao
   auth; não há segredo combinado entre o worker e o MCP.
9. **O `claude_code` fala com um repasse local do turno.** O `claude` recebe os cabeçalhos do MCP uma vez só, e o token vence antes
   de um turno longo acabar. O worker abre um servidor em `127.0.0.1`, com um segredo do turno, que põe o token daquela hora e a
   chave `<execução>:<chamada>` em cada pedido e fecha com o turno. O token não chega ao `claude`.

## O computador e o controlador (ticket 7/9, #468)

1. **O box confere o token por execução** (`apps/agent-box/src/credential.ts`): assinatura do auth, destino `computer`, a pessoa dona
   (`AGENT_BOX_OWNER_USER_ID`) e o papel `coder`. O projeto e a execução vêm só do token.
2. **O worker pede um token por execução** quando há `AUTH_INTERNAL_URL` (um `lease` para o destino `computer`, papel `coder`) e o lê a
   cada chamada de ferramenta. Se o auth recusa a pessoa, a execução termina e não é tentada de novo. Sem a porta interna (até o
   #469, que a liga em produção pela ADR 0069) ele segue assinando com o segredo do box.
3. **Como a chave pública chega ao computador**: o box lê o JWKS pelo **endereço público do auth** (`AGENT_BOX_AUTH_JWKS_URL`, que o
   controlador põe no Deployment de cada pessoa). A regra de rede da ADR 0057 não muda: o box continua alcançando só o DNS e a
   internet pública (a [ADR 0084](./0084-box-sai-so-para-uma-lista-de-destinos.md) mudou isso depois: a leitura segue pelo endereço
   público, através do proxy de saída). Ele busca a chave na primeira conferência e de novo quando aparece um `kid` desconhecido, então uma troca da chave
   do auth não pede passo manual nem troca de pod, num computador rodando ou pausado. A alternativa, o controlador entregar as chaves
   no Secret de cada box, faria a troca de chave depender de reaplicar e reiniciar todos os computadores. O controlador, que está
   dentro do cluster, lê o JWKS pelo endereço interno (`BOX_CONTROLLER_AUTH_JWKS_URL`).
4. **O auth assina cada pedido ao controlador**: um JWT de `typ` próprio (`box-request+jwt`, `@repo/runtime/auth-box-request`) no
   cabeçalho `x-braid-box-request`, com `sub` (a pessoa), `op` (o estado pedido: `ensure`, `wake`, `pause`, `delete` ou `address`),
   `aud` (`box-controller`), `iat`, `exp` (60 s) e `jti`. Com a assinatura no pedido, o controlador só age sobre o que foi assinado:
   assinatura que não vale é `401`, e pessoa ou estado diferentes do assinado são `403`, mesmo com o segredo anterior junto.
5. **Transição** (retirada na [ADR 0070](./0070-saem-os-segredos-combinados.md)): o auth manda a assinatura e o `BOX_CONTROLLER_TOKEN` no mesmo pedido (o release troca o auth antes do controlador),
   o controlador sem assinatura no pedido aceita o segredo anterior, e o box aceita os dois tokens (o anterior começa por `v1.`),
   enquanto tiver o `AGENT_BOX_TOKEN_SECRET`.
6. **Modo local**: o mesmo box, com a mesma conferência, contra o auth da própria máquina (`pnpm dev` deriva o endereço do JWKS de
   `AUTH_SERVICE_URL`).

Consequências: um computador depende de o nome público do auth responder para ele (o caminho sai pela internet, porque os endereços
do próprio nó estão fora do que um box alcança); com o auth fora do ar, um box que ainda não buscou a chave recusa tudo. Um pedido
assinado pode ser reapresentado dentro dos 60 s por quem já esteja na rede do controlador; as operações são idempotentes.

## O que muda nas ADRs anteriores

O token HMAC (`@repo/runtime/run-token`) valeu onde não havia emissor, até o #469 (ADR 0069) ligar o emissor em produção; saiu na [ADR 0070](./0070-saem-os-segredos-combinados.md).

- **0053**, itens 2 e 4: com o emissor, o token deixa de ser assinado pelo worker com `AGENT_RUN_TOKEN_SECRET`, e o worker deixa
  de usar o `BRAID_MCP_URL` (ticket 6/9).
- **0057**, itens 1 e 2: o box e o controlador conferem o que o auth assina (seção acima). O segredo derivado do mestre é a
  credencial anterior, que saiu no ticket 9/9 (ADR 0070).
- O ticket 9/9 (ADR 0070) retirou o segredo do token por execução, o segredo mestre dos boxes e o caminho antigo.

## Consequências

- Desde a [ADR 0087](./0087-token-por-execucao-so-vale-com-a-execucao-viva.md) o token só vale com a execução viva: o auth o recusa
  no gateway e no `/mcp` quando ela para, e o token do app (itens 7 e 8) leva o papel aplicado. O box mantém a janela abaixo.
- O auth passa a ser necessário durante a execução: com ele fora do ar por mais tempo que a validade, as chamadas esperam.
- Suspender uma pessoa impede a renovação na hora; um token já emitido vale no máximo até o fim do prazo para quem só confere a
  assinatura. Por isso o auth confere a pessoa de novo nos pedidos que passam por ele.
- O JWKS é a única coisa que um conferidor precisa alcançar.
