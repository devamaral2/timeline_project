---
status: accepted
date: 2026-12-27
---

# A pessoa acrescenta outros provedores de modelos em Conexões, sem o Composio

Pedido do dono do repo em 27/12/2026, com o exemplo de um provedor próprio já usado no pi (`~/.pi/agent/models.json`: nome, endereço,
chave e modelos). Emenda a [ADR 0094](./0094-provedores-e-o-unico-lugar-das-chaves.md) e a decisão 6 da
[ADR 0066](./0066-vault-com-par-de-chaves.md).

## Contexto

O catálogo de provedores é o do pi instalado, com os endereços dele. Quem tem um serviço compatível com a API da OpenAI fora dessa lista
não tinha como usá-lo no app. A tela Conexões, sem a chave do Composio, só pedia essa chave.

## Decisão

1. **A seção "Outros provedores" fica em Conexões** e não depende do Composio: aparece com ou sem a chave dele, e também quando a leitura
   das contas falha. A pessoa informa o nome, o endereço, a chave e os modelos (o identificador e, se quiser, um nome).
2. **Só o formato `openai-completions`**, com a chave em `Authorization: Bearer`. Outros formatos entram quando alguém precisar.
3. **O provedor mora em `custom_providers` (`app.db`)**, por pessoa, com o id `custom-` seguido de um ULID em minúsculas. A chave é do Vault, com esse id como nome:
   mesma cifra, mesma rota, mesma conferência no worker. O primeiro modelo da lista é o que confere a chave, e ela só vale se a resposta
   for uma conversa: um site qualquer também responde 200.
4. **O endereço não muda depois de salvo.** Trocar o endereço mandaria a chave guardada a outro lugar sem a pessoa colá-la de novo.
   Para outro endereço, ela acrescenta outro provedor. O nome e os modelos mudam.
5. **O endereço é público, em `https`, na porta 443**, em desenvolvimento também. A API confere a forma; o worker confere o que o nome
   resolve a cada pedido, conecta ao endereço que conferiu e não segue redirecionamento (`packages/agents/src/public-fetch.ts`).
6. **Os modelos entram na decisão única de modelo**: seletor do chat, modelo padrão, agentes e tarefas agendadas. O Roteador fica
   de fora: só aceita o OpenRouter, onde dá para exigir que nada seja guardado. O app não sabe
   o tamanho do contexto nem o preço deles: usa um tamanho prudente e não mostra custo.
7. **Remover o provedor apaga a chave.** Uma execução antiga, que só guardou o id, mostra "Provedor seu, de Conexões".
8. No máximo 10 provedores por pessoa e 20 modelos em cada um.

## Consequências

- Um modelo que roda na rede da pessoa não entra por aqui: para isso há os modelos no computador
  ([ADR 0091](./0091-modelos-locais-rodam-na-maquina-pelo-llama-server-e-o-servidor-nao-os-usa.md)).
- O serviço de fora recebe a conversa inteira, como qualquer provedor que a pessoa liga. O app não tem contrato com ele.
