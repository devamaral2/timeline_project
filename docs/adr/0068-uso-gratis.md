---
status: accepted
date: 2026-12-21
---

# Uso grátis: quem não tem chave conversa no modelo do app, até um total por pessoa

## Contexto

Com o modelo por pessoa (spec #434, [ADR 0066](./0066-vault-com-par-de-chaves.md)), uma conta nova não faz nada antes de
salvar a chave de um provedor. A spec #436 dá a ela um total de pedidos pagos pelo app, sem que a chave do app possa ser
gasta sem contagem.

## Decisão

1. **Três variáveis.** `FREE_MODEL_API_KEY` (a chave do OpenRouter do app, só o worker), `FREE_MODEL` (o modelo; não é
   segredo) e `FREE_REQUEST_LIMIT` (o total de pedidos grátis por pessoa; não é segredo). A API recebe só as duas últimas. *(Mudado pela [ADR 0071](./0071-api-e-worker-em-dois-pods.md): a API não lê as duas do ambiente; o worker grava a oferta no `agents.db` ao subir e a API lê de lá.)* Sem
   `FREE_MODEL` escrito ou com o limite ausente, inválido ou zero, não há uso grátis, e o terminal avisa.
2. **Um total único por pessoa, que não renova.** Subir `FREE_REQUEST_LIMIT` libera na hora, contando o que já foi usado.
3. **Conta um:** cada mensagem ao agente, por qualquer rota que crie execução. Não contam o título, o resumo da conversa, a
   roteadora, a conferência do que vem de fora, a nova tentativa nem o reenvio do mesmo `clientMessageId`.
4. **Uma decisão só, `decideModel`**, na ordem: a escolha da conversa, o padrão da pessoa, o uso grátis. Um padrão que não dá
   para usar (sem chave, recusado, modelo aposentado) falha; nunca cai no grátis. O grátis também é uma escolha própria do
   seletor (`provider: "free"`), distinta do OpenRouter com a chave da pessoa.
5. **A API decide e registra; o worker obedece.** Todo pedido ganha um **registro de uso** em `agent_usage` (`agents.db`,
   migration `0009`): pessoa, execução, tipo, origem da credencial (`own`, `free`, `admin`), provedor e modelo. O registro, e
   com ele a vaga grátis, nasce **na mesma transação que cria a execução**, antes de qualquer modelo: dois pedidos ao mesmo
   tempo não dividem a última vaga, e o recusado não deixa execução nem conversa. O worker **só usa a chave do app quando o
   registro da execução diz `free`**; ele não decide isso de novo. Apagar a execução ou a conversa não apaga o registro; a conversa apagada com um
   turno aberto conta como cancelamento dele. *(Emendado pela [ADR 0075](./0075-o-roteador-escolhe-entre-os-agentes-da-pessoa.md): quando o agente escolhido tem modelo próprio, o worker decide de novo depois do roteamento e corrige o registro para `own`, com o provedor e o modelo dele. A correção só libera vaga, nunca toma.)*
6. **No limite, a criação responde 403 com `code: "free_limit_reached"`, `used` e `limit`.** Não é 429: esperar não resolve,
   porque o total não renova.
7. **Teto de 30 passos** (`FREE_REQUEST_MAX_STEPS`): as chamadas ao modelo do agente de um pedido grátis, somando os
   sub-agentes e as novas tentativas, contadas no registro. O título e o resumo do histórico não contam. No teto a execução
   falha, sem nova tentativa, com `free_step_limit` e o motivo.
8. **Privacidade e chave.** As chamadas grátis saem pelo OpenRouter com `provider.data_collection: "deny"` e
   `provider.zdr: true`, como as do modelo barato ([ADR 0062](./0062-sanitizador-e-modelo-barato-na-nuvem.md)). A chave chega
   pela config do worker, sai de `process.env` na partida, entra na máscara da execução e nunca vai a processo filho.

9. **A falha nossa devolve a vaga** (`0010`, coluna `refunded_at`): o registro fica, marcado, e o limite deixa de o contar.
   A classificação é uma só, para qualquer tipo de pedido (`packages/agents/src/free-slot.ts`), e a marca é gravada **na
   transação que encerra a execução**, por todos os caminhos (o worker, o cancelamento, as interrupções, o varredor, a
   conversa apagada): a queda no meio desfaz as duas coisas, e o registro marcado não muda de novo.

   | A execução acabou assim | Vaga |
   | --- | --- |
   | concluída (também a que parou numa pergunta) | gasta |
   | `sensitive_data` (sanitizador ou roteadora), `prompt_injection` | gasta |
   | teto: `free_step_limit` e o teto de turnos do agente | gasta |
   | cancelada depois de chamar o modelo do agente (`steps` acima de zero) | gasta |
   | cancelada antes da primeira chamada (`steps` zero) | volta |
   | transcrição: documento pronto, ou cancelada depois da chamada que formata o texto (`steps` acima de zero) | gasta |
   | transcrição: falha, recusa, queda ou varredor, ou cancelada antes da chamada | volta |
   | `free_unavailable`, erro, limite ou prazo do provedor depois das novas tentativas | volta |
   | erro interno do app, interrupções esgotadas, varrida sem sinal | volta |
   | `invalid_input` (texto grande demais, recusado antes de qualquer modelo) | volta |
   | motivo que ninguém classificou | volta, e o terminal avisa |

   A conferência de conteúdo que **não respondeu** não para a execução (o conteúdo fica retido e o agente segue): concluída,
   a vaga é gasta; se a execução falhar depois, vale o motivo da falha. A vaga devolvida não paga mais nenhuma chamada.

## Consequências

- Contam um pedido cada: a mensagem ao agente, a execução do agente geral, **cada disparo de tarefa agendada** (inclusive
  "Executar agora"), **cada transcrição pedida**, **cada frase de voz** e **cada edição por IA** (arquivo, skill, agente).
  Título, resumo, roteadora, conferência, nova tentativa, o guia de conexão e o cálculo de comida nascido de outro pedido
  não contam.
- A vaga é reservada **na criação** (mesma transação que cria a execução), também quando o worker dispara a tarefa agendada.
  Sem saldo: o disparo da varredura nasce já `failed` (`free_limit_reached`, sem nova tentativa, sem registro de uso) e o
  próximo horário segue; "Executar agora" responde 403 e não cria nada. A nova tentativa de um disparo só existe se a vaga
  voltou: um disparo nunca custa dois.
- A transcrição devolve a vaga quando acaba sem documento por falha nossa (falha, recusa, queda, varredor, também a da
  formatação) ou cancelada **antes** de o modelo do app ser chamado; **cancelada pela pessoa depois da chamada, a vaga fica
  gasta**, como no chat (decisão do dono, 22/12: sem isso, pedir e cancelar repetidas vezes gastava o dinheiro do app sem
  gastar o limite). A formatação não tem registro próprio, usa o da transcrição: o passo de cada chamada é gravado nele
  **antes** de a chamada sair (`takeStep` em `openFreeRun`), e é o `steps` acima de zero que `transcriptionSlotVerdict`
  (`free-slot.ts`, chamado por `refundFreeSlotIn`) lê. Uma mensagem que é só o link de um vídeo conta como uma
  transcrição, não também como mensagem: a coluna `counted` (migração 0012 do `agents.db`) marca o registro **coberto**,
  que ainda é grátis (o app paga, os passos contam) mas não entra no total. A transcrição guarda a mensagem que cobriu
  (`covers`, migração 0013): quando ela devolve a vaga, a mensagem **volta a contar** (o turno dela rodou na chave do app),
  salvo se o turno dela mesmo foi devolvido ou se outra transcrição do mesmo link ainda conta. O turno coberto é
  classificado ao acabar em qualquer ordem, então o total nunca passa do limite nem conta o link duas vezes: a transcrição
  cancelada depois da chamada segue contando e a mensagem segue coberta, sem voltar a contar.
- O cálculo de comida nascido de um pedido segue a credencial desse pedido (grátis cobre sem contar; chave própria usa a
  da pessoa). Sem pedido de origem usa o modelo padrão da pessoa; sem chave, o app paga só enquanto ela tem saldo, sem
  gastá-lo.
- Sem saldo e sem chave nenhum caminho gasta o modelo do app: a execução falha com o motivo antes da roteadora e do
  caminho rápido. "Sem chave" é sem chave de **provedor de modelo** aceita e em vigor (`providerKeyStates`): a de serviço
  (Exa, GitHub) e a recusada não contam, e `free-kinds.integration.test.ts` percorre todos os tipos de execução do worker.
- **O administrador não tem limite e usa qualquer modelo do OpenRouter com a chave do app (#492).** O papel vem sempre do
  auth, nunca do cliente, e na dúvida a pessoa é comum:
  - Nos pedidos, a API usa `AuthenticatedUser.admin` (o campo `adm` do crachá do auth, só em sessão, #488; antes o cabeçalho `x-auth-admin`, ADR 0070) e grava no registro
    a origem `admin`: sem vaga, sem total, sem teto de passos. O administrador escolhe outro modelo pela escolha `free` com o
    id do modelo; a API só aceita um que o OpenRouter publicado lista. A pessoa comum que manda outro modelo recebe `403` com
    `code: "admin_only_model"`, também quando a conversa guardou o modelo de quando ela era administradora.
  - O seletor não oferece esses outros modelos (decisão do dono, 2026-12-25): a lista, também a do administrador, só tem os
    provedores que a pessoa ligou e o modelo grátis. Sem isto ela trazia mais de 300 modelos de quem não ligou nada.
    O modelo grátis aparece com o nome e o logo de verdade, preso no alto dos favoritos do seletor, sem aba própria (decisão do dono, 2026-12-25). A API
    segue aceitando a escolha `free` com outro id quando o administrador a manda ou já a tinha guardada.
  - Nos disparos que o worker cria (tarefa agendada, transcrição pedida por um agente, cálculo de comida sem pedido), não há
    pedido nem identidade: o worker pergunta ao auth, a cada disparo e sem guardar a resposta, pela porta interna
    (`POST /internal/admin`, `{ userId }` → `{ admin }`, a mesma regra do cabeçalho, pelo que o banco diz agora). Só pergunta
    quando a chave do app entraria em jogo. Sem `AUTH_INTERNAL_URL` (produção antes do #469), com o auth fora do ar ou
    recusando o worker, a pessoa segue a regra comum, e o terminal avisa.
  - O worker confere de novo, no auth, antes de usar a chave do app com um modelo que **não** é o `FREE_MODEL` de agora; sem
    resposta `sim`, a execução falha com `admin_only_model`, sem nova tentativa, e a chave do app não sai. O registro `admin`
    com o `FREE_MODEL` roda sem essa conferência, sem vaga e sem teto.
  - O cálculo de comida nascido de um pedido do administrador segue o registro dele (coberto, `admin`).
  - O painel de consumo continua fora: o registro tem tudo, mas nada o mostra.
- A API não tem a chave: com o modelo e o limite configurados e sem `FREE_MODEL_API_KEY` no worker, o pedido é contado e
  falha com `free_unavailable`. O worker avisa no terminal ao subir.
- O total por pessoa não limita o gasto do app com muitas contas. **Ponha um teto de gasto na chave do OpenRouter** usada em
  `FREE_MODEL_API_KEY`.
