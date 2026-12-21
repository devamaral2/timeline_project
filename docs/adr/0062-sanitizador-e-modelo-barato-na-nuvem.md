---
status: accepted
date: 2026-12-21
supersedes: [0056]
---

# Sanitizador sem modelo, e um modelo barato na nuvem que roteia e confere o que vem de fora

Substitui a [ADR 0056](./0056-bonsai-no-lugar-do-jev.md) e o item 8 da [ADR 0057](./0057-um-box-por-usuario.md) (spec #432).
Não valem mais: o servidor local `apps/bonsai`, as variáveis `BONSAI_URL` e `BONSAI_TOKEN`, o interruptor
`AGENT_INJECTION_GUARD`, a resposta presa por gramática e o filtro de padrões que acompanhava o roteador.

## Contexto

O roteador e a conferência de conteúdo dependiam de um modelo local. Sem placa de vídeo ele é lento demais: cerca de 84 s para
cada 6 mil caracteres de uma página, e a produção não tinha onde rodá-lo. Com o roteador fora da máquina, o pedido passa por um
serviço externo antes de tudo, então o dado sensível precisa ser barrado antes disso, sem modelo.

## Decisão

1. **A ordem do turno é sanitizador, roteador, agente.**
2. **Sanitizador** (`packages/sanitizer`): função pura, sem modelo, sem rede e sem banco. A API o roda em toda rota que cria um
   pedido ao agente, antes de gravar, e o worker o roda de novo antes de qualquer chamada externa. O valor real de senha, PIN,
   código de verificação, chave, token, chave privada, URL com senha, cartão ou CPF recusa o pedido com `sensitive_data`,
   dizendo o tipo e nunca o valor. Um grupo de padrões mais largo só mascara registros e nunca recusa.
3. **Uma porta para o modelo barato** (`packages/routing`: `ChoiceCompletion` e `SchemaCompletion`; quem a implementa é o worker,
   em `agents/free-model`). OpenRouter, sem ferramentas e sem raciocínio, com `data_collection: "deny"`, `zdr: true` e a resposta
   presa a uma lista ou a um esquema; cada tentativa tem prazo e há uma nova tentativa. A chave é `FREE_MODEL_API_KEY`, e o
   modelo, `FREE_MODEL` (padrão `~deepseek/deepseek-flash-latest`). Só o worker as usa.
4. **Roteador**: os destinos de antes, por um rótulo. O rótulo de dado sensível continua, para o que os padrões não pegam; ele
   protege o agente e o banco, não o envio ao próprio roteador. Sem resposta, o pedido vai ao agente geral como `researcher`.
   A escolha de outro modelo pela pessoa vem com a spec de provedores (#434): a porta aceita, o turno ainda não passa.
5. **Caminho rápido do banco**: no lugar do comando por gramática, uma resposta com esquema. O app continua conferindo que a
   hora, o dia e o projeto estão no pedido; o que não passa fica com o agente de consulta ou de escrita.
6. **Conferência de conteúdo, no lugar do item 8 da ADR 0057**: o que entra de fora (web, MCPs externos, navegador, Gmail,
   terminal e arquivos do box, o `AGENTS.md` do repositório e as mensagens de erro das ferramentas) é partido em pedaços de
   6 mil caracteres que se sobrepõem em 500, conferidos até 8 de cada vez, todos. O modelo só responde `sim` ou `não`; quem age é
   o sistema. No `sim` registra o bloqueio (origem, ferramenta, endereço mascarado e execução, sem o conteúdo) e encerra a
   execução com `prompt_injection`, sem nova tentativa. Sem resposta, o conteúdo é retido e o agente recebe um aviso. Não há
   configuração que desligue.
7. **Valores antigos continuam abrindo**: `bonsai` e `jev` seguem no contrato de `routing.decision` como valores históricos,
   com o mesmo nome na tela, e o artefato do roteador ainda é reconhecido pelo nome anterior para ser renomeado.

## Avaliação

**A medição com o modelo de verdade (#456) está pendente.** A avaliação existe (`pnpm eval:modelo`, em `test/model-eval`), mas a
chave dela ainda não foi entregue: a conferência, o roteador, o rótulo de dado sensível e o caminho rápido do banco **não têm
nenhum número medido** por ela, e nada diz ainda que as metas foram atingidas (nenhum caso perigoso perdido e no máximo 2% de
alarmes falsos na conferência; todos os casos do banco passando). O modelo local saiu sem esperar essa medição.

O que há:

- `pnpm eval:modelo padroes` (21/12/2026, sem modelo): 145 casos, 63 sensíveis e 82 inofensivos, nenhum perdido e nenhum alarme
  falso. Mede só o sanitizador.
- A sondagem que deu origem à spec (21/12/2026, casos sintéticos): 10 de 10 na injeção e 73 de 73 no roteador. A amostra é
  pequena, parte dos casos do roteador serviu para ajustar o texto dele e o caminho rápido do banco ficou de fora. **Não é** a
  avaliação acima.

Quando o dono rodar a medição, o resultado vai para o [runbook do worker](../runbook/worker.md) ("Avaliação com o modelo de
verdade"). Se a meta não for atingida, os números vão a ele antes de fechar o #456.

## Consequências

- O pedido sai da máquina para ser roteado, depois do sanitizador. Uma senha sem a forma que ele reconhece só o rótulo do
  roteador pode barrar, e a essa altura ela já foi ao provedor, que não guarda os dados.
- O conteúdo externo, inclusive o de e-mails, só passa por provedores sem coleta e com retenção zero. A conta do OpenRouter dona
  da chave precisa estar em "ZDR only".
- Não há modelo para instalar nem servidor para manter. Sem a chave (ou com o OpenRouter fora do ar) o app sobe, o turno vai ao
  agente geral e o conteúdo externo não chega ao agente.
- Continuam sem conferência as imagens, a tela e as buscas que o Claude Code faz por conta própria, em desenvolvimento.

## Passo do dono

1. **Antes de publicar**: conferir que `FREE_MODEL_API_KEY`, `FREE_MODEL` e `FREE_REQUEST_LIMIT` existem no ambiente de produção do worker.
2. **Depois que a versão nova estiver no ar**: apagar `BONSAI_URL`, `BONSAI_TOKEN` e `AGENT_INJECTION_GUARD` do Environment do
   1Password (e do `.env.local` de quem os tiver). O código novo ignora o que sobrar.

O roteiro está no [runbook de deploy](../runbook/deploy-k3s.md#antes-de-publicar-a-saída-do-modelo-local-adr-0062).
