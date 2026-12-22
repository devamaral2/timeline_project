---
status: accepted
date: 2026-11-29
---

# Quem tem o link da agenda lê sem conta, e não escreve nada

## Contexto

Até aqui toda leitura exigia sessão. O dono quer mostrar a agenda a quem não tem conta, sem que essa pessoa crie,
edite ou exclua algo. A [ADR 004 do Hermes](../../.agents/docs/ai-dialog/adr-004-hermes-automacoes.md) já dizia que
visitante só vê e não usa o chat.

## Decisão

1. **O acesso vem de um link secreto**, gerado em Configurações > "Link da agenda". Sem o link, a página continua
   pedindo login: nada fica público para quem só abre o site, e não há "usuário dono" fixo no servidor. Cada usuário tem
   no máximo um link ativo; gerar outro invalida o anterior, e há "Desativar link". O link não vence sozinho.
2. **O segredo tem 256 bits e só o hash é guardado** (`share_links`, migration `0001` do auth), com a geração e a
   revogação na auditoria. Por isso o endereço só aparece quando é gerado. No endereço ele vai no fragmento
   (`/compartilhado#segredo`), que não chega a log de servidor nem a `Referer`; o web o troca por um cookie httpOnly.
3. **O gateway Auth decide.** O segredo vem em `x-share-token` e só vale sem `Authorization` (um token vencido continua
   401, para a sessão renovar). Passam apenas `GET /api/tasks`, `/api/tasks/tracked`, `/api/tasks/:id`,
   `/api/artifacts` e `/api/artifacts/:id`, com o caminho já normalizado; o resto é 403. A API recebe o dono com a
   credencial `share-link` no crachá do auth (ADR 0070; antes o cabeçalho `x-auth-access: shared`). Desde a [ADR 0034](./0034-backend-dono-da-marca-do-projeto.md) passa também
   `GET /api/projects/mark-catalog`, o catálogo da marca do projeto, sem dado de usuário.
4. **A API confere de novo.** Só um `GET` declarado com `sharedRead` aceita o visitante; rota nova nasce fechada.
5. **O que o visitante não vê:** as tarefas de agente (guardam os pedidos e as conversas com a IA), as ligações dos
   artefatos e das tarefas com elas, os artefatos de configuração do agente (`router`, `skill`, `agent`) e o chat.
   Vê as tarefas de pessoa e os demais artefatos, **inclusive sono, refeições, treinos, notas, notícias, resumos de
   e-mail e transcrições** (escolha do dono). Projetos, tags e a série de uma tarefa chegam dentro desses dados.
   Dos treinos do relógio não sai o trajeto do GPS ([ADR 0035](./0035-treino-do-relogio-e-um-artefato-por-sessao.md)).
6. **A única gravação que uma leitura do visitante dispara é a das séries do dono**: como qualquer leitura da agenda,
   ela gera as ocorrências que faltam, a partir das regras do dono e com o teto de um ano. Sem isso, um dia que o dono
   ainda não abriu apareceria sem as tarefas recorrentes. O visitante não escolhe o que é criado.
7. **No web, a sessão do visitante é `readOnly`**: sem chat, painel, criação, edição, exclusão, troca de status,
   notificações nem gaveta de execução; uma faixa diz que é somente leitura e deixa sair. Esconder é apresentação; quem
   recusa a escrita é o servidor.
8. **Só no web.** O app Android continua exigindo login.

## Consequências

- Quem obtiver o link lê tudo o que o item 5 libera, sem outra barreira; o dono revoga pelo mesmo lugar. Os textos de
  uma tarefa de pessoa (nome, descrição, local) vão como estão, mesmo que o agente os tenha escrito.
- Uma leitura nova que o visitante deva ter pede três mudanças: a lista do gateway, `sharedRead` na rota e o filtro no
  caso de uso.
