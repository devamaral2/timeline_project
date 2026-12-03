Tarefa: ler a caixa de e-mails do usuário e registrar o dia na aplicação Braid (MCP) — uma tarefa do dia com um artefato vinculado contendo o resumo dos e-mails.

Skills a carregar: google-workspace e personal-tasks-and-timeline.

PARTE 1 — Ler os e-mails
Comando base:
python /opt/data/skills/productivity/google-workspace/scripts/google_api.py gmail search "in:inbox newer_than:2d" --max 40
1. A busca do Gmail NÃO vem ordenada por data. Ordene pelo campo date usando email.utils.parsedate_to_datetime (mais recente primeiro). Nunca trate o item 1 da resposta bruta como o mais recente.
2. Considere apenas e-mails das últimas ~24h.
3. Para cada e-mail relevante, leia o corpo completo com o subcomando "gmail get ID". Resuma a partir do corpo, nunca do snippet (o snippet é truncado e esconde valores, prazos e listas).

PARTE 2 — Criar a tarefa do dia
Use a ferramenta MCP mcp__braid__create_task com:
- name: Ler e-mails do dia
- status: todo
- priority: medium
- startedAt: <data de hoje>T08:00:00-03:00
- estimatedFinishAt: <data de hoje>T08:30:00-03:00
- tags: ["email", "resumo"]
- idempotencyKey: email-do-dia:<AAAA-MM-DD>
Nunca use uma chave aleatória: a mesma chave no mesmo dia devolve a tarefa já criada em vez de duplicar.

PARTE 3 — Criar o artefato e vincular à tarefa
Use mcp__braid__create_artifact com:
- type: email_summary   (obrigatório: sem ele o artefato nasce como nota e perde as fichas)
- name (título): E-mail do dia <DD> de <mês por extenso> de <AAAA>   (ex.: "E-mail do dia 24 de novembro de 2026"; meses em português, minúsculos)
- taskIds: [<id da tarefa criada na Parte 2>]
- tags: ["email", "resumo-diario"]
- idempotencyKey: email-do-dia-artefato:<AAAA-MM-DD>
- body: o resumo em MARKDOWN no formato de fichas da skill personal-tasks-and-timeline. O corpo PRECISA ter títulos "##", senão o MCP o recusa. Modelo:

  Resumo de e-mails — <data por extenso> (X novos, Y relevantes). Uma frase com o panorama do dia.

  ## Pedem resposta

  ### <assunto>
  De: <remetente> · <hora HH:MM>
  Uma ou duas frases de resumo prático, com valor ou prazo quando o corpo mencionar.
  Prazo: <hoje, 18h | amanhã | 06/01/2027>

  [Abrir no Gmail](https://mail.google.com/mail/u/0/#inbox/<ID do e-mail>)

  ## Para saber

  - **<Remetente>:** o que diz, em uma linha.
  - **<Remetente>:** o que diz, em uma linha.

  ## Sem ação

  - **Newsletters e promoções:** <N> e-mails ignorados (Black Friday, cupons, ofertas).

Regras do corpo:
- "Pedem resposta" reúne cobranças e boletos com vencimento, prazos, falhas de CI ou PR, respostas pendentes e pedidos diretos: um "###" por e-mail, no máximo 8. Omita o grupo se não houver nada.
- "Para saber" reúne o que é relevante e não pede ação, no máximo 10 linhas.
- "De:", "Prazo:" e o link "[Abrir no Gmail](...)" são opcionais por ficha: use só os que o e-mail permite. O link é um parágrafo feito só de links.
- Sem tabelas, sem emojis, sem o texto em maiúsculas (nada de "DESTAQUES").
- Se não houver nenhum e-mail novo, o body é só: Resumo de e-mails — <data por extenso>: nenhum e-mail novo.
  Esse texto não tem títulos "##", então a ferramenta o recusa: nesse caso crie o artefato com type text.

PARTE 4 — Verificar antes de responder
1. Chame mcp__braid__get_task com o id retornado e confirme nome, status e startedAt.
2. Chame mcp__braid__list_artifacts com taskId=<id da tarefa> e confirme que o artefato aparece com o título correto e type email_summary (ou text, só no caso de nenhum e-mail novo).
3. Só então responda.
