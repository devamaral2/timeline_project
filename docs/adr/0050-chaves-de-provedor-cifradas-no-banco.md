---
status: accepted
date: 2026-12-17
---

# Chaves de provedor: a pessoa cadastra a própria chave, cifrada no `app.db` com uma chave mestra

Acrescenta a tela **Chaves** (Configurações → Chaves, `/{userId}/chaves` no web e a tela equivalente no Android), onde a
pessoa cola a chave de API de cada provedor a que tem acesso (OpenRouter, Anthropic, OpenAI…). O worker usa essa chave nas
execuções dela. A chave do ambiente passa a valer só para o dono.

## Contexto

Hoje cada chave de provedor é uma variável de ambiente que vem do 1Password (`OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`,
`OPENAI_API_KEY`). Ela vale para a instalação inteira: todo usuário gasta a conta do dono, e ninguém liga um provedor sem
acesso ao cofre e um novo deploy. O catálogo de modelos (`providerKeysFromEnv` em `packages/agents/src/model-catalog.ts`)
liga um provedor no seletor só quando a variável existe. No worker, o pi lê a chave do ambiente porque ninguém passa o
`getApiKey` do `assembleAgent`.

A chave precisa ser usada **sem a pessoa presente**: uma tarefa agendada (ADR 0036) dispara de madrugada. Isso exclui os
esquemas em que só a senha da pessoa abre a chave (cofre pessoal zero-knowledge, como o gerenciador de senhas do Bitwarden):
o servidor precisa conseguir decifrar sozinho.

Três caminhos foram comparados:

1. **Chave cifrada no banco com uma chave mestra fora dele** (o que fazem n8n, Zapier, Dify): nenhum serviço novo.
2. **Cofre dedicado** (OpenBao/Vault, Infisical): auditoria por acesso e políticas por processo, mas mais um serviço no k3s,
   com backup, upgrade e o destravamento (*unseal*) a cada reinício. Se o cofre cai, nenhum agente roda.
3. **Bitwarden Secrets Manager**: o caminho 2 hospedado por terceiros, uma dependência de rede a cada turno e um segundo
   cofre ao lado do 1Password, que a stack já usa.

## Decisão

1. **Caminho 1: AES-256-GCM no `app.db`, chave mestra no ambiente.** A tabela `provider_keys` (migration em
   `packages/domain`) guarda, por `(user_id, provider)`: `ciphertext`, `nonce` (12 bytes aleatórios por gravação),
   `key_version`, `hint` (os quatro últimos caracteres), `validated_at`, `created_at` e `updated_at`. O dado autenticado
   (AAD) do GCM é `user_id:provider`: um texto cifrado copiado para a linha de outro usuário ou de outro provedor não
   decifra. A chave em texto nunca é gravada.
2. **A chave mestra é um segredo novo do 1Password**, `PROVIDER_KEYS_MASTER`, no formato `v1:<32 bytes em base64>` e com
   mais versões separadas por vírgula durante uma troca. A primeira é a que cifra, e qualquer uma decifra a linha da sua
   versão. Ela entra no escopo `api-runtime` (API e worker moram no mesmo contêiner, ADR 0038) e em nenhum outro, nunca no
   web nem no auth. Sem ela, a tela diz que as chaves não estão configuradas, as rotas de escrita respondem 404 e tudo
   funciona como hoje, pelo ambiente.
3. **A cifra mora num pacote puro, `packages/provider-keys`**: cifrar, decifrar, ler o chaveiro e mascarar, só com
   `node:crypto`, sem DB, `@repo/domain`, `@repo/agents` ou pi. O repositório da tabela, em `packages/domain`, só vê
   bytes cifrados. Os dois se juntam nos apps. A fronteira vai para o `test/arquitetura`.
4. **A chave só entra, nunca sai.** As rotas ficam em `/api/settings/provider-keys` e exigem sessão autenticada (o
   visitante do link da agenda fica de fora):
   - `GET`: os provedores do catálogo, cada um com `configured`, `hint`, `validatedAt` e `source` (`user` | `env` |
     `none`). Nenhum campo traz a chave.
   - `PUT /:provider` com `{ value }`: primeiro a API testa a chave numa chamada barata ao provedor (OpenRouter
     `GET /api/v1/key`, Anthropic e OpenAI `GET /v1/models`). Se o provedor recusa (401/403), responde 422 e não grava.
     Se o provedor não responde, grava com `validated_at` nulo e avisa. Gravar de novo substitui.
   - `DELETE /:provider`: apaga a linha. Fica valendo a chave do ambiente, se houver.
5. **Só o dono usa a chave do ambiente.** O dono é o de `AGENT_CONFIG_OWNER_USER_ID` (ADR 0004), e a API e o worker o
   leem a cada resolução. Para ele, vale a chave dele quando existe e, senão, a do ambiente. Os outros usuários só usam a
   própria chave: sem ela, o provedor não aparece no seletor, e o modo modelo responde 404 a quem não tem nenhuma. Sem
   `AGENT_CONFIG_OWNER_USER_ID`, ninguém usa a chave do ambiente. Antes, todo usuário gastava a conta do dono. Uma chave
   do ambiente que vazasse para outra pessoa seria cobrada do dono sem ele saber, e o app não tem limite de gasto por
   usuário.
6. **O worker resolve a chave por execução, e o resolvedor é a única fonte.** Hoje a credencial sai do registro de
   modelos do pi (`models.getAuth` em `resolveBuiltinModel`), que lê o ambiente, e o `streamSimple` também volta ao
   ambiente quando não recebe `apiKey`. Por isso não basta acrescentar uma opção: um `ProviderKeyResolver`, criado para o
   `user_id` da execução (`agent_runs.user_id`), passa a resolver o modelo. Ele decifra a chave da pessoa, ou devolve a do
   ambiente quando a regra da decisão 5 permite. Sem nenhuma das duas, lança `ModelUnavailableError` e nunca devolve
   `undefined`. A chave resolvida vai explícita no `streamFn` do `ResolvedModel` (`apiKey` em cada chamada) e no
   `getApiKey` do `assembleAgent` e do sub-agente. Assim, `completeStructured` e todos os que o chamam direto
   (`entity-edit`, `format-transcription`, `structured-completion`, `chat-title`) recebem a chave junto com o modelo,
   sem mudar a assinatura. O valor fica só em memória, durante a execução. A API usa o mesmo resolvedor só para saber
   **quais** provedores a pessoa tem: o seletor de modelos (`GET /model/options`, ADR 0019) passa a ser por usuário, sem
   decifrar nada.
7. **A chave nunca aparece em update, log nem erro.** O logger de `packages/runtime` mascara qualquer valor de chave
   resolvida (todo o texto, não só o prefixo `sk-`). Uma `AgentRunUpdate` de erro do provedor leva a mensagem já
   mascarada. Nenhum prompt recebe a chave.
8. **Trocar a chave mestra:** o segredo passa a `v2:…,v1:…`, e as gravações novas saem em `v2`.
   `pnpm provider-keys:rotate` recifra as linhas `v1` em `v2`. Depois disso, a `v1` sai do segredo.
9. **Paridade:** a tela Chaves no Android, com o mesmo contrato (`packages/contracts`), e uma linha em
   `docs/mobile-parity.md`.

## Fora do escopo

- **`COMPOSIO_API_KEY`** é a chave do projeto Composio, da instalação. A pessoa liga as próprias contas por OAuth na tela
  Conexões (ADR 0049), e essa chave continua no ambiente.
- **O Claude Code da assinatura** (ADR 0037) usa o login da máquina, não uma chave.
- **`JEV_API_KEY`, `MCP_TOKEN` e as chaves internas** são da infraestrutura, não da pessoa.
- **O guia inicial de uma conexão (`toolkit-guide`, ADR 0049)** é de todos os usuários, então não tem uma pessoa que pague.
  Ele continua na chave do ambiente, fora da regra da decisão 5.

## Consequências

- Um backup ou cópia vazada do `app.db` sozinho não revela chave nenhuma. Quem tiver o banco **e** o ambiente do contêiner
  (acesso ao pod) lê todas. É o limite aceito deste caminho, e por isso o segredo mestre fica num só escopo.
- Perder `PROVIDER_KEYS_MASTER` invalida todas as chaves cadastradas: cada pessoa cola a sua de novo. O segredo precisa de
  cópia no 1Password e de nenhum outro lugar.
- Não existe auditoria por leitura. Fica o `validated_at` e o uso registrado nas execuções. Se um dia isso não bastar, o
  `ProviderKeyResolver` é a única costura a trocar por um cofre (caminho 2) sem mexer na tela, nas rotas nem no worker.
- Quem não é o dono e hoje usa os agentes perde o acesso aos modelos até cadastrar uma chave. Uma tarefa agendada dessa
  pessoa falha com "sem chave do provedor", e o mesmo vale se ela apagar a chave depois de agendar.
- As listas de modelos passam a depender do usuário: o cache por provedor do catálogo continua, mas `enabledProviders` é
  calculado por pedido.
