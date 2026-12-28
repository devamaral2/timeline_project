---
status: accepted
date: 2026-12-25
---

# Provedores é o lugar das chaves; o Vault só mostra; as chaves de acesso ficam sem tela

Pedido do dono do repo em 25/12/2026. Muda as telas da [ADR 0066](./0066-vault-com-par-de-chaves.md) (Vault) e da
[ADR 0060](./0060-chave-de-acesso-da-pessoa.md) (chaves de acesso). A cifra, as rotas e as regras das duas continuam.

## Contexto

Havia duas telas que salvavam a mesma chave ("Modelos e agentes" e "Vault"), com textos e campos diferentes, e uma terceira, "Chaves de
acesso", com o nome parecido e outro assunto. Na primeira, o campo só aparecia depois de um botão "Colar", o serviço que não estava entre
os três sugeridos ficava atrás de "Ver todos os serviços", e o Claude Code do computador que roda o app não aparecia como ligado. O modelo
padrão e a entrada de Agentes ocupavam o topo de uma página sobre serviços.

## Decisão

1. **A página se chama "Provedores"** (`/{userId}/provedores`) e mostra todos os serviços: Ligados, Para ligar (os modelos do computador
   primeiro, por não pedirem chave) e Ferramentas dos agentes (Composio, Exa, Firecrawl, GitHub, ai-memory). Não há lista curta.
2. **O campo da chave fica à vista** na linha aberta, para salvar e para trocar. Qualquer pessoa logada salva as próprias chaves; quem
   veio pelo link da agenda não vê a página.
3. **O Claude Code do computador que roda o app** conta como ligado na linha da Anthropic, ao lado dos programas dos computadores
   relatados ([ADR 0090](./0090-computadores-da-pessoa-relatados-pelo-app.md)). A página sabe dele pela conexão `claude_code` da lista de modelos.
4. **O Vault é consulta**: as chaves salvas, com o final e a situação. Não tem campo nem botão de salvar.
5. **O modelo padrão e o saldo grátis ficam em Agentes**, que ganha o link próprio em Configurações. O erro de modelo aposentado leva a
   Agentes; o de chave, a Provedores.
6. **As chaves de acesso ficam sem tela.** As rotas do auth e do web continuam, as chaves já criadas valem, e o runbook do MCP
   (`docs/runbook/mcp.md`) diz como criar e revogar pela API.

## Consequências

- Ligar um agente de fora pelo MCP exige o terminal. É um passo raro, e o runbook tem os comandos.
- Uma ferramenta nova que peça chave entra em `VAULT_KEY_NAMES` e em `TOOL_NAMES` (`apps/web/src/lib/providers/services.ts`).

## Atualização (25/12/2026): a chave do Composio também se salva em Conexões

Mandar a pessoa de Conexões a Provedores para colar uma chave que só serve a Conexões não fazia sentido (pedido do dono). Volta a valer
o item 10 da [ADR 0055](./0055-vault-chaves-da-pessoa-cifradas-no-banco.md): **sem chave em uso, a tela Conexões (e o detalhe de um
serviço) mostra o campo dela**, com o link da página do Composio que dá a chave. Salva, a tela diz que está conferindo e, aceita, lê
sozinha as contas já ligadas e o catálogo; recusada, diz e espera outra. A chave que valia e passou a ser recusada também é dita na tela.

É a mesma chave do vault e a mesma rota (`PUT /api/ai/vault/composio`).
As chaves dos provedores de modelos e das outras ferramentas seguem só em Provedores.

## Atualização (26/12/2026): o Composio sai de Provedores e o Vault remove chaves

Pedido do dono do repo. Muda os itens 1 e 4 e a atualização acima.

- **O Composio não é um provedor de modelos**: a chave dele não aparece mais em Provedores, nem na busca. Conexões é o único lugar que a
  salva: sem chave, mostra o campo; com chave em uso, a seção "Chave do Composio" mostra o final dela, com "Trocar" e "Remover". Trocada,
  as contas e o catálogo são relidos, porque o projeto pode ser outro; removida, a tela volta a pedir uma. Os avisos de chave recusada
  apontam para Conexões.
- **O Vault remove qualquer chave salva**, com a mesma confirmação de Provedores. Continua sem campo: salvar e trocar é em Provedores ou,
  para o Composio, em Conexões, e a tela tem o link das duas.
- Exa, Firecrawl, GitHub e ai-memory seguem em "Ferramentas dos agentes", em Provedores: não têm outra página onde salvar a chave.

## Atualização (27/12/2026): outros provedores se ligam em Conexões

O provedor que a pessoa acrescenta com o endereço dela, fora do catálogo, fica em Conexões, com a chave
([ADR 0098](./0098-provedores-que-a-pessoa-acrescenta-em-conexoes.md)). Os do catálogo seguem em Provedores.
