---
status: draft
date: 2026-12-08
---

# Runbook: Agentes pi (perfis e tarefas agendadas)

Os agentes do app são instâncias do SDK do pi dentro da API, uma por perfil (`apps/api/src/api-core/agents/profiles/*.md`, ADR 0038). Este runbook cobre o que o dono faz à mão. Os runbooks do Hermes ([hermes](hermes.md), [hermes-vps](hermes-vps.md)) continuam valendo enquanto houver rotina nele.

## Quando usar

- Ligar o Gmail do dono, ou renovar o token dele.
- Criar a tarefa agendada "E-mail do dia", que substitui o job do Hermes (`ops/hermes/cron/email-do-dia.md`).
- O resumo do dia não apareceu, ou apareceu duplicado.
- Criar a tarefa agendada "WhatsApp do dia", que substitui o job do Hermes.
- O resumo do WhatsApp não apareceu, ou apareceu vazio.
- Ligar o provedor OpenCode Go (a chave `OPENCODE_GO_API_KEY`).

## Pré-requisitos

- `AGENT_OWNER_USER_ID` com o id da sua conta: só ela usa os perfis `email` e `whatsapp` e as ferramentas de e-mail e de WhatsApp do `geral`. Outra conta recebe `forbidden`.
- `AGENT_RUNTIME=pi` (padrão só em desenvolvimento; em produção, até a virada, ligue de propósito).
- No 1Password, o cliente OAuth do Google (tipo "aplicativo da web" ou "desktop") com a API do Gmail ligada e o escopo `https://www.googleapis.com/auth/gmail.readonly`, e o refresh token do dono. Eles entram como `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` e `GMAIL_REFRESH_TOKEN`. Nunca escreva esses valores em `.env.local`: vêm do 1Password.
- Para o WhatsApp: a ponte ligada (`WHATSAPP_BRIDGE=on`) e pareada uma vez pelo app (Configurações, cartão "Ponte do WhatsApp"): ver a seção "Ponte do WhatsApp" da ADR 0038. Sem a ponte, a API lê só o que já foi guardado.

## Verificar a saúde

1. A API sobe sem erro de perfil: um perfil com ferramenta fora do catálogo derruba a subida.
2. No chat da sua conta, peça "resuma meus e-mails de hoje". Resultado esperado: o passo `geral` mostra as ferramentas `search_emails` e `get_email` na aba "Processo" e a resposta cita o resumo.
3. Sem as três variáveis do Gmail, as ferramentas respondem "A caixa de e-mail não está ligada neste ambiente." e o agente segue sem elas.
4. Um token revogado ou vencido responde "O Google recusou as credenciais do Gmail": gere outro refresh token e atualize o 1Password.
5. Em Configurações, o cartão "Ponte do WhatsApp" diz `connected`. `disconnected` ou `awaiting_qr` pedem parear de novo; o app já criou a tarefa de aviso para o dono.
6. No chat da sua conta, peça "resuma meu WhatsApp de hoje". Resultado esperado: o passo `geral` mostra as ferramentas `list_whatsapp_chats` e `read_whatsapp_chat` na aba "Processo".
7. A ponte guarda só os últimos dias (`WHATSAPP_RETENTION_DAYS`, padrão 7) e só texto: mídia aparece como `[imagem]`, `[áudio]`.

## Procedimento

### Criar a tarefa agendada "E-mail do dia"

A regra do resumo mora no perfil `email` (últimas 24 horas, ordem por data, a partir do corpo, link do Gmail por ficha, tipo `email_summary`). A instrução da tarefa agendada só pede a execução.

1. Abra a tela de tarefas agendadas e crie uma nova.
2. Nome: `E-mail do dia`.
3. Agente: `email`.
4. Instrução: `Resuma os e-mails das últimas 24 horas e grave o resumo do dia.`
5. Repetição: todo dia às 08:00 (fuso America/Sao_Paulo).
6. Salve e use "Executar agora" uma vez. Resultado esperado: a execução termina `completed`, e a tarefa "Ler e-mails do dia" (a fazer, 08:00 às 08:30) aparece com o artefato "E-mail do dia D de mês de AAAA" do tipo Resumo de e-mail.
7. Execute de novo no mesmo dia. Resultado esperado: continua uma tarefa e um artefato; o texto do resumo foi atualizado.

Pelo chat, "todo dia às 8h resuma meus e-mails" cria a mesma tarefa (o `geral` pergunta o horário se você não disser). Pelo MCP, `create_scheduled_task` aceita `agent: "email"`.

O teto de uma execução desse perfil é de 30 minutos (`scheduledTimeoutMs`). Passou disso, a execução termina `failed` com `agent_timeout` e ganha nova tentativa.

### Importar os treinos do relógio (`.fit`)

O perfil `email` acha os e-mails de backup do Zepp, baixa cada anexo `.fit`, lê com `read_fit_file` e grava com `save_workout` (artefato do tipo certo e tarefa de treino no projeto Saúde). Um arquivo já importado (o nome do arquivo é a chave) não vira outro treino.

1. No chat, peça "importe meus treinos da semana". Resultado esperado: o passo `geral` mostra `download_attachment`, `read_fit_file` e `save_workout` na aba "Processo", e cada sessão aparece no dia dela.
2. Para rodar sozinho, crie uma tarefa agendada com agente `email` e a instrução `Importe os treinos do relógio dos últimos 2 dias.` (todo dia, à noite). Não há prompt de rotina além disso: a regra mora no perfil e na skill `treinos-do-relogio`.
3. Peça de novo. Resultado esperado: nenhum treino novo; a resposta diz que já estavam importados.
4. Um arquivo com mais de uma sessão, com mais de 1000 voltas ou corrompido é recusado com o motivo na resposta; nada é gravado nem cortado.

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

### Ligar o OpenCode Go

O OpenCode Go entra no seletor de provedor e modelo (chat e campos de edição) e na escolha de cada pedido do pi, ao lado de Anthropic, Claude (assinatura), OpenRouter e OpenAI (ADR 0038, seção "Provedor OpenCode Go").

1. No 1Password, ponha a chave da conta OpenCode Go no item que alimenta o escopo `api-runtime` (e o padrão do `pnpm dev`) com o nome `OPENCODE_GO_API_KEY`. Nunca a escreva em `.env.local` nem em outro arquivo: o carregador a lê de lá, e ela é opcional (sem ela o provedor só não aparece).
2. Reinicie a API. No chat, `/model` abre a folha de modelos, que deve ter a aba "OpenCode Go" com DeepSeek V4.1 Flash (padrão), DeepSeek V4 Pro, GLM 5.4, Kimi K3.1 Pro, Qwen4 Max e MiniMax M3.1 Flash.
3. Escolha um deles e mande uma mensagem. O passo `geral` roda no pi com o provedor `opencode-go`, e o rodapé da resposta termina em "opencode go". Se o passo falhar como `unavailable` ("O provedor opencode_go não está ligado"), a API subiu sem a chave.

### Desligar o job do Hermes

Só depois de a tarefa agendada rodar sozinha uma manhã inteira (e-mail) ou uma tarde inteira (WhatsApp): desligue o job correspondente do Hermes (VPS), `email-do-dia` ou o de WhatsApp, para o resumo não nascer duas vezes. O arquivo `ops/hermes/cron/email-do-dia.md` sai do repositório junto com o resto do Hermes (ticket de remoção).

## Rollback

Pause a tarefa agendada ("E-mail do dia" ou "WhatsApp do dia") na própria tela e religue o job do Hermes. O resumo gravado fica; apague-o pela tarefa (e-mail) ou edite-o ou apague-o pela Leitura diária (WhatsApp) se for preciso.
