---
status: accepted
date: 2026-12-25
---

# O turno do modelo local pode ser pedido pelo web, por ordens que o computador busca e aceita

> Substituída em parte pela [ADR 0107](./0107-o-modelo-do-computador-e-um-provedor-do-agente.md): o turno por ordens, o aceite e a conversa `local-model` saíram. Ficam o catálogo em JSON, os pedidos de
> baixar e o long poll das ordens, que leva as pastas e o que o agente pede ao modelo.
>
> Emendada pela [ADR 0102](./0102-pasta-do-computador-aberta-de-longe-como-projeto.md): o mesmo long poll leva os pedidos de pasta (`folders` e `link_folder`), que são
> respondidos em vez de aceitos e não são gravados.

Pedido do dono: os modelos do computador se instalam direto do web (Bonsai 2 9B, Bonsai 2 4B e os outros do catálogo) e, ao escolher um
modelo instalado, o `llama-server` roda **com aquele modelo** no computador da pessoa e a resposta aparece no web. **Substitui** as
regras de que "a conversa com esses modelos é no app do computador" e de que o grupo "No seu computador" só se lê, das
[ADR 0090](./0090-computadores-da-pessoa-relatados-pelo-app.md) e [ADR 0091](./0091-modelos-locais-rodam-na-maquina-pelo-llama-server-e-o-servidor-nao-os-usa.md),
e acrescenta o relato com `machineId` e o `draft` à [ADR 0032](./0032-chat-local-do-claude-relatado-pelo-desktop.md). O resto do 0091 vale:
o servidor **nunca** baixa, carrega nem roda o modelo; quem o roda é o app `candeia`, e instalar o `llama-server` ainda pede o ok da
pessoa uma vez no app (0091, decisão 13).

## Contexto

Até aqui o web só gravava um **desejo** (baixar, parar) que o app lia no relato, e as conversas locais eram relatadas **pelo desktop**,
depois de a pessoa escrever nele. O web não tinha como pôr uma mensagem na frente do modelo. A API não fala com o computador (ele fica
atrás de NAT e só sai para o servidor); portanto a mensagem tem de esperar o computador buscá-la.

## Decisão

1. **Catálogo num JSON só.** `packages/contracts/src/local-models.json` (id, nome, empresa, `companyId`, repositório, revisão
   fixada, arquivo, tamanho). O C++ o embute na compilação (qrc) e a API o lê para `catalog`. O 0091 (decisão 2) falava em catálogo
   em C++; é este arquivo agora, e `test/arquitetura/modelo-fixo` segue valendo (nenhum modelo no TypeScript). Entram "Bonsai 2 9B" e
   "Bonsai 2 4B". `GET /api/ai/machines` devolve `{ machines, catalog: [{ id, name, company, companyId, bytes }] }`; o catálogo é o que se
   pode instalar, mesmo sem nenhum computador.
2. **O pedido do web.** `POST /api/ai/machines/{machineId}/turns`, **só sessão** (chave de acesso e token por execução levam 403),
   corpo estrito `{ id, modelId, message, projectId?, sessionId? }`. O `id` (UUID do cliente) é o id do turno, o da ordem e o do turno
   no app; numa conversa nova é também o `sessionId` local. Resposta 200 `{ requestId, turnId, created }`. A API confere que a máquina
   é da pessoa, está **ligada** e relata o modelo **pronto**, e então, num passo só: cria (ou continua) a conversa local
   `local-model` e o turno **aberto** (`LocalChats.report`, ADR 0032) e grava a **ordem** (migration `0035`). Erros: 404 máquina
   desconhecida; 409 com `code` `machine_offline`, `model_not_ready`, `conversation_elsewhere` (a conversa é de outra máquina: só
   continua onde está o histórico), `turn_open` e `turn_id_reused`. Texto puro: sem arquivo, ferramenta nem imagem. O texto passa pelo
   sanitizador antes de ler ou gravar qualquer coisa (como toda rota que cria pedido): dado sensível é 400 `sensitive_data`.
3. **A ordem e o estado dela.** `pending → accepted | cancelled | expired`, por pessoa e máquina. Vale 120 s; passado isso nunca roda
   (o aceite recusa, o poll as fecha sozinho e o turno que ela abriu vira `failed` com o motivo legível). Uma ordem aceita **nunca** é entregue de novo, e aceitar de novo só
   repete o "sim". Tipos: `run` (mensagem, modelo, projeto, `resume`) e `stop`.
4. **Entrega por long poll em SSE.** `GET /api/ai/machines/{machineId}/orders` (só sessão): fica aberto ~25 s por computador, manda
   as ordens `pending` (repetidas até o app aceitar) como linhas `data:` e fecha; termina também quando o app desconecta ou o servidor
   desliga, e passa pelo auth gateway como qualquer rota (`longPoll` no registrador de rotas, isento do tempo limite). Um só poll por
   computador: o novo derruba o velho. `POST .../orders/{orderId}/accept` responde `{ accepted: true }` ou
   `{ accepted: false, reason: "expired" | "cancelled" | "unknown" }`. **O app só roda depois do "sim" da API**; ordem expirada ou
   cancelada nunca roda, e o mesmo turno nunca roda duas vezes (o app ainda deduplica por id da ordem e do turno).
5. **Parar pelo web.** `AgentRequests.cancel` de um turno `local-model` o encerra na hora na API e, se a ordem já foi aceita, grava uma
   ordem `stop` que chega ao computador pelo mesmo canal; se ainda estava `pending`, vira `cancelled`. O 409 de "só o computador de
   origem cancela" some para esse programa; os outros programas locais seguem como estavam.
6. **O relato do turno ganha `machineId`.** `PUT /api/requests/local/{sessionId}` **exige** `machineId` para `program: "local-model"`
   (e recusa nos outros): o app o manda em todo relato, o que liga a conversa à máquina que tem o histórico. A leitura traz
   `localMachine` (id da máquina) e, **só enquanto o turno está aberto**, `draft`: o texto parcial (o app o manda em `answer` cerca
   de a cada 1 s). Um turno `failed` mostra o motivo legível (`message`).
7. **No desktop, um objeto sem tela** (`RemoteTurnRunner`) faz o poll com recuo (5 s dobrando até 60 s), aceita primeiro, só então
   abre ou retoma uma `LocalModelSession` (uma por `sessionId`, descartada quando o último turno acaba), relata o parcial e o fim pelo
   `LocalChatReporter`, e obedece `stop`. Falhas (modelo ausente, sem `llama-server`, conversa aberta numa aba da janela, histórico
   que falta no `resume`) viram turno `failed` com motivo legível. Sessões são abandonadas em silêncio se a conta muda.
8. **O que o web faz.** No seletor **da conversa**, um modelo pronto de computador ligado se escolhe e o envio usa a rota nova; um
   computador desligado aparece sem ação, com o motivo ("Desligado: abra o app Candeia nele para usar este modelo."). Nos seletores
   do modelo padrão e dos agentes o grupo continua só de leitura, com a explicação. O balão do rascunho aparece enquanto o turno
   corre, o rótulo diz "X respondendo no seu computador", e a trava de somente leitura sai **só** das conversas `local-model` que
   podem continuar (a máquina do histórico é conhecida). Atalhos (link do YouTube, comandos) não passam pelo modelo local.
9. **Servidor sem poder novo.** A API e o worker continuam sem carregar, baixar nem rodar modelo. A ordem é só um recado; o app decide e
   cumpre, e nada nele ganha credencial.

## Limites conhecidos

- O `llama-server` real não roda em teste; o app e o servidor são provados com o programa e a API falsos.
- Se o computador nunca mais buscar, a ordem `pending` expira (120 s) e o turno fica aberto até a varredura do worker (5 min sem sinal
  de vida) o marcar `interrupted`.
- Dois envios simultâneos à mesma conversa competem; o segundo recebe `turn_open` ou espera.
- Só texto: o painel do chat não tem anexos, então não há o que desligar.

## Consequências

- O 0090 passa a dizer que o web também escolhe o modelo no seletor da conversa; o 0091 passa a dizer que o web e o Android **escrevem**
  nessa conversa quando a máquina do histórico está ligada; o relato do 0032 ganha `machineId` e `draft`.
- Android e fixtures: `machines-list(-empty)`, `machines-models-asked`, `machines-models-list`, `machines-models-texts` e
  `model-picker-local` mudam (`catalog`, textos do grupo, linhas escolhíveis). O Android deve espelhar o catálogo, `sendMachineTurn`, as
  linhas escolhíveis e o texto do grupo, o balão do rascunho e a continuação das conversas `local-model`. O poll de ordens é só do
  desktop.
- Fronteira nova em `docs/fronteiras-de-seguranca.md`: o web pede e o computador só roda depois do "sim" da API.
