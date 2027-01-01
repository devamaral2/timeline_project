---
status: accepted
date: 2026-12-24
---

# Os computadores da pessoa são relatados pelo app e guardados por pessoa

Ticket #526, spec #501. Emendada pela [ADR 0093](./0093-turno-do-modelo-local-pedido-pelo-web-por-ordens-ao-computador.md) (a conversa com os modelos do computador também se pede pelo web),
pela [ADR 0100](./0100-modelos-sugeridos-busca-no-ollama-e-exclusao-de-longe.md) (os pedidos ganham `delete` e o modelo a baixar),
e pela [ADR 0102](./0102-pasta-do-computador-aberta-de-longe-como-projeto.md) (a pessoa navega pelas pastas do computador de longe; o relato segue sem caminho nenhum).
Emendada pela [ADR 0101](./0101-candeia-e-o-unico-programa-do-computador-e-fica-aberto.md): o app inicia com o computador e relata também com a janela fechada.
Usa o desenho do relato do [ADR 0032](./0032-chat-local-do-claude-relatado-pelo-desktop.md) e
acompanha o [ADR 0072](./0072-chave-no-servidor-assinatura-e-agentes-da-maquina.md) (os agentes da máquina).

## Contexto

"Provedores" precisa saber, sem pedir nada à pessoa, em quais computadores dela o app `candeia` está aberto e quais
programas de agente (Claude, OpenCode, Codex) cada um tem, com conta ou sem. Só o app sabe. "Computador" já é o ambiente da pessoa
na nuvem (ADR 0065), então a máquina dela precisa de outro termo no código e no glossário.

## Decisão

1. **Termo.** No código e na API é `machine` (`Máquina da pessoa` no glossário); na tela continua "computador". Rotas em
   `/api/ai/machines` (o auth já trata `/api/ai*` como o recurso `agent`; `/api/computer*` é o da nuvem e não se usa).
2. **O app relata, a API guarda.** `PUT /api/ai/machines/{id}` com `{name, os, appVersion, programs[], models[], handledRequestId}` (os dois últimos vêm do #532), um objeto estrito
   (campo extra é 400). O id é um UUID que o app sorteia na primeira vez e guarda; o `machineUniqueId` do sistema não serve (vem do
   sistema, é o mesmo para qualquer programa que o leia e sobrevive à reinstalação). O id é da instalação do app: as contas que
   entram nela relatam o mesmo id, e a API o guarda por pessoa, sem nunca cruzá-lo entre pessoas. Por programa: `program`, `state` (`ready`, `signed_out`, `missing`) e `version`
   (nula só quando falta ou não deu para ler). **Nunca** credencial, e-mail, plano, caminho de arquivo nem usuário do sistema:
   o contrato não tem campo para isso, o nome só aceita letras, números e poucos sinais, e a versão só o que uma versão tem.
3. **O nome pode trazer o usuário.** O app tira o usuário do sistema do nome da máquina antes de enviar (sem diferenciar
   maiúsculas, tudo se o usuário tem 3 letras ou mais, só a palavra inteira se tem menos) e cai em "Meu computador" quando não
   sobra nada. A API não confia nisso: o contrato recusa o que tem `/`, `\`, `@` e `:`.
4. **Guarda por pessoa no `app.db`**, tabela `machines` (migration `0033`), chave `(user_id, id)`: o mesmo id em duas pessoas são
   duas linhas. No máximo 10 por pessoa; uma máquina nova além disso é 409 `machine_limit_reached`, e as que já existem seguem
   atualizando. Repetir o relato é um upsert, nunca duplica. As três rotas são só da sessão da dona (`sessionOnly`: chave de
   acesso e token por execução levam 403); outra pessoa recebe 404 ao remover o que não é dela.
5. **Ligada ou desligada se calcula na leitura**, de `last_seen_at` com o relógio injetado; não há coluna de estado nem varredor.
   O tempo é um só, `MACHINE_OFFLINE_AFTER_SECONDS` (3 minutos, três batidas) em `packages/contracts`, e o web e o Android leem o
   `online` do DTO, com "visto há ..." do `lastSeenAt`. O app bate a cada 60 s (como o chat local), além de relatar ao entrar, ao
   achar uma mudança (olha os programas de novo a cada 5 minutos, e na hora quando algo pede) e ao pedir.
6. **Remover é esquecer.** O app aberto relata de novo no próximo sinal e a máquina volta; o texto da confirmação diz isso. A
   alternativa (uma lista de removidas) pediria outro estado para uma coisa que a pessoa resolve fechando o app.
7. **Falha do relato no app.** 401 espera a sessão; 400 pára até reabrir o app (corpo que o contrato recusa não melhora repetindo);
   o resto (rede, 5xx, 429, 409 do limite) tenta no próximo batimento.
8. **Um caminho só para o programa local.** A linha de cada serviço de "Provedores" mostra o programa local a partir das
   máquinas relatadas, com o comando oficial de entrada quando falta a conta (`claude auth login`, `opencode auth login`,
   `codex login`). O `claude_code` da opção de modelos (ADR 0037, só no ambiente do dono) deixa de ligar o "Claude (local)" na
   página; a chave de modelo segue sendo a dele.
9. **Os modelos entram no mesmo registro (#532).** Ver "Os modelos do computador" abaixo: o relato leva `models` e
   `handledRequestId`, e a resposta é `{machine, requests}`.

## Consequências

- O web e o Android não leem arquivo nem processo da máquina: só o que o app relatou. Uma máquina sem sinal fica desligada na
  lista (com o "visto há") até o app voltar ou a pessoa remover.
- O app só relata programas que sabe usar: a lista que ele recebe hoje tem só o Claude; o #528 a troca pela lista única.
- Android (#527): lê a lista e remove, com as regras e os textos conferidos pelas fixtures `machines-*`; o `claude_code` já não liga o "Claude (local)" lá (`docs/mobile-parity.md`).

## Os modelos do computador (ticket #532, spec #524)

O app relata os modelos que o computador sabe rodar (ADR 0091) no mesmo `PUT`, e a pessoa pede de longe, no web, baixar ou parar
de baixar. O pedido é um **desejo gravado**: a API nunca fala com o computador; o app o lê na resposta do próximo relato.
Nada aqui instala programa nem escolhe arquivo: o web só grava o desejo, e o app decide e cumpre.

### O relato (`PUT /api/ai/machines/{id}`)

`models` é obrigatório (lista, até 24, pode ser vazia) e `handledRequestId` também. Há um formato só: o relato de antes dos
modelos (sem esses campos) é recusado com 400 até o app ser atualizado. Exemplo (também em
`packages/contracts/fixtures/machine-report.json`, conferido contra o schema por teste):

```json
{
  "name": "estacao", "os": "linux", "appVersion": "0.5.0",
  "programs": [{ "program": "opencode", "state": "ready", "version": "2.6.3" }],
  "models": [
    { "id": "gemma-4-e4b", "name": "Gemma 4 E4B", "company": "Google", "companyId": "google", "bytes": 5200000000,
      "fit": "good", "state": "downloading", "downloadedBytes": 2600000000, "failure": null },
    { "id": "qwen-3-4b", "name": "Qwen 3 4B", "company": "Alibaba", "companyId": "alibaba", "bytes": 2500000000,
      "fit": "slow", "state": "available", "downloadedBytes": null, "failure": "no_space" }
  ],
  "handledRequestId": 6
}
```

- `id`: `^[a-z0-9][a-z0-9._-]{0,39}$`, único na lista; é o id do catálogo do ADR 0091. `name` e `company` seguem a regra de
  nome da máquina (letras, números e poucos sinais). `companyId` é o id de empresa do seletor (a marca).
- `bytes`: inteiro de 1 a 2^40. `fit`: `good` (roda bem), `slow` (fica lento) ou `no` (não cabe), pela memória do computador.
- `state`: `available` (para baixar), `downloading` ou `ready`. `downloadedBytes` só existe enquanto baixa (inteiro, até `bytes`)
  e é `null` nos outros estados. `failure` só existe com `available` e diz por que o último pedido não andou: `no_space`,
  `needs_program` (falta o programa que roda o modelo, e instalá-lo pede o ok da pessoa no computador), `does_not_fit` ou `failed`.
  Some quando o app tenta de novo ou o modelo muda de estado.
- **Nunca** caminho de arquivo, usuário, URL de download nem dado da pessoa: o corpo é estrito e não há campo para isso.
- Mandar `models` completo a cada relato: a API troca a lista inteira. Um modelo que sai da lista perde o pedido dele.

### A resposta

```json
{
  "machine": { "id": "...", "name": "estacao", "...": "...", "models": [{ "id": "qwen-3-4b", "...": "...",
    "request": { "id": 7, "action": "download", "requestedAt": "2026-12-24T11:58:00.000Z" } }],
    "online": true, "lastSeenAt": "2026-12-24T12:00:00.000Z" },
  "requests": [{ "id": 7, "modelId": "qwen-3-4b", "action": "download" }, { "id": 8, "modelId": "gemma-4-e4b", "action": "stop" }]
}
```

`requests` são os pedidos pendentes e ainda válidos, do mais antigo ao mais novo (`id` crescente). O exemplo completo está em
`packages/contracts/fixtures/machine-report-result.json`.

### A regra do desejo

- **Um pedido por modelo, o último vence.** Pedir baixar e depois parar troca a linha; não há fila. O web chama
  `PUT /api/ai/machines/{id}/models/{modelId}/request` com `{ "action": "download" | "stop" }` (só da dona da máquina, sessão;
  chave de acesso e token por execução levam 403) e recebe `{ machine }`. 404 se a máquina não é dela ou o modelo não está no
  último relato (`model_not_on_machine`); 409 `model_does_not_fit` ao baixar o que o relato diz que não cabe.
- **Idempotente:** parar o que não baixa, baixar o que está pronto ou repetir o pedido já gravado não muda nada.
- **Id por máquina, que nunca volta:** cada pedido novo leva `request_seq + 1` da máquina. Repetir o relato não o muda.
- **Quem resolve é o app, por id, não por tempo.** `handledRequestId` é o maior id que o app já tratou. Na mesma transação do
  relato, a API apaga os pedidos com `id <= handledRequestId`, os vencidos e os de modelos que saíram da lista, e devolve o que
  sobrou. O pedido pendente volta em **todo** relato até o app o confirmar: se a resposta se perde, ele é entregue de novo.
  Um app que acabou de ser instalado manda `handledRequestId: 0`; um app que perdeu o estado local pode mandar o maior `id` que
  recebeu, sem nunca fazer a API recuar o contador.
- **Validade:** 24 horas (`MACHINE_REQUEST_VALID_SECONDS`), contada na leitura (sem varredor). Pedido vencido não é entregue nem
  aparece no web.
- **O desfecho é o estado relatado**, não uma resposta: o app cumpre, e o relato seguinte mostra `downloading`, `ready` ou
  `available` com `failure`. O web nunca marca um modelo como baixando por conta própria.

### O que o app do computador cumpre

1. Lê `requests` da resposta de cada relato, cumpre cada pedido e, no relato seguinte, manda `handledRequestId` com o maior `id` que
   tratou (também os que recusou ou que não faziam nada).
2. `stop` num modelo que não baixa é um não-fazer: confirma e segue. `download` num modelo `ready` ou já baixando também.
   `stop` só para um download; nada apaga arquivo nem escolhe modelo para uso.
3. Se não puder cumprir (sem espaço, não cabe, falta o programa), confirma o pedido e relata `failure` no modelo. Instalar o
   programa que roda o modelo continua pedindo o ok da pessoa no computador (ADR 0091).
   Enquanto o ok não vem, o modelo segue com `needs_program`; o app guarda o pedido e a janela pergunta.
4. Guarda o maior `id` tratado por pessoa (a API conta os pedidos por pessoa e computador) e não refaz um pedido que voltou.
5. Relata a cada batimento (60 s, item 5) e, sem esperar por ele, cerca de 1 s depois de confirmar um pedido ou de um modelo mudar de estado
   (o progresso em bytes vai só no batimento), e o web relê a lista a cada 10 s nessas horas
   (30 s no resto).

### O que a pessoa vê

No web, "Provedores" ganha a linha "Modelos no computador" (estado, percentual, "Baixar" e "Parar"; sem computador, como
instalar o app) e o seletor de modelo mostra a aba "Computador", com os modelos instalados e os que dá para instalar. No seletor da conversa os
instalados num computador ligado se escolhem e a mensagem vai ao computador; nos do modelo padrão e dos agentes só se leem, com a explicação
(ADR 0093 substitui a regra de que a conversa com eles é só no app do computador). O pedido a um computador desligado é aceito e vale 24 horas. As
fixtures `machines-models-*` e `model-picker-local` levam o mesmo para o Android (#533).
