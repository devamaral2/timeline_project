---
status: accepted
date: 2026-12-15
---

# Conexões do Composio: contas ligadas pela API, com o id do usuário do app

Acrescenta a tela **Conexões** (Configurações → Conexões, `/{userId}/conexoes` no web e a tela equivalente no Android),
onde a pessoa liga e desliga contas de serviços externos (Gmail, GitHub, Notion…) no [Composio](https://composio.dev) para
os agentes usarem.

## Contexto

O Composio guarda as credenciais de mais de 2000 serviços por usuário e entrega as ferramentas aos agentes. Até aqui nada no
Braid falava com ele: a ligação de uma conta exigiria o painel do Composio ou a CLI dele. O dono pediu uma página no próprio
app para fazer essas conexões.

## Decisão

1. **A API é a única que fala com o Composio.** O SDK `@composio/core` roda só em `apps/api`
   (`infrastructure/composio/composio-connections.gateway.ts`), com a chave do projeto Composio em `COMPOSIO_API_KEY`, que vem
   do 1Password como as outras (opcional nos escopos padrão e `api-runtime`). Os clientes nunca veem a chave.
2. **O `user_id` no Composio é o id do usuário no app.** Um agente que queira usar a conta pede ao Composio as ferramentas
   desse mesmo id. Nenhum agente usava o Composio antes, então não há outro id a preservar.
3. **Quatro rotas em `/api/ai/connections`**, que o gateway já trata como recurso `agent` (o visitante do link da agenda fica
   fora): listar as contas (`configured: false` sem a chave), buscar no catálogo (`/toolkits?query=`), abrir o Connect Link
   (`POST`, devolve `redirectUrl`) e desconectar (`DELETE /{id}`, só a conta do próprio usuário: a de outro responde 404).
4. **Conectar usa o Connect Link** (`connectedAccounts.link`), não o `initiate`, que o Composio aposentou para OAuth gerenciado
   em 2026-07-03. A configuração de autenticação do serviço é a primeira ativa do projeto; sem nenhuma, a API cria a gerenciada
   pelo Composio, como faz o `toolkits.authorize` do SDK. Reconectar uma conta vencida abre outra (`allowMultiple`); a antiga
   sai pelo "Desconectar". A configuração usada sai sempre com o Tool Router ligado (`isEnabledForToolRouter`, na criação ou
   ligado antes de abrir o link): sem ele, as sessões do Composio, e o MCP delas, não enxergam as contas conectadas por aqui
   (`ToolRouterV2_NoActiveConnection`), porque a configuração criada pela API, e não por uma sessão, nasce com ele desligado.
5. **A volta do Composio:** o web manda `callbackUrl` para a própria tela, que lê `status=success|failed` e mostra o aviso. O
   Android não manda `callbackUrl` (os endereços do app são os do auth e da API, não os do web): o Composio mostra a página de
   fim dele e a tela relê as contas quando volta ao primeiro plano.
6. **A lista não mostra `INITIATED`** (link aberto e abandonado); `EXPIRED`, `FAILED` e `INACTIVE` aparecem com "reconecte".

## Consequências

- Sem `COMPOSIO_API_KEY` no ambiente a tela diz que o Composio não está configurado; nada quebra.
- Remover a conexão no Composio não revoga todas as permissões no serviço; isso fica na conta do próprio serviço.
- Ligar os agentes (worker, Hermes) às ferramentas do Composio é um passo à parte: esta decisão só cria as contas.
- **Gmail no chat (primeiro passo):** `/email <pedido>` (ou `/gmail`) liga, na conversa, as ferramentas `search_emails`,
  `read_email`, `draft_email` e `send_email` (`apps/worker/src/agents/gmail-capability`), que rodam `GMAIL_*` do Composio como o
  usuário do turno. A escolha fica em `agent_conversations.meta.gmailEnabled`; conversa sem ela não tem acesso ao e-mail. Vale
  no agente geral e no modo modelo do pi, não no `claude_code`. Enviar exige pedido e confirmação explícitos, e repetir a mesma
  chamada não manda outro e-mail. O worker precisa de `COMPOSIO_API_KEY`.
