# Prompts dos jobs do Hermes

O Hermes guarda os jobs agendados em `/opt/data/cron/jobs.json`, no servidor. Cada arquivo desta pasta é o
prompt de um job, versionado aqui para não existir só lá. O arquivo **não** é sincronizado no deploy: depois de
editar, aplique com `hermes cron edit <id> --prompt "$(cat arquivo)"` dentro do pod.

| Arquivo | Job | Id |
|---|---|---|
| `email-do-dia.md` | E-mail do dia (tarefa + artefato), todo dia às 8h | `e2155653f929` |

O resumo de e-mail precisa nascer `type: email_summary`, com títulos `##` (`docs/summary-cards.md`): sem o
`type`, vira nota e aparece como texto corrido.
