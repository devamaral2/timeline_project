---
status: accepted
date: 2026-12-22
---

# Duas formas de usar um modelo: o Pi do app, com chave ou assinatura permitida, e os agentes já instalados na máquina da pessoa

Completa a [ADR 0067](./0067-chave-explicita-e-modelo-padrao-da-pessoa.md) (a chave é da pessoa) e estende a
[ADR 0032](./0032-chat-local-do-claude-relatado-pelo-desktop.md) (o chat com o `claude` da máquina) a outros agentes.

> Emendada pela [ADR 0089](./0089-opencode-da-maquina-pelo-acp-e-permissao-que-o-app-nunca-concede.md) (#528): o primeiro agente da
> máquina além do Claude Code é o OpenCode, pelo ACP (`opencode acp`). O item 4 vale como está (programa oficial, sem modificá-lo,
> login feito pela pessoa no programa, credencial que o app nunca lê), com uma regra a mais: o app só abre a conversa se conseguir
> fazer o programa perguntar antes de agir, e passa a ele só o ambiente de que precisa.

> Emendada pela [ADR 0091](./0091-modelos-locais-rodam-na-maquina-pelo-llama-server-e-o-servidor-nao-os-usa.md) (#530): um modelo que
> roda na máquina (`llama-server`) não é um agente instalado: não vai no relato dos programas do computador (ADR 0090), só nos modelos
> da máquina (#532), e o servidor nunca o carrega nem o usa.

## Contexto

O Pi sabe entrar em provedores com chave de API e com a conta de uma assinatura. O app oferecia todos os provedores de chave única do
Pi, sem separar a chave paga por uso da chave de um **plano de assinatura**. Os termos dos planos foram lidos em 2026-12-22: a maioria
só vale em ferramentas de programação, no computador de quem assina, e recusa o servidor de um app.

## Decisão

1. **O Pi do app, no servidor, usa chave de API paga por uso**, uma por pessoa, guardada no Vault. Vale para os modelos e para os
   serviços (Exa, Firecrawl, GitHub, ai-memory e Composio).
2. **As assinaturas do Pi do app são três**: ChatGPT, Grok (SuperGrok ou X Premium) e OpenCode Go. Cada uma só liga no servidor com a
   condição dela cumprida:
   - **OpenCode Go**: já funciona, com a chave do plano. Os termos não dizem se um app hospedado pode usá-la; falta a confirmação deles.
   - **ChatGPT**: o login aberto vale para app de código aberto que roda na máquina da pessoa. O app hospedado precisa da aprovação da
     OpenAI. Sem ela, a assinatura é usada pelo Codex da máquina (item 4).
   - **Grok**: a xAI anuncia o login em agentes de código aberto, inclusive em servidor, mas não publica como outro app o obtém. Falta a
     confirmação deles. Sem ela, vale o item 4.
3. **Os outros planos com chave saem do catálogo**: Kimi For Coding, Z.AI Coding (global e China), Qwen Token Plan (os quatro) e Xiaomi
   Token Plan (os três). A chave paga por uso de Moonshot e Xiaomi continua.
4. **Os agentes instalados na máquina da pessoa** são a segunda opção. O app do computador inicia o programa oficial, sem modificá-lo,
   conversa com ele e relata cada turno à API, como já faz com o Claude Code. O login é feito pela pessoa no próprio programa: o app nunca
   pede, lê, guarda nem envia essa credencial. O que o plano da pessoa permite continua sendo regra do provedor.
5. **O computador do app para esses agentes** (a tela da [ADR 0065](./0065-tela-no-box-e-um-navegador-so.md)) é desejado e fica para uma
   spec própria: o agente da máquina entraria pelo auth, com a chave de acesso da pessoa, e nunca direto no box.

## Consequências

- O catálogo passa de 35 para 25 provedores de chave. Quem tinha salvado a chave de um dos dez planos deixa de vê-lo.
- Um plano novo do Pi aparece no catálogo sozinho; o teste da lista (`offered-providers.test.ts`) falha e obriga a ler os termos antes.
- Não há login por assinatura no app enquanto as condições do item 2 não forem cumpridas.

## Alternativas rejeitadas

- **Usar no servidor o login de assinatura que o Pi traz pronto**: a permissão é dada a cada aplicativo, não à biblioteca.
- **Guardar no Vault o login do Claude, do ChatGPT ou de outro plano**: os termos do Claude e do ChatGPT proíbem.
