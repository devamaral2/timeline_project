# 1Password: ambiente local e produção

O repositório usa o SDK do 1Password para carregar variáveis no processo **no computador do dono**: o `pnpm dev`, a criação de
worktree, o transcritor e o pipeline local. Nenhum pod, nenhuma imagem e nenhum passo do deploy o usa: em produção cada serviço
recebe o próprio Secret, enviado por `pnpm secrets:push` (abaixo). O token de uma Service Account não é uma variável da
aplicação e nunca deve ser incluído no `.env.example`, em imagens ou em manifests versionados.

## Ambiente local

Em desenvolvimento cada serviço lê o próprio Environment, com o próprio acesso: `auth_dev` para o auth, `api_dev` para a API e
`worker_dev` para o worker. Cada Environment tem um par de variáveis, com o prefixo do nome dele:

| Environment | Par de acesso | Variáveis | Quem recebe no `pnpm dev` |
| --- | --- | --- | --- |
| `auth_dev` | `AUTH_OP_SERVICE_ACCOUNT_TOKEN`, `AUTH_OP_ENVIRONMENT_ID` | `AUTH_KEY_ENCRYPTION_KEY`, `ADMIN_PASSWORD` | o auth |
| `api_dev` | `API_OP_SERVICE_ACCOUNT_TOKEN`, `API_OP_ENVIRONMENT_ID` | `VAULT_PUBLIC_KEY` | a API |
| `worker_dev` | `WORKER_OP_SERVICE_ACCOUNT_TOKEN`, `WORKER_OP_ENVIRONMENT_ID` | `VAULT_PRIVATE_KEY`, `FREE_MODEL_API_KEY`, `FREE_MODEL`, `FREE_VISION_MODEL`, `FREE_REQUEST_LIMIT` | o worker |

Cada variável é de um Environment só ([ADR 0071](../adr/0071-api-e-worker-em-dois-pods.md)). A API não lê `FREE_MODEL` nem
`FREE_REQUEST_LIMIT`: o worker grava a oferta do uso grátis no `agents.db` ao subir, e a API lê de lá.

Sem o par de `api_dev` (ou sem a `VAULT_PUBLIC_KEY` nele), o `pnpm dev` calcula a pública a partir da `VAULT_PRIVATE_KEY` do
worker, para as pessoas poderem salvar chaves; uma pública definida nunca é trocada. Só vale em desenvolvimento.

O transcritor e o pipeline local não são do `pnpm dev`: rodam no computador do dono, sozinhos, cada um com o próprio
Environment e o próprio acesso de leitura, guardado só no `op.env` dele (não no arquivo da sessão gráfica):

| Environment | Par de acesso | Variáveis | Onde fica o par, e como revogar |
| --- | --- | --- | --- |
| `transcriber_prod` | `TRANSCRIBER_OP_SERVICE_ACCOUNT_TOKEN`, `TRANSCRIBER_OP_ENVIRONMENT_ID` | `TRANSCRIBER_DEVICE_KEY`, `HF_TOKEN` | `~/.config/braid-transcriber/op.env`; [README do transcritor](../../apps/transcriber/README.md) |
| `pipeline_prod` | `PIPELINE_OP_SERVICE_ACCOUNT_TOKEN`, `PIPELINE_OP_ENVIRONMENT_ID` | `DEPLOY_REPORT_DEVICE_KEY` | `~/.config/braid-pipeline/op.env`; [runbook do pipeline](./pipeline-local.md#relato-do-deploy-ao-braid) |

O endereço do gateway é versionado (`scripts/production-gateway.json`) e não vem de Environment nenhum.

**O par sem prefixo** (`OP_SERVICE_ACCOUNT_TOKEN`, `OP_ENVIRONMENT_ID`) abria o Environment único antigo, que saiu (#461): nada o
aceita mais. Quem ainda o tem no ambiente recebe, junto da mensagem que aponta o par novo que falta, o aviso de que ele não vale
e pode ser tirado.

A API, o web e o MCP não recebem segredo nenhum, e nenhum app recebe um par de acesso.

### Criar os Environments e os acessos

1. No aplicativo do 1Password, em **Developer > View Environments**, crie o Environment `auth_dev` com
   `AUTH_KEY_ENCRYPTION_KEY` e `ADMIN_PASSWORD`. **Copie os valores que o Environment antigo tem hoje**: a chave abre o que
   está cifrado nos bancos locais do auth (da principal e das worktrees).
2. Crie o `api_dev` e o `worker_dev` com as variáveis da tabela. Sem elas o app sobe e o carregador avisa quais faltam. A
   chave do modelo de desenvolvimento é própria, não a de produção, e o par do vault vem de `pnpm vault:setup dev`
   ([abaixo](#o-par-de-chaves-do-vault)).
3. Copie o id de cada um: **View environment > Manage environment > Copy environment ID**.
4. Crie **uma Service Account por Environment**, com acesso só de leitura a ele e a nada mais
   ([Developer Tools > Service Accounts](https://www.1password.dev/service-accounts/get-started)). O token aparece uma vez.
5. Guarde cada par no cofre `braid`, num item **Credencial de API** chamado `Service Account Auth Token: <environment>` (por
   exemplo `Service Account Auth Token: worker_dev`): o token em **credencial** e o id do Environment em **nome de usuário**.
   O item `Service Account Auth Token: braid_all` guarda o token de uma Service Account que só lê esse cofre.
6. Rode `pnpm secrets:env` e depois `pnpm secrets:check`: o segundo mostra, por Environment, só os nomes resolvidos e os que
   faltam.

### Escrever os pares: `pnpm secrets:env`

```bash
pnpm secrets:env         # os pares de auth_dev, api_dev e worker_dev
pnpm secrets:env prod    # os de produção, num arquivo próprio
```

O comando lê os itens do cofre `braid` e escreve os pares, sem mostrar valor nenhum. Sem mais nada, o aplicativo do 1Password
pede a sua aprovação. Numa máquina sem o aplicativo, passe o token do `braid_all` só para o comando, sem deixá-lo no histórico:

```bash
read -rs BRAID_OP_SERVICE_ACCOUNT_TOKEN && BRAID_OP_SERVICE_ACCOUNT_TOKEN="$BRAID_OP_SERVICE_ACCOUNT_TOKEN" pnpm secrets:env
unset BRAID_OP_SERVICE_ACCOUNT_TOKEN
```

O token do `braid_all` lê os pares de produção: ele fica só no 1Password e o comando nunca o grava.

O de desenvolvimento vai para `~/.config/uwsm/env.d/90-secrets` (`BRAID_OP_ENV_FILE` troca o arquivo; `--arquivo` também),
legível só por você. As outras linhas do arquivo ficam. O `pnpm dev`, o `pnpm secrets:check` e a criação de worktree o leem
direto, sem precisar carregá-lo no terminal. Os de produção vão para `~/.config/braid/1password.prod.env`, que o `pnpm dev`
não lê; o envio de produção continua sendo o `pnpm secrets:push`.

Sem o par do `auth_dev`, o `pnpm dev` e a criação de worktree param e dizem qual par falta (o auth precisa da chave de cifra).
Sem o do `api_dev` ou o do `worker_dev`, o app sobe sem vault nem modelo grátis, e o carregador avisa o que falta.

### O que o carregador faz

- Cada Environment é lido só com o par dele, e as variáveis da lista dele vêm **só dele**: o que faltar lá não é buscado em outro.
- Um nome que não está na lista do Environment é ignorado e não chega a processo nenhum.
- Quando falta algo, a mensagem diz a variável e o Environment, ou o par de acesso que não foi definido. Nunca mostra um valor
  nem um id.
- O `pnpm dev` lê o 1Password uma vez, e o `dev` de cada app passa por `scripts/onepassword/service.mjs`, que entrega só a
  lista daquele processo (`services.mjs`) e a configuração versionada.

O loader usa `.env.example` como contrato no modo padrão, mais as listas de `auth_dev`, `api_dev` e `worker_dev`. Só segredo precisa
estar num Environment de desenvolvimento. Endereços, portas, `NODE_ENV` e limites de senha **nunca** vêm do 1Password, mesmo
que ainda estejam lá: vêm do `.env.example` e, numa worktree, do `.env.local`, que não entra no Git. Um segredo fica vazio no
`.env.example` e, se for obrigatório e faltar, o loader para e diz qual é.

## A lista fechada

`scripts/onepassword/environments.mjs` é o único lugar que diz o que cada Environment tem
(`auth_prod`, `auth_dev`, `api_prod`, `api_dev`, `worker_prod`, `worker_dev`, `transcriber_prod`, `pipeline_prod`),
e quais são configuração versionada. A lista é fechada (#461): não há segundo conjunto "em transição". O loader lê do
1Password só os nomes dela e ignora o resto. Acrescentar uma variável é acrescentá-la ali e no teste
(`environments.test.mjs`); o teste `test/arquitetura/lista-fechada.test.ts` falha se um nome removido (o par sem prefixo, o
carregador nas imagens, o dono da configuração do agente, as variáveis do Postgres) voltar ao código, aos manifestos ou à
configuração.

Com `ONEPASSWORD_SCOPE` (só o transcritor e o pipeline, no computador do dono), o que o processo já recebeu vence: o valor
versionado nunca é trocado pelo Environment nem por um valor local do loader.

## Um Secret por serviço: `pnpm secrets:push`

Em produção cada serviço recebe os próprios segredos num Secret do cluster, enviado do **computador do dono**
([ADR 0059](../adr/0059-um-secret-por-servico-enviado-do-computador-do-dono.md)). O servidor não lê o 1Password por este
caminho.

| Comando | Lê | Grava | Reinicia, se mudou |
| --- | --- | --- | --- |
| `pnpm secrets:push auth` | `auth_prod` | Secret `auth-secrets` | o auth |
| `pnpm secrets:push worker` | `worker_prod` | Secret `worker-secrets` | o Deployment `worker`, se mudou |
| `pnpm secrets:push api` | `api_prod` | ConfigMap `api-config` | o Deployment `api`, se mudou (o `migrate` roda de novo e não muda nada) |
| `pnpm secrets:push` | os três | os três | o que mudou |

Cada serviço lê só o próprio Environment, então um envio não toca no outro. O worker reiniciado grava no `agents.db` o
modelo e o limite grátis de agora, e a API passa a valer com eles sem reiniciar.

Uma vez, no computador do dono:

- 1Password CLI 2.42.0 ou mais nova, com a [integração com o aplicativo](https://www.1password.dev/cli/app-integration)
  ligada. O comando ignora um token de Service Account que esteja no terminal e pede a aprovação no aplicativo.
- Os Environments `auth_prod`, `api_prod` e `worker_prod`, com esses nomes (um só de cada) e exatamente as variáveis de
  `scripts/onepassword/environments.mjs`.
- `BRAID_VPS_ADMIN_HOST`, no shell ou no `.env.local`: o `Host` do `~/.ssh/config` com o **seu** usuário no servidor, que
  precisa estar no grupo `k3s-admin` (é quem lê o kubeconfig). Não é o `braid-deploy`, que só roda o deploy.

Depois, a cada troca de valor:

```bash
pnpm secrets:push auth
```

A saída mostra só nomes, cada um `novo`, `trocado`, `igual` ou `removido` (estava no cluster e saiu da lista). Com uma
variável faltando, sobrando ou vazia, ou com o modelo ou o limite diferentes entre `api_prod` e `worker_prod`, nada é enviado;
com mais de um serviço, um problema em um impede o envio de todos.
Se o comando parar no meio, ou um serviço não ficar pronto, corrija e rode de novo: o que ficou gravado sem reiniciar é
reiniciado.

**No primeiro envio:**

- Comece por `pnpm secrets:push auth`. O do worker é recusado enquanto `api_prod` e `worker_prod` não tiverem o par do vault e
  as `FREE_*` (`FREE_VISION_MODEL`, o modelo das imagens da conferência, é novo: `deepseek/deepseek-v4.1-flash-1214`).
- `AUTH_KEY_ENCRYPTION_KEY` em `auth_prod` tem de ser **o mesmo valor que o auth usa hoje**: ela abre o que está cifrado
  no banco dele. O comando não compara com o Environment antigo e mostra `novo`.
- Publique antes uma release com os manifests que referenciam os Secrets. Antes dela o envio grava, mas o serviço só
  passa a usar os valores quando a release recriar o pod.

A ordem da troca na instalação, com a conferência e a volta de cada passo, está no
[roteiro do dono](./troca-segredos-por-servico.md). O backup não leva estes Secrets: num servidor novo, este comando os repõe
([restaurar um backup](./restaurar-backup.md)).

**O Secret é obrigatório.** Cada container referencia só o próprio Secret, sem `optional`: `auth-secrets` no auth e
`worker-secrets` no container `worker`. Sem ele o pod não sobe (`CreateContainerConfigError: secret "…" not found`), e o
`braid-deploy` imprime qual falta: `Falta o Secret worker-secrets: no computador do dono, rode 'pnpm secrets:push worker'`. A API,
o web e o MCP não referenciam Secret nenhum; a API lê só o ConfigMap `api-config`, que tem os mesmos padrões do código quando falta.

Para desfazer um envio, ponha o valor anterior no Environment e rode o comando de novo. Apagar o Secret derruba o serviço, não o
devolve a um caminho antigo: não há mais.

**Cifra de Secrets.** O comando confere se a [cifra de Secrets do k3s](https://docs.k3s.io/security/secrets-encryption)
está ativa e avisa quando não está. Ele não pede senha no servidor: se avisar que não conseguiu conferir, entre lá e rode
`sudo k3s secrets-encrypt status`, que deve dizer `Encryption Status: Enabled`. A instalação descrita em
[deploy-k3s.md](./deploy-k3s.md) já liga (`secrets-encryption: true`).

## O par de chaves do vault

O vault guarda as chaves de cada pessoa cifradas ([ADR 0066](../adr/0066-vault-com-par-de-chaves.md)): a API cifra com a
chave **pública** e só o worker abre, com a **privada**. Criar o par de produção é passo do dono. Sem ele o app funciona, o
vault diz que não está pronto e nada é gravado.

Um comando deixa cada chave no Environment de quem a usa, em desenvolvimento (`api_dev` e `worker_dev`) e em produção
(`api_prod` e `worker_prod`), que são pares diferentes. Crie antes os Environments no aplicativo, e rode no computador do
dono, numa cópia do repositório:

```bash
pnpm vault:setup        # os dois; `pnpm vault:setup dev` ou `prod` faz um só
```

O aplicativo do 1Password pede a sua aprovação. A privada não aparece na tela nem vira arquivo. Repetir o comando é seguro:
uma privada que já existe nunca é trocada, e dela sai a pública, gravada se faltar ou se não combinar. Em produção, depois
dele vem `pnpm secrets:push worker api`, que leva a privada ao Secret `worker-secrets`, que só o container do worker recebe, e a
pública ao ConfigMap `api-config`, que a API lê. Perder a privada obriga cada pessoa a salvar as chaves de novo.

| Parte | Onde fica | Quem lê |
| --- | --- | --- |
| `VAULT_PUBLIC_KEY` | `api_prod` no 1Password e o ConfigMap `api-config` | a API, que só cifra |
| `VAULT_PRIVATE_KEY` | `worker_prod` no 1Password e o Secret `worker-secrets` | só o worker |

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
   kubectl -n braid logs deploy/worker | grep 'vault:'
   ```

   Se disser `atual v1, anterior v2`, a ordem está invertida e o worker está recifrando para a versão antiga: corrija e envie
   de novo.
4. **Depois a API.** No `api_prod`, a `VAULT_PUBLIC_KEY` passa a ser a nova (`v2:…`), e `pnpm secrets:push api`. **Confira** no servidor (a resposta é `v2`):

   ```bash
   kubectl -n braid exec deploy/api -c api -- sh -c 'echo "${VAULT_PUBLIC_KEY%%:*}"'
   ```

5. **Espere o aviso de que a anterior pode sair**, já com o envio do passo 4 feito. O worker recifra na subida e a cada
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

**Voltar atrás**, antes do passo 6: volte a `VAULT_PUBLIC_KEY` para a `v1` e envie; depois deixe a `VAULT_PRIVATE_KEY`
como `v1:…,v2:…` e envie. O worker recifra de volta para a `v1`, e a `v2` sai pelo mesmo aviso. Depois do passo 6, voltar é
repor a `v1` arquivada como anterior (`v2:…,v1:…`).

Só duas versões cabem no chaveiro: termine uma troca antes de começar a próxima.

**Se a troca é porque a privada vazou**, recifrar protege só o banco em uso. Uma cópia antiga do banco, ou um backup, continua
abrindo com a privada antiga: cada pessoa precisa trocar as próprias chaves nos serviços de origem.

## Produção

Nenhum pod, nenhuma imagem e nenhum passo do deploy usa o 1Password (#461). As imagens não levam o carregador, o SDK nem o
`.env.example`; mudar o carregador não reconstrói imagem nenhuma. O que cada serviço lê:

- `api`: nenhum segredo (o banco é um arquivo SQLite no volume do pod, ADR 0024; ela só é alcançada pelo auth e confia nos
  cabeçalhos `x-auth-*` dele, sem chave combinada, ADR 0070). Lê o ConfigMap `api-config` (o `api_prod`: só `VAULT_PUBLIC_KEY`).
- `worker` (pod próprio, [ADR 0071](../adr/0071-api-e-worker-em-dois-pods.md)): o Secret
  `worker-secrets`, com `VAULT_PRIVATE_KEY`, `FREE_MODEL_API_KEY`, `FREE_MODEL`, `FREE_VISION_MODEL` e `FREE_REQUEST_LIMIT`.
- `auth`: o Secret `auth-secrets`, com `AUTH_KEY_ENCRYPTION_KEY`. É o auth que assina o token de cada execução, o pedido ao
  controlador dos boxes e a credencial da tela; os outros serviços conferem pela chave pública dele (JWKS), sem segredo combinado.
- `web`, `mcp`, o controlador dos boxes e o box de cada usuário: nenhum Secret. O MCP só confere a chave de acesso da pessoa ou o
  token por execução do auth; o controlador só aceita o pedido assinado pelo auth (ADR 0070); o box não carrega chave de
  modelo, de MCP nem do 1Password (ADR 0057). Ver [o runbook do box](./agent-box.md).

**Nenhuma chave de provedor de modelo nem de serviço externo (Exa, Firecrawl, GitHub, ai-memory) vem do 1Password** (#487,
[ADR 0067](../adr/0067-chave-explicita-e-modelo-padrao-da-pessoa.md)): cada pessoa salva as suas no Vault. O dono da configuração
do agente (skills, agentes) é quem tem o papel `admin`: a variável `AGENT_CONFIG_OWNER_USER_ID` saiu (#461). O dono da máquina
(quem usa o modo modelo e o `claude_code` na máquina, e o computador local) não é um id combinado: é o usuário da chave de acesso
(`bak_`) que a máquina guarda em `BRAID_OWNER_ACCESS_KEY`, no `.env.local` (nunca no 1Password, nunca num manifesto). Em produção
ninguém a define, e o `claude_code` e o box local ficam desligados. Ver [o runbook do worker](./worker.md).

O transcritor e o pipeline não são da VPS: rodam no computador do dono, cada um com o próprio Environment (tabela em "Ambiente
local", acima), e leem só `TRANSCRIBER_DEVICE_KEY`, `HF_TOKEN` e `DEPLOY_REPORT_DEVICE_KEY`; os endereços e os ajustes que
ainda estiverem num Environment são ignorados.

**Comandos de administração** (o primeiro administrador, a troca de senha, a chave de dispositivo) rodam dentro do container, que
já tem o ambiente do Secret dele, sem carregador:

```bash
kubectl -n braid exec deployment/auth -- node apps/auth/dist/cli/bootstrap-admin.cli.js --email … --name …
```

Não adicione ao ambiente de produção `ADMIN_PASSWORD`, endereços, portas ou o IP privado usado pelo mobile. O mobile continua
fora do deploy k3s.

### Tirar o que sobrou do caminho antigo (passos do dono)

O repositório não toca na VPS, no cluster nem no 1Password. Depois da release que publica estes manifests e do `pnpm
secrets:push` dos três serviços (ver o [roteiro do dono](./troca-segredos-por-servico.md)):

1. `kubectl -n braid delete secret onepassword-loader` e, na VPS, apague `/opt/braid/private/onepassword-token` e a linha
   `OP_ENVIRONMENT_ID` de `/opt/braid/env.sh`.
2. No 1Password, revogue a Service Account do Environment de produção antigo e apague o Environment (e o `postgres-env`, se ainda
   existir: `kubectl -n braid delete secret postgres-env`, e o StatefulSet, o Service e o volume do `postgres`, depois de
   conferir que nada os usa).
3. No computador do dono, tire do arquivo da sessão gráfica o par sem prefixo (`OP_SERVICE_ACCOUNT_TOKEN`, `OP_ENVIRONMENT_ID`).
