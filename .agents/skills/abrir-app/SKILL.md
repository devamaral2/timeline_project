---
name: abrir-app
description: Sobe web, API e auth da worktree atual e abre a app no navegador interno (T3 Code, app do Claude ou Antigravity) já logada como admin@admin.com, com a senha ADMIN_PASSWORD do 1Password.
disable-model-invocation: true
---

# Abrir a app logada

O trabalho está em `pnpm app:open` (`scripts/worktree/open-app.sh`); esta skill roda, abre e confere.

1. **Rodar** pela raiz da worktree a abrir (a recém-criada, mesmo que a sessão esteja na principal),
   com timeout de 5 minutos (a primeira subida do `pnpm dev` demora):
   `cd <worktree> && pnpm --silent app:open`. Concluído quando a saída termina em `APP_URL=…` e
   `LOGIN_URL=…`.
   O script sobe os servidores que faltam (`scripts/worktree/start-dev.sh`) e deixa um servidor de
   login de uso único (`scripts/worktree/login-link.mjs`) que faz o login com a senha do 1Password e
   repassa os cookies da sessão. A senha e os tokens nunca aparecem na saída: não os procure nem os
   imprima.
   Se sair `Esta worktree ainda nao foi provisionada`, rode `pnpm worktree:provision` em segundo
   plano e repita este passo.
2. **Abrir** o `LOGIN_URL` no navegador interno, com a ferramenta que a sessão tiver. Ela pode
   precisar ser carregada antes (busque por `preview`). No opencode, as do T3 Code ficam no servidor
   MCP `t3-code-…` e são chamadas pelo `execute`; chame-as antes de um `session.move`.

   | Onde | Abrir | Conferir |
   |---|---|---|
   | T3 Code, qualquer provider | `preview_open({ url: "<LOGIN_URL>" })` | `preview_snapshot` |
   | App do Claude | `preview_start({ url: "<LOGIN_URL>" })` | `read_page` |
   | Antigravity | `invoke_subagent` (`TypeName: "browser"`, `Model: "flash"`) para navegar até `<LOGIN_URL>` | O próprio subagente `browser` confere a URL final (`APP_URL/<userId>`) e a ausência da tela de login |

   O link redireciona para o `APP_URL` já com a sessão. Ele vale uma única visita, por 5 minutos, e
   essa visita é a do navegador: um `curl` gastaria o link e a sessão não chegaria à tela. Se ele já
   foi usado ou expirou, repita o passo 1.
   Sem navegador interno na sessão, pare aqui: informe o `APP_URL` e que o login não foi feito.
3. **Conferir** que a página saiu da tela de login (sem os campos "E-mail" e "Senha") e está em
   `APP_URL/<userId>`. Na primeira subida o `next dev` ainda compila e a tela pode vir vazia: espere
   o conteúdo aparecer. Se o link mostrar `Login de admin@admin.com devolveu HTTP …`, relate o
   status e o fim de `.agents/runtime/dev.log`.
4. **Relatar** o `APP_URL` e que a sessão de admin@admin.com está aberta no navegador interno.

O alias `https://<worktree>.braid.local:8443` é outra origem e não recebe esses cookies; esta skill
usa sempre `localhost`.
