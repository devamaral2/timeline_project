---
status: accepted
date: 2026-12-23
---

# Sessão do web só muda por pedido do próprio app; endereço real e limites por pessoa

Ticket #544, spec #534. Muda a forma como os limites da [ADR 0060](./0060-chave-de-acesso-da-pessoa.md) contam a origem.

## Contexto

Várias rotas de `/api/session/*` mudavam a sessão sem conferir de onde vinha o pedido nem o tipo do corpo, e o rewrite
`/auth/*` do web levava o navegador direto ao auth, por fora delas. O auth via como "endereço" o socket: o do web ou o do
Traefik. O limite por endereço era, na prática, um só para a instalação inteira, e o limite por e-mail deixava qualquer pessoa
travar o login de outra errando a senha.

## Decisão

1. **Toda mudança em `/api/session/*` passa por uma guarda** (`apps/web/src/lib/session/session-guard.ts`): origem conhecida
   (senão 403) e corpo JSON (senão 400), antes de olhar cookie. Origem conhecida é a do próprio app, comparando o `Origin` com o
   `Host` que o navegador usou, sem variável de endereço. Pedido sem `Origin` é recusado; os roteiros que postam na sessão
   (`login-link.mjs`, `provision-env.sh`, o e2e) passam a mandá-lo. Um teste lê a pasta das rotas, então uma rota nova entra nele.
2. **A extensão tem origem na lista, e só para renovar.** O `manifest.json` dela ganha a chave pública (`key`), que fixa o id em
   qualquer máquina. A metade privada não foi guardada: a extensão é carregada sem compactação.
3. **O rewrite `/auth/*` sai.** Quem o usava era o aceite de convite, que passa por `/api/session/invite/{inspect,accept}`.
4. **O endereço de quem chamou vem no `cf-connecting-ip`**, que a Cloudflare escreve na borda. O auth só o lê quando o socket
   está em `AUTH_TRUSTED_PROXIES` (endereços ou redes) e o valor é um único endereço; sem a variável, vale o socket. O web copia o
   cabeçalho que recebeu em cada chamada ao auth, e o rewrite de `/api/*` já o leva.
   - `X-Forwarded-For` não serve: o Traefik do k3s descarta o que chega e escreve o endereço do `cloudflared`.
   - Um cabeçalho próprio do web não serve: quem fala direto com o auth público o escreveria, e o Traefik, que é confiável, o
     entregaria.
5. **Login por senha** (`AUTH_PASSWORD_EMAIL_LIMIT` erros, 5) **por e-mail e endereço**; entrar certo apaga a contagem do par.
   A tentativa barrada pelo par não conta no limite do endereço, então quem insiste num e-mail gasta no máximo 5 dele. Um balde
   maior só de e-mail (50 em 15 minutos) pega o ataque espalhado: passado dele, só tenta quem ainda não errou daquele endereço.
   Só entra nele o que passou pelos limites do par e do endereço, então um endereço sozinho não o enche.
6. **Renovação, convite e link da agenda**: 30 tokens recusados em 15 minutos por endereço, depois 429 com `Retry-After`. Só a
   falha conta, como na chave de acesso: um token que vale nunca é barrado por tentativas de outra pessoa (e o app Android,
   que encerra a sessão num 4xx da renovação, só vê 429 para um token que já seria recusado). O link da agenda conta igual na
   tela dele e nas leituras pelo gateway. O aceite de convite tem também 30 tentativas por convite, porque cada uma consulta a
   lista de senhas vazadas e deriva a senha.
7. **IPv6 conta pela rede /64** em todos os limites por endereço.
8. **A chave do limitador é derivada** (HKDF) da que cifra as chaves de assinatura. Os contadores antigos deixam de ser achados e
   somem na limpeza.

## Consequências

- Produção: `AUTH_TRUSTED_PROXIES=10.42.0.0/16` no manifesto. O que identifica o web para o auth é a posição dele nessa
  rede, não uma credencial. O schema do auth vai para a 16 (migration `0007`).
- Depende de o tráfego público chegar só pela Cloudflare (o Traefik é interno). Um Traefik exposto deixaria o cabeçalho ser
  forjado.
- Quem já está dentro do namespace do app (um pod da rede dos pods) pode escrever o cabeçalho ao falar direto com o auth ou com o
  web, e assim escapar dos limites por endereço. Os boxes não alcançam endereços internos. Fechar entre pods é assunto das
  políticas de rede, fora deste ticket.
- Quem divide um endereço (NAT) divide o limite de 30 por endereço do login; um e-mail sozinho não o esgota.
- Numa instalação sem Cloudflare, o cabeçalho não vem e os limites voltam a ver o proxy.
- A extensão muda de id: precisa ser recompilada, recarregada e configurada de novo uma vez.

## Emenda: o auth em produção é fechado por padrão (#545)

O auth publicava a própria documentação, atendia por qualquer nome, lia o corpo de quem não tinha se identificado, não punha
prazo para receber um pedido e deixava aberto o upgrade para um caminho desconhecido.

1. **Sem documentação em produção**: no endereço público `/docs` e `/openapi.json` respondem 404, e a API também não os
   registra (chamada direto, sem crachá, ela segue 401 em qualquer caminho). O `scripts/mobile/release.sh`,
   que reconhecia a API interna pelo `/openapi.json`, passa a usar o JWKS: 200 é o auth, 401 é a API, 421 é um nome fora da
   lista.
2. **Só pelos nomes esperados.** Os nomes públicos vêm de `AUTH_PUBLIC_HOSTS` (no manifesto, `auth.` e `api.` do domínio). Os
   nomes do Service no cluster e o loopback estão no código, e as sondas `/health/*` valem com qualquer nome, porque o kubelet
   usa o IP do pod. Os demais recebem 421 `misdirected_request`, inclusive no upgrade da tela, e a recusa vai para o log.
   `X-Forwarded-Host` não é lido. Em desenvolvimento não há filtro (aliases `*.braid.local`, rede de casa, celular).
3. **Lista ausente ou inválida em produção não derruba o login**: o auth deriva `auth.` e `api.` do `web.<domínio>` de
   `AUTH_WEB_APP_URL`; se não der, atende por qualquer nome. Nos dois casos registra `public_hosts_not_configured` ao subir.
   Como a sonda de saúde passa com qualquer nome, o deploy confere o JWKS nos dois hosts públicos e falha se um for recusado.
4. **Quem não se identificou é recusado antes de o corpo ser lido**: a credencial do cabeçalho é conferida no `onRequest`. As
   rotas em que a credencial vem no corpo (login, renovação, saída e convite) continuam lendo o corpo, dentro do teto delas.
5. **`Cache-Control: no-store` e `nosniff` por padrão**, no auth (nas duas portas) e na API. Quem já tinha regra a mantém: o
   JWKS, a leitura com ETag e o stream.
6. **Prazo de 120 s para receber o pedido inteiro** (408), nas duas portas do auth. Vale só para o que o cliente manda: o stream
   SSE e o WebSocket da tela continuam sem prazo. A folga cobre a entrega de uma transcrição de 4 MiB.
7. **Upgrade para caminho desconhecido encerra a conexão.**

Consequência: quem chega ao auth por outro nome (um IP, um segundo domínio) precisa pô-lo em `AUTH_PUBLIC_HOSTS`. O prazo e o
teto de corpo da própria API ficam com o ticket dos limites (#546).

## Emenda: o recurso de outra pessoa responde como o que não existe (#547)

A tarefa, o artefato e a série de outra pessoa respondiam 403, e os que não existem, 404: a resposta dizia que o id existe.
Outros recursos já respondiam 404 nos dois casos.

1. **Um só 404.** O mesmo status, o mesmo corpo (`Task not found`, `Artifact not found`, `Recurrence not found`, sem o id) e os
   mesmos cabeçalhos, em toda rota com identificador, no caminho ou no corpo. O artefato global, que todos leem, segue a mesma
   regra na escrita de quem não é o dono.
2. **O 403 fica para a credencial e a permissão**: a rota que o link da agenda, a chave de acesso ou a chave de dispositivo não
   alcançam, o papel que não pode, a configuração que é só do administrador. Essa recusa não depende do id.
3. **O log continua distinguindo** onde a API já sabia: registra a mensagem de origem (`Only the task owner can modify it` ou
   `Task not found: <id>`). Onde a consulta já é filtrada pela pessoa (execuções, pedidos, threads, projetos), ela nunca soube.
4. **A matriz de isolamento** (`test/isolamento`) parte do registro real de rotas do auth (as duas portas) e da API e pede cada
   uma com cada credencial de outra pessoa. Rota nova sem linha deixa o teste vermelho, com o que preencher.

