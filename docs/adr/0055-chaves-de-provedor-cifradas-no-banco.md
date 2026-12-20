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

1. **Caminho 1: AES-256-GCM no `app.db`, chave mestra fora do banco.** A tabela `provider_keys` (migration em
   `packages/domain`) guarda, por `(user_id, provider)`: `ciphertext`, `nonce` (12 bytes aleatórios por gravação),
   `key_version`, `hint` (os quatro últimos caracteres), `validated_at`, `rejected_at`, `created_at` e `updated_at`. O dado autenticado
   (AAD) do GCM é `user_id:provider`: um texto cifrado copiado para a linha de outro usuário ou de outro provedor não
   decifra. A chave em texto nunca é gravada.
2. **A chave mestra é um segredo novo**, `PROVIDER_KEYS_MASTER`, no formato `v1:<32 bytes em base64>` e com mais
   versões separadas por vírgula durante uma troca. A primeira é a que cifra, e qualquer uma decifra a linha da sua
   versão. O caminho é o dos outros segredos:
   - a fonte é um item do 1Password;
   - o carregador (`scripts/onepassword/loader.mjs`) o põe só no escopo `api-runtime` (API e worker moram no mesmo
     contêiner, ADR 0038), nunca no web nem no auth;
   - o carregador o busca no 1Password quando o contêiner sobe e o entrega como variável de ambiente. Nenhum Secret do
     k8s guarda a chave mestra: o cluster guarda só o acesso ao 1Password (Secret `onepassword-loader`).

   Sem ela, a tela diz que as chaves não estão configuradas e as rotas de escrita respondem 404. A regra da decisão 5
   continua valendo: só o dono usa a chave do ambiente, e os outros usuários ficam sem modelos.
3. **A cifra mora num pacote puro, `packages/provider-keys`**: cifrar, decifrar, ler o chaveiro e mascarar, só com
   `node:crypto`, sem DB, `@repo/domain`, `@repo/agents` ou pi. O repositório da tabela, em `packages/domain`, só vê
   bytes cifrados. Os dois se juntam nos apps. A fronteira vai para o `test/arquitetura`.
4. **A chave só entra, nunca sai.** As rotas ficam em `/api/settings/provider-keys` e exigem sessão autenticada (o
   visitante do link da agenda fica de fora):
   - `GET`: os provedores do catálogo, cada um com `configured`, `hint`, `validatedAt` e `source` (`user` | `env` |
     `none`). Nenhum campo traz a chave.
   - `PUT /:provider` com `{ value }`: primeiro a API testa a chave numa chamada barata ao provedor (OpenRouter
     `GET /api/v1/key`, Anthropic e OpenAI `GET /v1/models`). O endereço de cada provedor é fixo no código, e o cliente
     só escolhe o provedor, nunca uma URL. A chamada tem prazo de 5 s e não repete. A rota aceita 10 gravações por hora
     por usuário e responde 429 depois disso, para não servir de teste de chaves roubadas a partir do servidor. A
     resposta do provedor nunca volta crua ao cliente.
     - Se o provedor recusa (401/403), a API responde 422 e não grava.
     - Se o provedor não responde, a API grava com `validated_at` nulo e a tela mostra a chave como "não validada".
     - A primeira execução que usa a chave com sucesso preenche `validated_at`.
     - Se o provedor recusa a chave numa execução (401/403), o worker preenche `rejected_at`. A execução falha dizendo
       que a chave foi recusada, e a tela mostra "recusada pelo provedor".
     - Gravar de novo substitui a chave e limpa as duas datas.
   - `DELETE /:provider`: apaga a linha. Para o dono, volta a valer a chave do ambiente, se houver. Para os outros usuários, o
     provedor sai do seletor.
5. **Só o dono usa a chave do ambiente.** O dono é o de `AGENT_CONFIG_OWNER_USER_ID` (ADR 0004), e a API e o worker o
   leem a cada resolução. Para ele, vale a chave dele quando existe e, senão, a do ambiente. Os outros usuários só usam a
   própria chave: sem ela, o provedor não aparece no seletor, e o modo modelo responde 404 a quem não tem nenhuma. Sem
   `AGENT_CONFIG_OWNER_USER_ID`, ninguém usa a chave do ambiente. Antes, todo usuário gastava a conta do dono. Uma chave
   do ambiente que vazasse para outra pessoa seria cobrada do dono sem ele saber, e o app não tem limite de gasto por
   usuário. `AGENT_CONFIG_OWNER_USER_ID` já está no escopo `api-runtime`. Mesmo assim, a API e o worker avisam no log ao
   subir sem ela, como o worker já faz sem `AGENT_LLM_*`. O deploy da implementação só sai depois de conferir que a
   variável está definida em produção, porque sem ela nem o dono usa a chave do ambiente.
6. **O worker resolve a chave por execução, e o resolvedor é a única fonte.** Hoje a credencial sai do registro de
   modelos do pi (`models.getAuth` em `resolveBuiltinModel`), que lê o ambiente, e o `streamSimple` também volta ao
   ambiente quando não recebe `apiKey`. Por isso não basta acrescentar uma opção: um `ProviderKeyResolver`, criado para o
   `user_id` da execução (`agent_runs.user_id`), passa a resolver o modelo. Ele decifra a chave da pessoa, ou devolve a do
   ambiente quando a regra da decisão 5 permite. Sem nenhuma das duas, lança `ModelUnavailableError` e nunca devolve
   `undefined`. A chave resolvida vai explícita no `streamFn` do `ResolvedModel` (`apiKey` em cada chamada) e no
   `getApiKey` do `assembleAgent` e do sub-agente. Assim, `completeStructured` e todos os que o chamam direto
   (`entity-edit`, `format-transcription`, `structured-completion`, `chat-title`) recebem a chave junto com o modelo,
   sem mudar a assinatura. A chave do resolvedor vale mais que as opções de quem chama: o `streamFn` a aplica
   depois delas, e um `apiKey: undefined` não a apaga. O resumo da conversa (histórico longo e `/compact`), que chega
   com a PR #419, depende disso: ele passa ao `generateSummary` só o `model` e o `streamFn`, sem `getApiKey`. O
   compactador de contexto, também da #419, recebe o `getApiKey` do mesmo resolvedor. O valor fica só em memória,
   durante a execução. A API usa o mesmo resolvedor só para saber
   **quais** provedores a pessoa tem, sem decifrar nada. Passam a ser por usuário tanto a lista do seletor de modelos
   (`GET /model/options`, ADR 0019) quanto a validação da escolha no pedido (`selectionProblem`), que hoje também lê o
   ambiente. O cache das listas de modelos de cada provedor continua o mesmo para todos.
7. **A chave nunca aparece em update, log nem erro.** O logger de `packages/runtime` mascara qualquer valor de chave
   resolvida (todo o texto, não só o prefixo `sk-`). Uma `AgentRunUpdate` de erro do provedor leva a mensagem já
   mascarada. Nenhum prompt recebe a chave.
8. **Trocar a chave mestra:** o segredo passa a `v2:…,v1:…`, e as gravações novas saem em `v2`.
   `pnpm provider-keys:rotate` recifra as linhas `v1` em `v2`. Depois disso, a `v1` sai do segredo.
   - A versão que vai sair do segredo é arquivada antes no 1Password, num item fora do Environment. O backup não leva
     chave mestra nenhuma: o pacote de `ops/production/backup.sh` traz os bancos e o acesso ao 1Password, que só entrega
     a versão atual.
   - Para restaurar um `app.db` de antes da troca, a `v1` volta do arquivo ao segredo como segunda versão,
     `pnpm provider-keys:rotate` recifra as linhas, e a `v1` sai de novo.
   - Esse passo entra no runbook de backup junto com a implementação.
   - A recifragem troca cada linha só se ela ainda tem a versão e o `updated_at` que o comando leu. Se a pessoa gravou ou
     apagou a chave no meio da troca, a linha fica como ela deixou. Rodar o comando de novo retoma de onde parou. A
     versão antiga só sai do segredo quando nenhuma linha a usa mais.
   - O resolvedor separa "não tem chave" (nenhuma linha) de "não decifra" (versão ausente ou AAD errado). O segundo
     caso falha a execução com um erro próprio e aparece no log, em vez de cair na regra da decisão 5.
9. **Paridade:** a tela Chaves no Android, com o mesmo contrato (`packages/contracts`), e uma linha em
   `docs/mobile-parity.md` na mesma PR do web ou numa PR vinculada. A PR que mudar `packages/contracts` roda os testes de
   contrato do mobile (`pnpm --filter @repo/mobile run test`) antes do merge.

## Fora do escopo

- **`COMPOSIO_API_KEY`** é a chave do projeto Composio, da instalação. A pessoa liga as próprias contas por OAuth na tela
  Conexões (ADR 0049), e essa chave continua no ambiente.
- **O Claude Code da assinatura** (ADR 0037) usa o login da máquina, não uma chave.
- **`JEV_API_KEY`, `MCP_TOKEN` e as chaves internas** são da infraestrutura, não da pessoa.
- **O guia inicial de uma conexão (`toolkit-guide`, ADR 0049)** é de todos os usuários, então não tem uma pessoa que pague.
  Ele continua na chave do ambiente, fora da regra da decisão 5.

## Consequências

- Uma cópia vazada do `app.db` sozinha não revela chave nenhuma. Quem tiver o banco **e** a chave mestra lê todas, e há
  dois lugares onde os dois estão juntos:
  - o ambiente do contêiner (acesso ao pod);
  - o pacote de backup, que leva o acesso ao 1Password (o Secret do k8s e a pasta `private/`) ao lado dos bancos.

  Quem lê o conteúdo de um pacote busca com esse acesso a chave mestra atual e, se a cópia for dessa versão, decifra as
  chaves dela sem precisar do pod. O acesso ao 1Password precisa estar no servidor, para o carregador, e o backup o leva
  para que a VPS possa ser refeita. Este ADR aceita esse limite e trata o pacote com o mesmo cuidado do acesso ao pod:
  - o pacote sai cifrado (`openssl` com a senha do backup);
  - a senha fica no servidor e no 1Password, nunca junto das cópias levadas para fora;
  - uma chave exposta é revogada no provedor, porque continua valendo lá até ser revogada.

  Por esse mesmo limite, o segredo mestre fica num só escopo. O escopo diz a quem o carregador entrega a chave, não quem
  consegue buscá-la: hoje o mesmo acesso ao 1Password lê o Environment inteiro. Isolar a chave pede um acesso por serviço,
  o que este ADR não cobre.
- Perder `PROVIDER_KEYS_MASTER` invalida todas as chaves cadastradas, e cada pessoa cola a sua de novo. Só o 1Password
  guarda o segredo (a versão atual no Environment, as anteriores arquivadas): o backup não o leva, e nenhum arquivo no
  repositório nem `.env.local` o contém.
- Não existe auditoria por leitura. Ficam o `validated_at`, o `rejected_at` e o uso registrado nas execuções. Se um dia isso não bastar, o
  `ProviderKeyResolver` é a única costura a trocar por um cofre (caminho 2) sem mexer na tela, nas rotas nem no worker.
- Quem não é o dono e hoje usa os agentes perde o acesso aos modelos até cadastrar uma chave. Uma tarefa agendada dessa
  pessoa falha com "sem chave do provedor", e o mesmo vale se ela apagar a chave depois de agendar.
- As listas de modelos passam a depender do usuário: o cache por provedor do catálogo continua, mas `enabledProviders` é
  calculado por pedido.
