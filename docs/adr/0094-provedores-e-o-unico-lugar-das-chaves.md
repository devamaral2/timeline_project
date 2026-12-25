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

É a mesma chave do vault e a mesma rota (`PUT /api/ai/vault/composio`): ela continua em Provedores, onde se troca e se remove, e no Vault.
As chaves dos provedores de modelos e das outras ferramentas seguem só em Provedores.
