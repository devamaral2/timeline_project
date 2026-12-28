---
status: accepted
date: 2026-12-15
---

# Conexões do Composio: contas ligadas pela API, com o id do usuário do app

> Nota ([ADR 0066](./0066-vault-com-par-de-chaves.md)): a chave do Composio passa a ser de cada pessoa, guardada no Vault. O catálogo, as contas ligadas e as ferramentas usam a chave de quem pede, e sem ela a tela explica o que falta e leva ao Vault. `COMPOSIO_API_KEY` deixa de existir (#476). A API não abre o vault: as chamadas ao Composio saem do worker, e a API as pede pela caixa `composio_requests` do `agents.db`.

> Nota (25/12/2026, pedido do dono): **a tela mostra todas as contas do projeto do Composio**, também as ligadas no painel dele ou por
> outro programa, e não só as que têm o id do usuário do app. A chave é da pessoa, então o projeto também é; desconectar vale para
> qualquer uma delas. As contas ligadas por aqui continuam com o id do app (item 2). O agente usa primeiro a ligada por aqui; sem ela, a
> única ativa do serviço no projeto, em nome do `user_id` da dona (o Composio recusa a execução quando os dois não combinam). Com mais
> de uma ativa e nenhuma ligada por aqui, ele não escolhe e diz para ligar a certa em Conexões: o projeto pode ter contas de outras
> pessoas. O `user_id` não vem mais na lista do Composio; sai do `connectedAccounts.retrieve` do cliente REST.

> Nota (28/12/2026, pedido do dono): **o serviço sem login no Composio é ligado com a chave de API dele, colada no app** (Exa, Firecrawl
> e os outros em que o Composio não gerencia um login). O Connect Link desses serviços falhava, porque não há configuração gerenciada
> para criar. Agora:
>
> - `POST /api/ai/connections` diz o próximo passo: `login` (o Connect Link), `key` (os campos que o serviço pede, lidos do
>   Composio) ou `connected`. O mesmo `POST`, com `credentials`, liga a conta. Um serviço com login gerenciado, ou com uma
>   configuração de login do próprio projeto, continua no Connect Link.
> - "Conectar", "Outra conta" e "Reconectar" abrem um diálogo que pede a chave; os detalhes do serviço têm o mesmo formulário na seção
>   "Chave de API" (`keyForm`, nulo nos serviços em que o Composio gerencia o login, mesmo que eles também aceitem chave).
> - **Só o Composio guarda a chave.** A API a cifra com a chave pública do vault (ADR 0066) antes de o pedido entrar na caixa
>   `composio_requests`, ligada ao nome `composio-connection:<serviço>`; o worker a abre, manda ao Composio e a esconde dos logs. Ela
>   não fica no Vault nem no banco, e não volta à tela.
> - Aqui o `initiate` é o caminho certo: ele só foi aposentado para o OAuth gerenciado (item 4). O Composio pode aceitar uma chave
>   errada sem a conferir com o serviço, então a tela diz "salva", não "válida". Dados que ele recusa voltam como 422, e a conta que
>   não ficou ativa é apagada.
> - A pesquisa dos agentes continua a usar a chave de Exa e Firecrawl salva em Provedores (ADR 0094), e o formulário diz isso.

Acrescenta a tela **Conexões** (Configurações → Conexões, `/{userId}/conexoes` no web e a tela equivalente no Android),
onde a pessoa liga e desliga contas de serviços externos (Gmail, GitHub, Notion…) no [Composio](https://composio.dev) para
os agentes usarem.

## Contexto

O Composio guarda as credenciais de mais de 2000 serviços por usuário e entrega as ferramentas aos agentes. Até aqui nada no
Braid falava com ele: a ligação de uma conta exigiria o painel do Composio ou a CLI dele. O dono pediu uma página no próprio
app para fazer essas conexões.

## Decisão

1. **Toda a integração externa fica isolada no pacote `@repo/connections`.** O SDK `@composio/core` (carregado sob demanda) e os gateways/portas de serviços externos vivem em `packages/connections` (`ComposioConnectionsGateway`, catálogo, metadados de toolkit, classificação de ferramentas `read`/`write`/`send` e execução), dependendo apenas de `@repo/contracts` e `@composio/core`. Testes de fronteira arquitetural proíbem importar `@composio/core` fora de `@repo/connections` e impedem que `packages/domain` e `packages/agents` dependam de `@repo/connections`. A chave do projeto Composio em `COMPOSIO_API_KEY` vem do 1Password (opcional nos escopos padrão e `api-runtime`) e nunca chega aos clientes.
2. **O `user_id` no Composio é o id do usuário no app.** Um agente que queira usar a conta pede ao Composio as ferramentas desse mesmo id. Nenhum agente usava o Composio antes, então não há outro id a preservar.
3. **Seis rotas em `/api/ai/connections`** (recurso `agent`, exigindo sessão autenticada e deixando o visitante do link da agenda de fora):
   - `GET /api/ai/connections`: contas do projeto do Composio da pessoa (`configured: false` sem a chave).
   - `GET /api/ai/connections/toolkits?query=`: busca no catálogo.
   - `GET /api/ai/connections/toolkits/:slug`: detalhe completo do serviço (`ComposioToolkitDetailDto`), com contas do usuário, tabela de fatos (autenticação e suporte no chat), links oficiais (`composioMcpUrl`, `composioToolkitUrl`, `serviceAppUrl`), lista real e classificada de ferramentas disponíveis (`tools` com `access` e `params`) e o estado do guia inicial (`guide`). O detalhe e as ferramentas do serviço são do catálogo, iguais para todo usuário: o `ComposioConnectionsGateway` os guarda em memória por 1 hora, divide uma busca só entre pedidos simultâneos e, se o Composio falha depois de vencer, serve o que tinha. As contas do usuário e o guia são lidos a cada abertura. Sem isso, cada abertura do detalhe do GitHub buscava 1.332 ferramentas (2 a 3 s, até 25 s quando o Composio demorava).
   - `POST /api/ai/connections/toolkits/:slug/guide/refresh`: solicita regeneração idempotente do guia inicial em português.
   - `POST /api/ai/connections`: abre o Connect Link (`redirectUrl`) ou, num serviço sem login, pede e recebe a chave dele (nota de 28/12/2026).
   - `DELETE /api/ai/connections/:connectionId`: desconecta uma conta do projeto da pessoa (a de outro projeto responde 404).
4. **Conectar usa o Connect Link** (`connectedAccounts.link`), não o `initiate`, que o Composio aposentou para OAuth gerenciado em 2026-07-03. A configuração de autenticação do serviço é a primeira ativa do projeto; sem nenhuma, a API cria a gerenciada pelo Composio, como faz o `toolkits.authorize` do SDK. Reconectar uma conta vencida abre outra (`allowMultiple`); a antiga sai pelo "Desconectar". A configuração usada sai sempre com o Tool Router ligado (`isEnabledForToolRouter`, na criação ou ligado antes de abrir o link): sem ele, as sessões do Composio, e o MCP delas, não enxergam as contas conectadas por aqui (`ToolRouterV2_NoActiveConnection`), porque a configuração criada pela API, e não por uma sessão, nasce com ele desligado.
5. **A volta do Composio:** o web manda `callbackUrl` para a própria tela, que lê `status=success|failed` e mostra o aviso. O Android não manda `callbackUrl` (os endereços do app são os do auth e da API, não os do web): o Composio mostra a página de fim dele e a tela relê as contas quando volta ao primeiro plano.
6. **A lista não mostra `INITIATED`** (link aberto e abandonado); `EXPIRED`, `FAILED` e `INACTIVE` aparecem com "reconecte".
7. **Interface Editorial Caderno e Detalhe da Conexão (Web e Android):** a lista (`/{userId}/conexoes` e `ConnectionsScreen`) e o detalhe (`/{userId}/conexoes/{slug}` e `ConnectionDetailScreen` / `ConnectionDetailRoute`) seguem a gramática Editorial Caderno (cantos secos de `0–4px`/`0–4dp`, fios horizontais de `1px`/`1dp`, busca por traço inferior, faixas planas com acento esquerdo de `2px`/`2dp` e esqueletos lisos sem shimmer). Na lista, cada linha navega para o detalhe sem acionar os botões de ação; no detalhe, ficam disponíveis o estado imediato, as ações de conectar/reconectar/desconectar em dois passos, os links externos para a documentação oficial do MCP e do toolkit e o explorador completo das ferramentas disponíveis com busca, filtros (`Todas`, `Leitura`, `Escrita`, `Envio`, `No chat`) e parâmetros expansíveis.
8. **Guia inicial na 1ª visita com cache no `agents.db` (ADR 0039):** a tabela `composio_toolkit_guides` em `agents.db` (exposta via `@repo/agents/store` em CJS, sem importar `pi` em `apps/api`) guarda por `toolkit_slug` o estado (`generating` | `ready` | `failed`), o JSON do guia, `tool_count`, `run_id`, `error` e timestamps. Na primeira visita sem cache, `GET /api/ai/connections/toolkits/:slug` cria o registro em `generating` e enfileira de forma idempotente o job `toolkit-guide` no worker (`apps/worker/src/agents/toolkit-guide`), que lê metadados e ferramentas reais via `@repo/connections`, gera o guia em português com `completeStructured` validando `officialMcpDocUrl` (`http(s)`) e grava `ready` (ou `failed` em erro/cancelamento). Visitas seguintes leem direto do cache, o cliente faz polling a cada 2 s apenas enquanto `generating` sem bloquear topo, links ou ferramentas, e `POST .../guide/refresh` permite regenerar sob demanda. Ao regenerar, o guia anterior (JSON, `tool_count` e data) fica na linha e na resposta até o novo ficar pronto; se a tentativa nova falha, o status vira `failed` com o erro e o guia anterior continua à vista (o status não volta a `ready`, para a retomada do worker não confundir as execuções). Como o guia é compartilhado entre usuários, cada serviço aceita até 3 regenerações em 7 dias (janela móvel, contada pelos jobs `toolkit-guide` de refresh no `agents.db`, a primeira visita não conta); a quarta responde 429 com `refreshAvailableAt`, e o estado do guia traz `refreshAvailableAt` para a tela trocar o botão pela data em que libera.

## Consequências

- Sem `COMPOSIO_API_KEY` no ambiente a tela diz que o Composio não está configurado; nada quebra.
- Remover a conexão no Composio não revoga todas as permissões no serviço; isso fica na conta do próprio serviço.
- Ligar os agentes (worker, Hermes) às ferramentas do Composio é um passo à parte: esta decisão só cria as contas.
- **Gmail no chat (primeiro passo):** `/email <pedido>` (ou `/gmail`) liga, na conversa, as ferramentas `search_emails`,
  `read_email` e `draft_email` (`apps/worker/src/agents/gmail-capability`), que rodam `GMAIL_*` do Composio como o
  usuário do turno. A escolha fica em `agent_conversations.meta.gmailEnabled`; conversa sem ela não tem acesso ao e-mail. Vale
  no agente geral e no modo modelo do pi, não no `claude_code`. O agente não envia e-mail: ele
  rascunha, e o dono envia pelo próprio Gmail. O conteúdo dos e-mails lidos chega ao modelo e pode induzi-lo a um envio, e um
  e-mail enviado não volta; a confirmação só no texto da instrução não basta. O envio pelo agente só volta com uma aprovação do
  destinatário, assunto e texto exatos feita fora do alcance do modelo e cobrada no código. Repetir a mesma chamada não cria
  outro rascunho. O worker precisa de `COMPOSIO_API_KEY`.
- **Emenda (spec #534, #536): a conversa com o Gmail não abre a web.** Quem lê e-mail não pode ter, no mesmo lugar, um jeito de
  abrir endereços livres. O turno não recebe leitura de página, busca na web nem sub-agente, no agente geral e no modo modelo do
  pi, e o `claude_code`, que traz a própria web e o shell, é recusado sem rodar. A marca é da conversa, e não do turno, porque o
  que foi lido volta no histórico: o `/email` a grava antes de o agente rodar e de qualquer e-mail ser lido, ela não se desliga, e vale também para a conversa que já
  tinha usado a web. Nenhum papel é montado nela, qualquer que seja o que a roteadora responda. O agente diz que ali não abre
  páginas e sugere uma conversa nova. Separar o papel que pesquisa do que lê o app ([ADR 0051](./0051-papel-do-agente-escolhido-pelo-jev.md))
  fica como está.
