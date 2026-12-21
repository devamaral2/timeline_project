# 1Password: ambiente local e produção

O repositório usa o SDK do 1Password para carregar variáveis no processo. O
token de uma Service Account não é uma variável da aplicação e nunca deve ser
incluído no `.env.example`, em imagens ou em manifests versionados.

## Ambiente local

Em desenvolvimento cada serviço lê o próprio Environment, com o próprio acesso: `auth_dev` para o auth e `worker_dev` para o
worker. Cada Environment tem um par de variáveis, com o prefixo do nome dele:

| Environment | Par de acesso | Variáveis | Quem recebe no `pnpm dev` |
| --- | --- | --- | --- |
| `auth_dev` | `AUTH_OP_SERVICE_ACCOUNT_TOKEN`, `AUTH_OP_ENVIRONMENT_ID` | `AUTH_KEY_ENCRYPTION_KEY`, `ADMIN_PASSWORD` | o auth |
| `worker_dev` | `WORKER_OP_SERVICE_ACCOUNT_TOKEN`, `WORKER_OP_ENVIRONMENT_ID` | `VAULT_PRIVATE_KEY`, `FREE_MODEL_API_KEY`, `FREE_MODEL`, `FREE_REQUEST_LIMIT` | o worker; a API recebe só `FREE_MODEL` e `FREE_REQUEST_LIMIT` |
| o antigo (transição) | `OP_SERVICE_ACCOUNT_TOKEN`, `OP_ENVIRONMENT_ID` | o que ainda sai nas próximas entregas (`environments.mjs`) | cada serviço, o que o contrato dele pede |

O transcritor e o pipeline local não são do `pnpm dev`: rodam no computador do dono, sozinhos, cada um com o próprio
Environment e o próprio acesso de leitura, guardado só no `op.env` dele (não no arquivo da sessão gráfica):

| Environment | Par de acesso | Variáveis | Onde fica o par, e como revogar |
| --- | --- | --- | --- |
| `transcriber_prod` | `TRANSCRIBER_OP_SERVICE_ACCOUNT_TOKEN`, `TRANSCRIBER_OP_ENVIRONMENT_ID` | `TRANSCRIBER_DEVICE_KEY`, `HF_TOKEN` | `~/.config/braid-transcriber/op.env`; [README do transcritor](../../apps/transcriber/README.md) |
| `pipeline_prod` | `PIPELINE_OP_SERVICE_ACCOUNT_TOKEN`, `PIPELINE_OP_ENVIRONMENT_ID` | `DEPLOY_REPORT_DEVICE_KEY` | `~/.config/braid-pipeline/op.env`; [runbook do pipeline](./pipeline-local.md#relato-do-deploy-ao-braid) |

Enquanto o par novo não existir, os dois aceitam o par antigo, limitado à lista acima. O endereço do gateway é versionado
(`scripts/production-gateway.json`) e não vem de Environment nenhum.

API, web e MCP não recebem segredo de `auth_dev` nem de `worker_dev`, e nenhum app recebe um par de acesso.

### Criar os dois Environments e os dois acessos

1. No aplicativo do 1Password, em **Developer > View Environments**, crie o Environment `auth_dev` com
   `AUTH_KEY_ENCRYPTION_KEY` e `ADMIN_PASSWORD`. **Copie os valores que o Environment antigo tem hoje**: a chave abre o que
   está cifrado nos bancos locais do auth (da principal e das worktrees).
2. Crie o `worker_dev` com as quatro variáveis da tabela. Sem `VAULT_PRIVATE_KEY` ou `FREE_*` o worker sobe e o carregador
   avisa quais faltam. A chave do vault e a do modelo de desenvolvimento são próprias, não as de produção.
3. Copie o id de cada um: **View environment > Manage environment > Copy environment ID**.
4. Crie **uma Service Account por Environment**, com acesso só de leitura a ele e a nada mais
   ([Developer Tools > Service Accounts](https://www.1password.dev/service-accounts/get-started)). O token aparece uma vez.
5. Guarde os quatro valores novos, junto do par antigo, no arquivo que a sessão gráfica carrega (por padrão
   `~/.config/uwsm/env.d/90-secrets`, com `chmod 600`; `BRAID_OP_ENV_FILE` troca o arquivo), uma variável por linha:
   `export AUTH_OP_SERVICE_ACCOUNT_TOKEN=...`. Os hooks de worktree leem de lá todo par, com qualquer prefixo.
6. Abra um terminal novo e rode `pnpm secrets:check`: ele mostra, por Environment, só os nomes resolvidos e os que faltam.
   Sem o aviso de "par não está definido", o desenvolvimento já usa os dois novos.

Quem ainda não criou os Environments novos não precisa fazer nada: com o par antigo tudo continua subindo, e o carregador avisa
o par que falta.

### O que o carregador faz

- O par antigo continua aceito enquanto durar a transição. Com o par de um Environment novo definido, as variáveis da lista dele
  vêm **só dele**: o valor novo vence, e o que faltar lá não é buscado no antigo. Sem o par, vêm do antigo.
- Um nome que não está na lista do Environment é ignorado e não chega a processo nenhum.
- Quando falta algo, a mensagem diz a variável e o Environment, ou o par de acesso que não foi definido. Nunca mostra um valor
  nem um id.
- O `pnpm dev` lê o 1Password uma vez, e o `dev` de cada app passa por `scripts/onepassword/service.mjs`, que entrega só a
  lista daquele processo (`services.mjs`) e a configuração versionada.

O loader usa `.env.example` como contrato no modo padrão, mais as listas de `auth_dev` e `worker_dev`. Só segredo precisa
estar num Environment de desenvolvimento. Endereços, portas, `NODE_ENV` e limites de senha **nunca** vêm do 1Password, mesmo
que ainda estejam lá: vêm do `.env.example` e, numa worktree, do `.env.local`, que não entra no Git. Um segredo fica vazio no
`.env.example` e, se for obrigatório e faltar, o loader para e diz qual é.

## A lista fechada

`scripts/onepassword/environments.mjs` é o único lugar que diz o que cada Environment tem
(`auth_prod`, `auth_dev`, `worker_prod`, `worker_dev`, `transcriber_prod`, `pipeline_prod`),
quais variáveis ainda estão em uso e saem depois (com a issue que as tira) e quais são
configuração versionada. O loader lê do 1Password só os nomes das duas primeiras listas e
ignora o resto. Acrescentar uma variável é acrescentá-la ali e no teste
(`environments.test.mjs`).

Com `ONEPASSWORD_SCOPE` (produção, e o MCP e o transcritor no computador), o que o processo
já recebeu vence: o valor do manifesto nunca é trocado pelo Environment nem por um valor
local do loader.

## Um Secret por serviço: `pnpm secrets:push`

Em produção cada serviço recebe os próprios segredos num Secret do cluster, enviado do **computador do dono**
([ADR 0059](../adr/0059-um-secret-por-servico-enviado-do-computador-do-dono.md)). O servidor não lê o 1Password por este
caminho.

| Comando | Lê | Grava | Reinicia, se mudou |
| --- | --- | --- | --- |
| `pnpm secrets:push auth` | `auth_prod` | Secret `auth-secrets` | o auth |
| `pnpm secrets:push worker` | `worker_prod` | Secret `worker-secrets` e ConfigMap `api-config` (`FREE_MODEL`, `FREE_REQUEST_LIMIT`) | o container `worker`; o `api` só quando a cópia dele muda |
| `pnpm secrets:push` | os dois | os três | o que mudou |

Uma vez, no computador do dono:

- 1Password CLI 2.42.0 ou mais nova, com a [integração com o aplicativo](https://www.1password.dev/cli/app-integration)
  ligada. O comando ignora um token de Service Account que esteja no terminal e pede a aprovação no aplicativo.
- Os Environments `auth_prod` e `worker_prod`, com esses nomes (um só de cada) e exatamente as variáveis de
  `scripts/onepassword/environments.mjs`.
- `BRAID_VPS_ADMIN_HOST`, no shell ou no `.env.local`: o `Host` do `~/.ssh/config` com o **seu** usuário no servidor, que
  precisa estar no grupo `k3s-admin` (é quem lê o kubeconfig). Não é o `braid-deploy`, que só roda o deploy.

Depois, a cada troca de valor:

```bash
pnpm secrets:push auth
```

A saída mostra só nomes, cada um `novo`, `trocado`, `igual` ou `removido` (estava no cluster e saiu da lista). Com uma
variável faltando, sobrando ou vazia, nada é enviado; com os dois serviços, um problema em um impede o envio dos dois.
Se o comando parar no meio, ou um serviço não ficar pronto, corrija e rode de novo: o que ficou gravado sem reiniciar é
reiniciado.

**No primeiro envio:**

- Comece por `pnpm secrets:push auth`. O do worker é recusado enquanto `worker_prod` não tiver `VAULT_PRIVATE_KEY` e as
  três `FREE_*`.
- `AUTH_KEY_ENCRYPTION_KEY` em `auth_prod` tem de ser **o mesmo valor que o auth usa hoje**: ela abre o que está cifrado
  no banco dele. O comando não compara com o Environment antigo e mostra `novo`.
- Publique antes uma release com os manifests que referenciam os Secrets. Antes dela o envio grava, mas o serviço só
  passa a usar os valores quando a release recriar o pod.

A ordem da troca na instalação, com a conferência e a volta de cada passo, está no
[roteiro do dono](./troca-segredos-por-servico.md). O backup não leva estes Secrets: num servidor novo, este comando os repõe
([restaurar um backup](./restaurar-backup.md)).

Enquanto o caminho antigo existir, os pods continuam com o `onepassword-loader`, e o que vier do Secret do serviço vence o
1Password. Para voltar ao caminho antigo, no servidor, apague o objeto e reinicie só o serviço:

```bash
kubectl -n braid delete secret auth-secrets && kubectl -n braid rollout restart deployment/auth
kubectl -n braid delete secret worker-secrets && kubectl -n braid exec deploy/api -c worker -- sh -c 'kill 1'
kubectl -n braid delete configmap api-config && kubectl -n braid exec deploy/api -c api -- sh -c 'kill 1'
```

**Cifra de Secrets.** O comando confere se a [cifra de Secrets do k3s](https://docs.k3s.io/security/secrets-encryption)
está ativa e avisa quando não está. Ele não pede senha no servidor: se avisar que não conseguiu conferir, entre lá e rode
`sudo k3s secrets-encrypt status`, que deve dizer `Encryption Status: Enabled`. A instalação descrita em
[deploy-k3s.md](./deploy-k3s.md) já liga (`secrets-encryption: true`).

## O par de chaves do vault

O vault guarda as chaves de cada pessoa cifradas ([ADR 0066](../adr/0066-vault-com-par-de-chaves.md)): a API cifra com a
chave **pública** e só o worker abre, com a **privada**. Criar o par de produção é passo do dono. Sem ele o app funciona, o
vault diz que não está pronto e nada é gravado.

1. No computador do dono, numa cópia do repositório:

   ```bash
   pnpm vault:keygen
   ```

   O comando mostra a chave pública (`v1:…`) e grava a privada em `~/.braid/vault/vault-private-v1.key`, legível só por
   você. A privada não aparece na tela.
2. **A privada** vai para o Environment `worker_prod`, na variável `VAULT_PRIVATE_KEY`: copie o conteúdo do arquivo, sem a
   quebra de linha. Depois, `pnpm secrets:push worker` a leva ao Secret `worker-secrets`, que só o container do worker
   recebe. Guarde o arquivo num lugar seguro ou apague-o: perder a privada obriga cada pessoa a salvar as chaves de novo.
3. **A pública** não é segredo e vai para a configuração versionada: o valor de `VAULT_PUBLIC_KEY` no container `api`, em
   `ops/production/apps.template.yaml`. Publique a release.

Faça o passo 2 antes do 3: com a pública no ar e sem a privada no worker, as chaves salvas ficam em "conferindo" sem
ninguém para conferir.

| Parte | Onde fica | Quem lê |
| --- | --- | --- |
| `VAULT_PUBLIC_KEY` | `ops/production/apps.template.yaml`, container `api` | a API, que só cifra |
| `VAULT_PRIVATE_KEY` | `worker_prod` no 1Password e o Secret `worker-secrets` | só o worker |

Em desenvolvimento, gere um par descartável e ponha as duas linhas no `.env.local` da worktree, que vale sobre o
Environment `worker_dev`:

```bash
pnpm vault:keygen --out /tmp/vault-dev.key
```

### Trocar o par do vault

Ninguém precisa salvar as chaves de novo: durante a troca o worker tem a privada nova e a anterior, abre o que está nas duas
e recifra para a nova ([ADR 0066](../adr/0066-vault-com-par-de-chaves.md), item 12). Siga **nesta ordem**: o worker ganha a
versão nova antes de a API cifrar com ela. Ao contrário, o que for salvo no meio não abre. Os exemplos vão da `v1` para a
`v2`; numa troca seguinte, some um nas duas.

1. **Gere o par**, no seu computador. A versão é a próxima:

   ```bash
   pnpm vault:keygen --version 2
   ```

2. **Arquive a privada anterior** no seu gerenciador de senhas, **fora** do `worker_prod` (a lista fechada recusa uma variável
   a mais), com a versão no nome. Um backup de antes da troca só abre com ela.
3. **Worker primeiro.** No aplicativo do 1Password, a `VAULT_PRIVATE_KEY` do `worker_prod` passa a ter as duas, **a nova na
   frente**, separadas por vírgula: `v2:…,v1:…`. Depois, no seu computador:

   ```bash
   pnpm secrets:push worker
   ```

   **Confira** no servidor que o worker leu as duas. O aviso diz `atual v2, anterior v1` e quantas linhas ainda usam a `v1`
   (só contagem e versão, nunca valor):

   ```bash
   kubectl -n braid logs deploy/api -c worker | grep 'vault:'
   ```

   Se disser `atual v1, anterior v2`, a ordem está invertida e o worker está recifrando para a versão antiga: corrija e envie
   de novo.
4. **Depois a API.** Ponha a pública nova (`v2:…`) em `VAULT_PUBLIC_KEY`, no container `api` de
   `ops/production/apps.template.yaml`, num PR, e publique. **Confira** no servidor (a resposta é `v2`):

   ```bash
   kubectl -n braid exec deploy/api -c api -- sh -c 'echo "${VAULT_PUBLIC_KEY%%:*}"'
   ```

5. **Espere o aviso de que a anterior pode sair**, já com a publicação do passo 4 no ar. O worker recifra na subida e a cada
   minuto, continua de onde parou depois de um reinício e não desfaz o que a pessoa apagou ou trocou no meio:

   ```text
   vault: troca do par (atual v2, anterior v1): … 0 ainda usam a v1. A v1 pode sair de VAULT_PRIVATE_KEY assim que a API cifrar com a v2 (VAULT_PUBLIC_KEY).
   ```

   O worker não vê a chave pública que a API usa: é o passo 4 que garante a segunda metade da frase. O aviso só se repete
   quando algo muda.

   Se disser que linhas **não abrem**, a `v1` ainda não sai: confira se a privada antiga colada é a certa. Se for, aquelas
   linhas estão estragadas, e só a pessoa as resolve, salvando a chave de novo ou apagando-a (na execução, ela vê que a chave
   não pôde ser aberta).
6. **Tire a anterior:** a `VAULT_PRIVATE_KEY` fica só com a `v2:…`, e `pnpm secrets:push worker`. **Confira** que o log não
   diz `versao 1 do par, que este worker nao tem` e que uma execução com chave salva termina.

**Voltar atrás**, antes do passo 6: volte a `VAULT_PUBLIC_KEY` para a `v1` e publique; depois deixe a `VAULT_PRIVATE_KEY`
como `v1:…,v2:…` e envie. O worker recifra de volta para a `v1`, e a `v2` sai pelo mesmo aviso. Depois do passo 6, voltar é
repor a `v1` arquivada como anterior (`v2:…,v1:…`).

Só duas versões cabem no chaveiro: termine uma troca antes de começar a próxima.

**Se a troca é porque a privada vazou**, recifrar protege só o banco em uso. Uma cópia antiga do banco, ou um backup, continua
abrindo com a privada antiga: cada pessoa precisa trocar as próprias chaves nos serviços de origem.

## Ambiente de produção (caminho antigo)

Crie um Environment chamado, por exemplo, `timeline-production` e uma Service
Account somente leitura para ele. Preencha os valores com as credenciais geradas
no [runbook de deploy k3s](./deploy-k3s.md), sem reutilizar senhas locais.

Os scopes de produção são (só segredo e o que ainda está em transição; o resto está nos
manifests de `ops/production`):

- `api-runtime` (o container `api`): `AUTH_INTERNAL_SERVICE_KEY` (o banco é um arquivo SQLite no volume do pod, sem
  segredo; ADR 0024). Opcionais: as chaves dos provedores do modo modelo (`OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`,
  `OPENAI_API_KEY`), `MCP_TOKEN`, `MCP_OWNER_USER_ID`, `AGENT_CONFIG_OWNER_USER_ID` e `COMPOSIO_API_KEY`.
- `worker-runtime` (o container `worker`, [ADR 0058](../adr/0058-api-e-worker-em-dois-containers.md)): nenhuma
  obrigatória. As opcionais estão abaixo, em "As chaves do agente geral".
- `auth-runtime`: `AUTH_KEY_ENCRYPTION_KEY` e `AUTH_INTERNAL_SERVICE_KEY`.

A imagem do web não tem scope: é construída só com valores versionados
(`apps/web/Dockerfile`), sem token e sem id de Environment. O emissor e o público do token
de acesso são constantes do auth (`braid-auth` e `braid-api`).

- `mcp-runtime`: `MCP_TOKEN`, `AUTH_INTERNAL_SERVICE_KEY` e `MCP_OWNER_USER_ID`. Opcional:
  `AGENT_RUN_TOKEN_SECRET` (32+ caracteres, o mesmo valor do worker): com ele o MCP
  também serve as execuções do agente geral do worker (ADR 0053), agindo como o usuário do
  token de cada execução; sem ele, só o `MCP_TOKEN` do dono entra.

- `box-controller-runtime`: `AGENT_BOX_MASTER_SECRET` (32+ caracteres, o mesmo valor do
  `worker-runtime`, diferente do `AGENT_RUN_TOKEN_SECRET`) e `BOX_CONTROLLER_TOKEN` (o mesmo do
  `auth-runtime`). O controlador grava no Secret de cada box o segredo derivado do mestre. O
  box de cada usuário não tem escopo: não carrega o 1Password (ADR 0057). Ver
  [o runbook do box](./agent-box.md).
- **A raiz da tela** (`AGENT_SCREEN_ROOT_SECRET`, ADR 0065) não é um item do 1Password: o carregador a calcula do
  `AGENT_BOX_MASTER_SECRET` (por HMAC) e a entrega só ao `api-runtime` (e ao `pnpm dev`). Ela só abre telas: a API nunca recebe o
  mestre. Enquanto o mestre vier do Environment compartilhado (issue #431), não há nada a fazer.
- `auth-runtime` (opcional): `BOX_CONTROLLER_TOKEN`, com que o auth entrega ao controlador o
  pedido do box de cada usuário novo. Sem ele os pedidos ficam guardados no banco do auth.
- **As chaves do agente geral são do worker** (escopo `worker-runtime`; a API não as recebe): as dos
  provedores (`OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`), `COMPOSIO_API_KEY`,
  `AGENT_CONFIG_OWNER_USER_ID`, `MCP_URL`, `MCP_TOKEN` e `MCP_OWNER_USER_ID`, a chave e o modelo da conferência do que entra de
  fora (`FREE_MODEL_API_KEY` e `FREE_MODEL`), o segredo `AGENT_RUN_TOKEN_SECRET` e o segredo mestre
  dos boxes `AGENT_BOX_MASTER_SECRET`. Nenhuma é obrigatória. As antigas dos MCPs externos (`EXA_API_KEY`, `FIRECRAWL_API_KEY`,
  `FIRECRAWL_API_URL`, `GITHUB_MCP_TOKEN`, `AI_MEMORY_URL`) ainda são aceitas, mas o worker não as lê: cada pessoa salva a própria
  chave no Vault (saem no #487). `BRAID_MCP_URL` e `AGENT_BOX_NAMESPACE`
  dispensam o 1Password em produção: o manifesto do pod da API os traz
  (`ops/production/apps.template.yaml`). O box de um usuário só tem o próprio segredo,
  nenhuma chave de modelo, de MCP nem do 1Password. Ver
  [o runbook do worker](./worker.md) e [o do box](./agent-box.md).
- `transcriber-runtime` e `pipeline-runtime` não são da VPS nem deste Environment: são o transcritor e o relator do
  pipeline, no computador do dono, cada um com o próprio Environment (tabela em "Ambiente local", acima). Enquanto a
  troca não for feita, leem deste caminho antigo só `TRANSCRIBER_DEVICE_KEY`, `HF_TOKEN` e `DEPLOY_REPORT_DEVICE_KEY`;
  os endereços e os ajustes que ainda estiverem no Environment são ignorados.

Não adicione ao ambiente de produção `AUTH_TEST_DATABASE_URL`, `ADMIN_PASSWORD`,
endereços, portas ou o IP privado usado pelo mobile. O mobile continua fora do
deploy k3s.

Na VPS, salve o token em arquivo root-only e crie o Secret usado pelos pods:

```bash
umask 077
read -rsp "Token da Service Account de produção: " OP_TOKEN; echo
printf '%s' "$OP_TOKEN" > /opt/braid/private/onepassword-token
unset OP_TOKEN
chmod 600 /opt/braid/private/onepassword-token

kubectl -n braid create secret generic onepassword-loader \
  --from-file=OP_SERVICE_ACCOUNT_TOKEN=/opt/braid/private/onepassword-token \
  --from-literal=OP_ENVIRONMENT_ID="$OP_ENVIRONMENT_ID"
```

Valide antes de iniciar os Deployments. Os containers `api`, `worker` e `auth` usam,
respectivamente, `ONEPASSWORD_SCOPE=api-runtime`, `worker-runtime` e `auth-runtime`.

```bash
OP_SERVICE_ACCOUNT_TOKEN="$(cat /opt/braid/private/onepassword-token)" \
  OP_ENVIRONMENT_ID="$OP_ENVIRONMENT_ID" \
  ONEPASSWORD_SCOPE=api-runtime node scripts/onepassword/check.mjs
```

Repita com `ONEPASSWORD_SCOPE=worker-runtime` e `auth-runtime`.

Com `ONEPASSWORD_SCOPE`, o carregador (`scripts/onepassword/exec.mjs`) não repassa o
`OP_SERVICE_ACCOUNT_TOKEN` ao processo filho: o token (que abre o Environment inteiro) sai
do ambiente do app, do `next build` e dos scripts das dependências. Isso não isola o
processo: o carregador continua com o token no próprio ambiente, e um processo do mesmo
usuário ainda consegue lê-lo em `/proc/<pid>/environ`. A medida evita o vazamento casual
(um dump de ambiente, um log, uma dependência que lê `process.env`), não um invasor que já
executa código no container. Sem scope (`pnpm dev`, `pnpm secrets:exec`) o token continua
no filho, porque os carregadores aninhados precisam dele.

O Deployment do web não tem `envFrom` do Secret `onepassword-loader`: o web não tem
segredo, nem em build nem em execução. O deploy (`ops/production/deploy-release.sh`) também
não acessa o 1Password: só os pods, ao subir.

Depois de alterar uma variável deste Environment, reinicie somente os serviços
afetados (o que já vem no Secret de um serviço se troca com `pnpm secrets:push`). Depois de rotacionar o token da Service Account, atualize o arquivo,
recrie o Secret e reinicie API/Auth.
