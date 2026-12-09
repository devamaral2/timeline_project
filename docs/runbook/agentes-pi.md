---
status: draft
date: 2026-12-08
---

# Runbook: Agentes pi (perfis e tarefas agendadas)

Os agentes do app são instâncias do SDK do pi dentro da API, uma por perfil (`apps/api/src/api-core/agents/profiles/*.md`, ADR 0038). Este runbook cobre o que o dono faz à mão. Os runbooks do Hermes ([hermes](hermes.md), [hermes-vps](hermes-vps.md)) continuam valendo enquanto houver rotina nele.

## Quando usar

- Criar a tarefa agendada "WhatsApp do dia", que substitui o job do Hermes.
- O resumo do WhatsApp não apareceu, ou apareceu vazio.

## Pré-requisitos

- `AGENT_OWNER_USER_ID` com o id da sua conta: só ela usa os perfis `email` e `whatsapp` e as ferramentas de WhatsApp do `geral`. Outra conta recebe `forbidden`.
- `AGENT_RUNTIME=pi` (padrão só em desenvolvimento; em produção, até a virada, ligue de propósito).
- A ponte do WhatsApp ligada (`WHATSAPP_BRIDGE=on`) e pareada uma vez pelo app (Configurações, cartão "Ponte do WhatsApp"): ver a seção "Ponte do WhatsApp" da ADR 0038. Sem a ponte, a API lê só o que já foi guardado.

## Verificar a saúde

1. A API sobe sem erro de perfil: um perfil com ferramenta fora do catálogo derruba a subida.
2. Em Configurações, o cartão "Ponte do WhatsApp" diz `connected`. `disconnected` ou `awaiting_qr` pedem parear de novo; o app já criou a tarefa de aviso para o dono.
3. No chat da sua conta, peça "resuma meu WhatsApp de hoje". Resultado esperado: o passo `geral` mostra as ferramentas `list_whatsapp_chats` e `read_whatsapp_chat` na aba "Processo".
4. A ponte guarda só os últimos dias (`WHATSAPP_RETENTION_DAYS`, padrão 7) e só texto: mídia aparece como `[imagem]`, `[áudio]`.

## Procedimento

### Criar a tarefa agendada "WhatsApp do dia"

A regra do resumo mora no perfil `whatsapp` (últimas 24 horas, a partir das mensagens, link `wa.me` por ficha, tipo `whatsapp_summary`). A instrução da tarefa agendada só pede a execução.

1. Abra a tela de tarefas agendadas e crie uma nova.
2. Nome: `WhatsApp do dia`.
3. Agente: `whatsapp`.
4. Instrução: `Resuma as conversas importantes das últimas 24 horas e grave o resumo do dia.`
5. Repetição: todo dia às 18:00 (fuso America/Sao_Paulo).
6. Salve e use "Executar agora" uma vez. Resultado esperado: a execução termina `completed`; a tarefa "Leitura diária" do dia (a fazer, 18h) aparece com o artefato do tipo Resumo de WhatsApp, e cada ficha tem o botão "Abrir no WhatsApp".
7. Execute de novo no mesmo dia. Resultado esperado: continua uma Leitura diária e um resumo; o texto foi atualizado.

Pelo chat, "todo dia às 18h resuma meu WhatsApp" cria a mesma tarefa (o `geral` pergunta o horário se você não disser). Pelo MCP, `create_scheduled_task` aceita `agent: "whatsapp"`.

O teto de uma execução desse perfil é de 30 minutos (`scheduledTimeoutMs`). Passou disso, a execução termina `failed` com `agent_timeout` e ganha nova tentativa.

Se a ponte nunca guardou nenhuma mensagem do período, o resumo diz "nenhuma conversa nova" e nasce na Leitura diária como Resumo de WhatsApp sem fichas (só o texto).

### Desligar o job do Hermes

Só depois de a tarefa agendada rodar sozinha uma tarde inteira: desligue o job de WhatsApp do Hermes (VPS) para o resumo não nascer duas vezes.

## Rollback

Pause a tarefa agendada "WhatsApp do dia" na própria tela e religue o job do Hermes. O resumo gravado fica; edite-o ou apague-o pela Leitura diária se for preciso.
