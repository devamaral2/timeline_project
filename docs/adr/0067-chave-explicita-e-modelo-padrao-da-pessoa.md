---
status: accepted
date: 2026-12-21
---

# Chave sempre explícita, uma função que decide o modelo e o padrão da pessoa: nenhuma chave de provedor vem do ambiente

> Emendada pela [ADR 0075](./0075-o-roteador-escolhe-entre-os-agentes-da-pessoa.md): o modelo do agente vem na frente da ordem do
> item 2.

Fecha a spec #434 (ticket 10/10, #487). Conclui o que o [Vault](./0066-vault-com-par-de-chaves.md) começou
([ADR 0055](./0055-vault-chaves-da-pessoa-cifradas-no-banco.md)) e fica ao lado do [uso grátis](./0068-uso-gratis.md). Substitui o
que as ADRs [0019](./0019-modo-modelo-no-chat.md) e [0040](./0040-fluxos-de-ia-como-execucoes-de-agente.md) diziam sobre o
provedor e o modelo virem da instalação.

## Contexto

O provedor e o modelo do agente eram escolhidos pelo dono, na configuração da instalação: `AGENT_LLM_PROVIDER` e `AGENT_LLM_MODEL`
diziam qual, e `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY` e `OPENAI_API_KEY` davam a credencial. Quem tinha conta em outro provedor
não podia usá-la, partes do app usavam um modelo fixo no código, e as chaves dos serviços externos do agente (`EXA_API_KEY`,
`FIRECRAWL_API_KEY`, `FIRECRAWL_API_URL`, `GITHUB_MCP_TOKEN` e `AI_MEMORY_URL`, que trazia usuário e senha no endereço) eram do
dono e valiam para todos. As tickets 1/10 a 9/10 puseram o caminho da pessoa ao lado do antigo; esta tira o antigo.

## Decisão

1. **A chave é sempre explícita.** O worker entrega ao pi a chave que saiu do Vault da pessoa para aquela execução e um contexto que
   não lê ambiente nem arquivos (`resolveProviderModel`, `NO_AMBIENT_AUTH`). Os cabeçalhos que os SDKs leriam sozinhos do ambiente
   são removidos da requisição. Sem chave no Vault e sem uso grátis, não há credencial. O caminho que lia o ambiente
   (`resolveBuiltinModel`) saiu.
2. **Uma função só decide o modelo de cada chamada**, `decideModel` (`@repo/agents/catalog`), na ordem: a escolha da conversa, o
   **modelo padrão** da pessoa, o uso grátis. No worker, `PersonModels` a aplica a toda chamada que fala em nome de alguém (turno de
   conversa, execução avulsa, tarefa agendada, frase de voz, edição por IA, cálculo de alimento, formatação de transcrição e guia
   das Conexões). Não há modelo fixo no código (`test/arquitetura/modelo-fixo.test.ts`).
3. **O padrão é da pessoa.** Provedor, modelo e esforço ficam no `app.db` (`GET`/`PUT /api/ai/default-model`), e o roteador pode ter
   o seu (`/api/ai/router-model`). A primeira chave ligada define o padrão quando ainda não há escolha. Um padrão que não dá para
   usar (sem chave, recusada, modelo aposentado) **falha com o erro próprio** (`model_key_missing`, `model_key_refused`,
   `model_retired`), com uma mensagem que leva a Configurações → Provedores. Nunca troca de provedor em silêncio.
4. **As variáveis saem.** `AGENT_LLM_PROVIDER`, `AGENT_LLM_MODEL`, `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`,
   `EXA_API_KEY`, `FIRECRAWL_API_KEY`, `FIRECRAWL_API_URL`, `GITHUB_MCP_TOKEN` e `AI_MEMORY_URL` saem do código, do carregador, da lista
   em transição (#451, a entrada `434`), dos manifestos, do `turbo.json`, do `.env.example`, do `env.tmpl` e dos runbooks. Ficam
   `FREE_MODEL_API_KEY`, `FREE_MODEL` e `FREE_REQUEST_LIMIT` (uso grátis, ADR 0068).
5. **Os serviços externos usam a chave da pessoa**, no Vault, enviada só em cabeçalho (`vaultKey` em `config/mcp.json`). O endereço
   do ai-memory (`https://memory.braidapp.site/mcp`) é configuração versionada, **sem usuário, senha nem token**, porque o repositório
   é público; a credencial nunca vai no endereço.
6. **Dois testes seguram isso.** `test/arquitetura/chaves-de-provedor.test.ts` falha se um dos dez nomes voltar ao código, à
   configuração ou a um runbook (fora o da volta de release), ou se o endereço de um MCP externo trouxer usuário, senha, variável ou
   parâmetro de credencial. `test/agent-runs/default-model.test.ts` põe os dez nomes no ambiente de uma execução de ponta a ponta e
   prova que nenhum chega ao provedor nem liga um provedor na API.

## Consequências

- Subir o app (`pnpm dev`, worktree nova, login de teste, testes de ponta a ponta) não pede nenhuma chave de provedor: o
  Environment antigo deixa de ser obrigatório em desenvolvimento, e os pares novos (`auth_dev`, `api_dev` e `worker_dev`) bastam. Sem
  chave nenhuma, o app sobe, e quem tenta falar com o agente lê "Falta a chave do provedor… Salve a chave em Configurações →
  Provedores" (ou "Nenhum modelo padrão escolhido").
- **Antes de publicar, cada pessoa, inclusive o dono, precisa salvar as próprias chaves no Vault.** O que se apaga no 1Password fica
  para depois da publicação estável. A volta para a release anterior só funciona enquanto os nomes existirem lá
  ([runbook](../runbook/deploy-k3s.md), "Saem as chaves de provedor e de serviço do ambiente").
- O dono perde a chave "da instalação" que servia a todos; quem quiser que o app pague a conta de alguém usa o uso grátis, que tem
  contagem e limite.
- Um provedor novo do pi aparece no catálogo sem mudança de configuração: a chave é a que a pessoa salvar, com o id do provedor como
  nome.
