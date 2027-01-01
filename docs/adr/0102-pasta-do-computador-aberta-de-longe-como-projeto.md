---
status: accepted
date: 2026-12-27
---

# A pasta de um computador da pessoa se abre como projeto também do web e do Android

Pedido do dono do repo em 27/12/2026: "Tanto na aplicação web, mobile e desktop deve ser possível abrir uma pasta como repositório". Ele
escolheu, para o web e o Android, abrir uma pasta de um computador ligado e navegar por toda a pasta pessoal, nível por nível, sabendo
que os nomes das pastas passam pelo servidor.

Emenda a [ADR 0032](./0032-chat-local-do-claude-relatado-pelo-desktop.md) e a
[ADR 0090](./0090-computadores-da-pessoa-relatados-pelo-app.md) (nenhum caminho ia à API) e a
[ADR 0093](./0093-turno-do-modelo-local-pedido-pelo-web-por-ordens-ao-computador.md) (o long poll das ordens leva mais dois tipos).

> Emendada pela [ADR 0107](./0107-o-modelo-do-computador-e-um-provedor-do-agente.md): o long poll leva as pastas e as gerações do agente; `turn`, `stop` e o aceite saíram.
>
> Emendada pela [ADR 0101](./0101-candeia-e-o-unico-programa-do-computador-e-fica-aberto.md): o app fica aberto sem janela, e o web tem "Abrir o Candeia".
>
> Emendada pela [ADR 0103](./0103-projetos-e-a-unica-entrada-do-codigo.md): a tela "Abrir pasta" deixou de existir. A pasta se escolhe em "Projetos", ao
> criar um projeto ou nos detalhes dele, e o servidor guarda em que computador o projeto tem uma pasta, sem o caminho.

## Contexto

No desktop a pessoa já liga um projeto a uma pasta (a **Ligação com a pasta**), pelo novo chat e pelo painel do projeto. O web e o
Android não enxergam o disco de computador nenhum, e o servidor não alcança o computador: é o app que sai até a API.

## Decisão

1. **Tela "Abrir pasta"** em Configurações, no web e no Android: a pessoa escolhe um computador ligado, entra nas pastas e abre uma como
   projeto. O projeto de mesmo nome é reaproveitado; sem ele, nasce um. Conversar com Claude, OpenCode e Codex na pasta continua só no app
   do computador.
2. **Pelo long poll que já existe.** `GET /api/ai/machines/:id/orders` passa a trazer também `folders` (ler uma pasta) e `link_folder`
   (ligar o projeto a ela), com id em texto. Não têm "aceitar": o app responde em `POST .../folders/:requestId/answer`. O pedido volta em
   todo poll até a resposta, e a pessoa espera no máximo 15 s.
3. **Nada é gravado no servidor.** Pedidos e respostas ficam só na memória do processo da API enquanto a pessoa espera, no máximo oito por
   computador. O banco guarda só o projeto (o nome); a pasta dele continua só na configuração do computador.
4. **O caminho é relativo à pasta pessoal.** O nome de usuário do sistema e o caminho inteiro não saem do computador. Pasta oculta
   (`.ssh`, `.config`) não aparece nem se abre, e arquivo nenhum é listado ou lido.
5. **Quem defende é o app.** Ele confere o caminho de novo, resolve os links simbólicos e recusa o que sai da pasta pessoal ou termina numa
   pasta oculta. A resposta tem no máximo 300 pastas e 28 KB, com o aviso de que há mais.
6. **Trocar a pasta de um projeto pede o sim da pessoa** (`project_has_folder`, depois `replace`). Uma pasta que não existe mais não conta.
7. **Só a sessão da dona** chega às três rotas (`sessionOnly`): chave de acesso, token por execução e agente não leem as pastas.

## Alternativas recusadas

- **Só as pastas que o app já conhece** (as recentes do Claude Code e as ligadas): não exporia o resto dos nomes, mas não deixaria abrir uma
  pasta nova, que é o pedido.
- **Ordem gravada em `machine_orders`**: os nomes das pastas ficariam no banco e nos backups, para um pedido que vive segundos.
- **Pasta do próprio aparelho** (o seletor do navegador ou do Android): nenhum programa de agente roda ali.

## Consequências

- Com mais de um processo da API, o pedido e o poll precisariam cair no mesmo; hoje ela é um só.
- Um app antigo ignora os tipos novos: a tela diz que o computador não respondeu.
- O risco aceito: quem tomar a sessão da pessoa vê os nomes das pastas dela enquanto o computador estiver ligado, e pode mudar a que pasta um
  projeto está ligado. Não lê arquivo, e nada roda na pasta sem a pessoa no app do computador.
