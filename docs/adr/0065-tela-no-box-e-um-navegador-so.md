---
status: proposed
date: 2026-12-21
---

# O box de cada pessoa tem tela, e o navegador é um só

## Contexto

A ADR 0057 deu um box a cada usuário e deixou a tela visível de fora: o `coder` usava um Chromium sem janela por execução, e a
única tela visível era a de contêineres de teste no computador do dono, que não existem em produção e não servem a mais de uma pessoa.
A spec #433 pede que o box vire o **computador** da pessoa: arquivos, terminal, navegador e tela, com os logins dela.

## Decisão

1. **A tela mora no box.** O mesmo contêiner sobe com o servidor gráfico (Xvfb), o gerenciador de janelas (openbox) e o Chromium do
   Debian, visível e sempre aberto. A imagem liga a tela com `AGENT_BOX_SCREEN=1`; no modo `local` ela não existe.
2. **Um navegador só.** As ferramentas `browser_*` se prendem a esse Chromium pelo CDP (`@playwright/mcp --cdp-endpoint`, porta 9222
   só no loopback) em vez de abrir um por execução. O que o agente abre está na tela, com o mesmo perfil, e `release` e `cancel` não
   o fecham. Antes de agir, o box traz para a frente a aba em que o agente está.
3. **Posse da tela**, como a posse do workspace: uma execução por vez usa as ferramentas da tela; outra recebe um erro de ferramenta
   que diz o motivo. `release`, `cancel` e o vencimento (`AGENT_BOX_IDLE_MS`) a liberam. Toda ferramenta da tela passa por um ponto
   só (`Box.enterScreen`).
4. **A pasta pessoal fica no volume** (`HOME=/workspace/.home`): o perfil do navegador (`~/.config/chromium-computador`), os logins e
   os arquivos da pessoa. O cache HTTP e os temporários ficam no `/tmp`; o que os sites guardam (inclusive o `CacheStorage` de
   service workers) é dado do perfil e fica no volume. O box fecha o navegador pelo CDP ao desligar: só assim o Chromium grava os
   cookies (um `SIGTERM` os perde) e volta com as abas e os logins de sessão.
5. **A sessão se cuida sozinha.** O processo do box supervisiona os processos da sessão; o que cai volta, sem reiniciar o contêiner, sem derrubar
   comandos em andamento nem o diário.
6. **Nada muda no isolamento.** Mesmo perfil `restricted`, sem root, sem capabilities, seccomp padrão, raiz só leitura, sem conta de
   serviço, mesma rede e mesmo Service. O X só tem soquete local e nenhum processo da tela recebe o segredo do box.
7. **O navegador da tela sai pelo proxy de filtragem** e não abre endereço interno, a própria porta de depuração incluída; no
   contêiner ele roda sem o sandbox do Chromium (#542, ADR 0057). O fim de uma execução mata os comandos dela, e o navegador e os
   programas abertos na tela ficam.

## As ferramentas da tela inteira (#440)

1. **O box oferece `desktop_*`** no mesmo MCP das outras: o `agent-desktop mcp` de cada execução, na versão fixada no
   `package.json` do box (o binário vem no pacote npm; nada é baixado numa execução). Seguem o token, a chave da chamada, o diário, o
   cancelamento (os processos morrem) e a posse da tela. No modo `local` não há tela e elas não aparecem.
2. **A lista fechada é do box** (antes era do catálogo de papéis do worker): observar e agir. Sem sandbox, sessões, traces,
   notificações, clipboard e teclas presas. Comando de terminal é o `bash`; o `desktop_launch` passa pela mesma trava de comando
   destrutivo.
3. **A sessão gráfica ganha o D-Bus** e a árvore de acessibilidade (AT-SPI), e o Chromium sobe com `--force-renderer-accessibility`.
4. **O print da tela inteira** vai para um arquivo do projeto, que o box escolhe, e o modelo o vê com `read`.
5. **O texto das `desktop_*` passa pela conferência de conteúdo** como o das `browser_*`.
6. **Entrada física, menos o clique.** A tela é de verdade, então o padrão é `--headed`. `desktop_click` e `desktop_right_click` vão
   por um segundo processo sem `--headed`, que aciona o elemento pela árvore de acessibilidade: o clique físico confere antes o ponto na
   árvore, e no Chromium essa conferência recusa qualquer elemento da página (`sibling_overlap`). `desktop_double_click` e
   `desktop_hover` não funcionam em página web (ficam na lista, para outros programas); para páginas há as `browser_*`.
7. **A imagem não tem `/run/systemd`**: com ele o `agent-desktop` acha que há um logind e recusa a entrada física.
8. **As telas locais saíram**, com os servidores de MCP e as variáveis delas. O worker não alcança contêiner por linha de comando
   (`test/arquitetura`). O `researcher` não tem tela.

## Ver a tela pelo app (#441)

O caminho é `app → auth → API → computador`: só o pod da API entra num box (ADR 0057), a rede não muda e nenhuma porta é publicada.

1. **No box**, um quarto processo supervisionado, o `x11vnc`, mostra o `:99` só num soquete unix. Quem chega de
   fora entra por `GET /v1/screen` (WebSocket na porta 3800), e o box lê o RFB do cliente: passam o aperto de mão e os pedidos de
   imagem; mouse, teclado e área de transferência são descartados (até a conexão assumir o controle, abaixo), e qualquer outra coisa
   fecha a conexão. **A leitura é do box**, não da página.
2. **Credencial própria.** A tela tem o seu segredo por pessoa (`AGENT_BOX_SCREEN_SECRET`): o token de uma execução não a abre, e a
   credencial dela não chama ferramenta. A API não recebe o segredo mestre: o carregador deriva dele a **raiz da tela**
   (`AGENT_SCREEN_ROOT_SECRET`), que só abre telas. O token vale um minuto e só serve para abrir. É o mecanismo de agora, atrás de uma
   função em cada ponta; o ticket #445 o troca pelo token assinado pelo auth (spec #431).

   **Nota (#445):** o segredo por pessoa e a raiz da tela saíram. O auth assina a credencial (pessoa, computador, finalidade "tela",
   um minuto) ao trocar o bilhete e no `GET` do estado, a API só a repassa e o box a confere com a chave pública do auth.
3. **No auth**, a identidade vem só da sessão. Como o navegador não manda `Authorization` num WebSocket, a sessão pede um **bilhete**
   de uso único, que vale 15 segundos e sai preso a um cookie `HttpOnly`; ele vai no subprotocolo, nunca no endereço. Link da agenda,
   chave de dispositivo, chave de acesso e token de execução não pedem bilhete. A tela aberta é conferida a cada 2 segundos: sair da
   conta, ser suspenso ou perder o papel a fecha.

Descartado: a API guardar o segredo mestre (ela passaria a assinar token de ferramentas de qualquer box); o bilhete na URL (iria para
o log de quem estiver no caminho); confiar no `viewOnly` do noVNC ou só no `-viewonly` do `x11vnc`.

## Assumir e devolver a tela (#438)

1. **Quem julga é o box.** Só a conexão que assumiu tem mouse e teclado repassados; o x11vnc deixou de usar `-viewonly`, e o filtro do
   box é a única trava. A área de transferência continua descartada.
2. **O controle vai no mesmo WebSocket**, em quadros de texto (`control.take`, `control.resume`, `control.release`; o box responde
   `control`). Os binários seguem sendo RFB. O caminho e a credencial não mudam: auth e API só repassam bytes.
3. **Um controle por vez.** Quem assume tira o de quem o tinha. A ação do agente em andamento termina antes. Uma conexão que cai
   segura o controle por `AGENT_BOX_CONTROL_GRACE_MS` (60 s) e o retoma com o passe.
4. **As ferramentas da tela esperam no box**, sem falhar. O worker pergunta por isso, não conta a espera no prazo da ferramenta nem no
   do script, e avisa a conversa (`screen.wait`). Arquivos e `bash` seguem.
5. **Leitura velha não age.** Depois da devolução, clique, digitação ou navegação de quem não releu a tela volta pedindo uma leitura
   nova; as refs do navegador e as do `agent-desktop` são apagadas. A chamada que esperou fica no diário e acontece no máximo uma vez.
6. **O que a pessoa digita não vai a log, diário nem atualização.** O que ela digitou em campo de senha é mascarado em toda resposta de
   ferramenta. O resto que ficar visível na tela (o nome de usuário, um código) o agente pode ler.

## O que muda na ADR 0057

- A frase "A tela visível do desktop (noVNC) fica fora desta decisão" deixa de valer: a tela existe e a pessoa a vê pelo app.
- O box ganhou a rota `/v1/screen`, e a API passou a falar com o box (só essa rota).
- O `emptyDir` da pasta pessoal saiu do Deployment; o pedido de memória do pod passou de 512 MiB para 768 MiB.

## Consequências

- O agente age no navegador com os logins da pessoa. O texto das ferramentas `browser_*` segue passando pelo Bonsai (ADR 0057).
  **Alterado pela ADR 0062**: passa pela conferência de conteúdo, com o modelo barato na nuvem.
- A posse da tela coordena as execuções, não é uma fronteira de segurança: o `bash` do `coder` roda no mesmo contêiner, com o mesmo
  usuário, e alcança o perfil, o CDP e o soquete do X. O computador é de uma pessoa só, e o isolamento continua sendo o contêiner.
- Depois de uma queda do navegador ou do contêiner (sem o fechamento pelo CDP), ele pode voltar na página inicial do Debian, em vez
  das abas de antes (uma requisição para a internet), e perder os cookies dos últimos segundos.
- Cada computador ligado passa a gastar a memória da tela parada, e a imagem cresce (o Xvfb traz as bibliotecas do Mesa).
- Detalhes: `docs/runbook/agent-box.md`.
