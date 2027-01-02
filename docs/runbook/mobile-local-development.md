# Runbook — executar o app Android/Kotlin localmente

Este documento descreve, do início ao fim, como preparar a máquina, subir o
backend local e executar o app Android nativo em Kotlin + Jetpack Compose.

O procedimento foi escrito para quem ainda não tem o Android SDK configurado.
Todos os comandos devem ser executados a partir da raiz do repositório, salvo
quando o próprio passo indicar o contrário. Os blocos sem indicação de sistema
operacional usam Bash; no Windows, execute-os pelo Git Bash ou WSL. Os blocos
PowerShell são identificados explicitamente.

## Resultado esperado

Ao terminar este runbook, você deverá conseguir:

1. iniciar um emulador Android ou conectar um aparelho físico;
2. confirmar que o dispositivo aparece em `adb devices`;
3. iniciar API e Auth localmente;
4. compilar e instalar o APK debug;
5. abrir o Braid no dispositivo;
6. fazer login e acessar a agenda usando o backend local.

O fluxo local usa estas portas por padrão:

| Serviço | Porta padrão | Uso pelo app |
|---|---:|---|
| Web | `3000` | Opcional; usado para comparar a experiência mobile |
| API | `3001` | Nenhum direto: o Auth repassa `/api/*` a ela |
| Auth | `3002` | Login, sessão, refresh, logout e todo `/api/*` |

O app só fala com o Auth. A API aceita apenas pedidos com o crachá que o Auth
assina ([ADR 0070](../adr/0070-saem-os-segredos-combinados.md)): chamada direto
na porta dela, responde 401 a tudo, mesmo com a sessão válida.

As portas da API e do Auth podem ser diferentes em uma worktree isolada. Nesse
caso, o arquivo `.env.local` é a fonte de verdade.

## 1. Pré-requisitos da máquina

### 1.1 Sistema operacional

O desenvolvimento é suportado em Linux, macOS ou Windows com Android Studio.
No Windows, execute os comandos deste documento no PowerShell ou no Git Bash,
conforme indicado. O projeto usa scripts POSIX para algumas rotinas; para ter
menos diferenças, WSL2 é recomendado quando o desenvolvimento for feito no
Windows.

### 1.2 Node.js

O monorepo exige Node.js 24 ou superior.

Verifique a instalação:

```bash
node --version
```

O resultado deve começar com `v24` ou ser uma versão maior.

Se o comando não existir, instale o Node.js 24 LTS ou superior antes de
continuar. Depois de instalar, feche e reabra o terminal e repita a verificação.

### 1.3 pnpm

O repositório declara `pnpm@11.24.0`. Ative o Corepack e confirme a versão:

```bash
corepack enable
corepack pnpm --version
```

O resultado esperado é `11.24.0` ou outra versão `11.x` compatível com o
repositório.

Se `corepack enable` falhar por falta de permissão no Linux ou macOS, use um
terminal com permissão para instalar os shims do Corepack ou configure o pnpm
11 globalmente. Não use pnpm 8 ou pnpm 9 neste projeto.

### 1.4 Docker

O Docker não é necessário para a API nem para o Auth, que usam arquivos SQLite
(ADR 0024 e 0025). Ele só serve a serviços auxiliares.

Instale e inicie o Docker Desktop (macOS/Windows) ou o Docker Engine com o
plugin Compose (Linux). Confirme:

```bash
docker --version
docker compose version
```

O daemon precisa estar em execução. Teste isso com:

```bash
docker info
```

Se `docker info` retornar erro de conexão, inicie o Docker antes de prosseguir.

### 1.5 Acesso ao 1Password Environment

O backend não guarda segredos de desenvolvimento no Git. Os scripts de
execução carregam as variáveis pelo 1Password SDK.

Você precisa ter:

- uma Service Account de leitura para cada Environment de desenvolvimento (`auth_dev`, `api_dev` e `worker_dev`);
- o token de cada uma;
- o identificador de cada Environment;
- acesso às variáveis descritas em `.env.example`.

Se você não tiver esse acesso, pare neste ponto e peça ao responsável pelo
ambiente local o token e o nome do Environment. Não coloque o token em arquivos
do repositório, `.env.example`, commits, screenshots ou mensagens de log.

## 2. Instalar e configurar o Java/JDK

O módulo Android gera bytecode compatível com Java/Kotlin 17, mas o projeto
padroniza JDK 21 para executar Gradle e CI. Use JDK 21 nos comandos de Gradle e
configure o Android Studio para usar o mesmo JDK. O alvo 17 do compilador não
significa que o JDK de execução precise ser 17.

Verifique a versão atual:

```bash
java -version
javac -version
```

Os dois comandos devem indicar a versão 21.

### 2.1 Linux — Ubuntu/Debian

Instale o JDK:

```bash
sudo apt update
sudo apt install openjdk-21-jdk
```

Descubra o caminho instalado:

```bash
readlink -f "$(command -v java)"
```

O `JAVA_HOME` deve apontar para a pasta que contém `bin/java`, por exemplo
`/usr/lib/jvm/java-21-openjdk-amd64`. Adicione ao arquivo do seu shell:

```bash
export JAVA_HOME="/usr/lib/jvm/java-21-openjdk-amd64"
export PATH="$JAVA_HOME/bin:$PATH"
```

Reabra o terminal ou carregue o arquivo de configuração do shell. Depois
confirme novamente `java -version` e `javac -version`.

### 2.2 Linux — Fedora/RHEL

Instale o JDK:

```bash
sudo dnf install java-21-openjdk-devel
```

Configure `JAVA_HOME` usando o caminho retornado por:

```bash
dirname "$(dirname "$(readlink -f "$(command -v java)")")"
```

Exemplo:

```bash
export JAVA_HOME="/usr/lib/jvm/java-21-openjdk"
export PATH="$JAVA_HOME/bin:$PATH"
```

### 2.3 macOS

Instale o JDK 21 por Android Studio, Homebrew ou outro distribuidor confiável.
Depois descubra o caminho:

```bash
/usr/libexec/java_home -V
```

Configure o JDK 21 na sessão atual:

```bash
export JAVA_HOME="$(/usr/libexec/java_home -v 21)"
export PATH="$JAVA_HOME/bin:$PATH"
```

Para manter a configuração, coloque essas duas linhas no `~/.zshrc` e abra um
novo terminal.

### 2.4 Windows PowerShell

Instale o JDK 21 e localize a pasta, por exemplo:

```text
C:\Program Files\Java\jdk-21
```

Configure a sessão atual do PowerShell:

```powershell
$env:JAVA_HOME = "C:\Program Files\Java\jdk-21"
$env:Path = "$env:JAVA_HOME\bin;$env:Path"
```

Confirme:

```powershell
java -version
javac -version
```

Para persistir a configuração, use as variáveis de ambiente do Windows ou o
comando `setx`. Depois de alterar variáveis persistentes, abra um novo terminal.

### 2.5 Configurar o Gradle JDK no Android Studio

Mesmo que `JAVA_HOME` esteja correto, o Android Studio pode usar outro JDK.

1. Abra o Android Studio.
2. Abra **Settings** no Windows/Linux ou **Android Studio > Settings** no macOS.
3. Entre em **Build, Execution, Deployment > Build Tools > Gradle**.
4. Em **Gradle JDK**, selecione o JDK 21.
5. Clique em **Apply** e depois em **OK**.

Se o Android Studio mostrar apenas o JDK embutido, adicione o diretório de
instalação do JDK 21 pelo seletor de JDK.

## 3. Instalar o Android Studio e o Android SDK

### 3.1 Instalar o Android Studio

1. Baixe o Android Studio no [site oficial do Android Developers](https://developer.android.com/studio).
2. Execute o instalador.
3. Escolha a instalação **Standard**, quando essa opção aparecer.
4. Aceite a instalação do Android SDK, Android SDK Platform-Tools e Android
   Emulator.
5. Abra o Android Studio ao terminar.

Se o Android Studio já estiver instalado, abra-o e continue pelo SDK Manager.

### 3.2 Instalar os componentes do SDK

Abra o SDK Manager:

1. Na tela inicial, clique em **More Actions > SDK Manager**; ou, com um
   projeto aberto, use **Tools > SDK Manager**.
2. Anote o **Android SDK Location** exibido no topo da janela.
3. Na aba **SDK Platforms**, marque **Android SDK Platform 37.1**, pois o projeto
   compila com a API 37.1 (`compileSdk`) e mira a 37 (`targetSdk`).
4. Na aba **SDK Tools**, marque:
   - **Android SDK Build-Tools**;
   - **Android SDK Platform-Tools**;
   - **Android Emulator**;
   - **Android SDK Command-line Tools (latest)**.
5. Clique em **Apply**.
6. Aceite as licenças exibidas.
7. Aguarde o download terminar sem fechar o Android Studio.

Se a API 37.1 não aparecer, atualize o Android Studio e o SDK Manager. Não altere
`compileSdk` no código apenas para contornar uma instalação incompleta.

### 3.3 Configurar `ANDROID_HOME` e o `PATH`

O Android Studio consegue localizar o SDK sozinho, mas os comandos `adb`,
`emulator` e `sdkmanager` precisam estar no `PATH` quando executados pelo
terminal.

Use o caminho mostrado no SDK Manager.

#### Linux

O caminho usual é `$HOME/Android/Sdk`. Para a sessão atual:

```bash
export ANDROID_HOME="$HOME/Android/Sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$ANDROID_HOME/platform-tools:$PATH"
export PATH="$ANDROID_HOME/emulator:$PATH"
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
```

Coloque as mesmas linhas em `~/.bashrc` ou `~/.zshrc`, de acordo com o shell
usado, e abra um novo terminal.

#### macOS

O caminho usual é `$HOME/Library/Android/sdk`:

```bash
export ANDROID_HOME="$HOME/Library/Android/sdk"
export ANDROID_SDK_ROOT="$ANDROID_HOME"
export PATH="$ANDROID_HOME/platform-tools:$PATH"
export PATH="$ANDROID_HOME/emulator:$PATH"
export PATH="$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
```

Adicione as linhas ao `~/.zshrc` e abra um novo terminal.

#### Windows PowerShell

O caminho usual é `$env:LOCALAPPDATA\Android\Sdk`:

```powershell
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
$env:ANDROID_SDK_ROOT = $env:ANDROID_HOME
$env:Path = "$env:ANDROID_HOME\platform-tools;$env:ANDROID_HOME\emulator;$env:ANDROID_HOME\cmdline-tools\latest\bin;$env:Path"
```

Para instalações feitas em outro diretório, substitua o caminho pelo valor
mostrado no SDK Manager.

### 3.4 Validar o SDK

Feche e reabra o terminal e execute:

```bash
echo "$ANDROID_HOME"
command -v adb
command -v emulator
command -v sdkmanager
adb version
```

No Windows PowerShell, use `Get-Command adb`, `Get-Command emulator` e
`Get-Command sdkmanager` no lugar de `command -v`.

Os três executáveis precisam ser encontrados. Se `adb` não for encontrado,
volte ao passo 3.3 e confirme o caminho do SDK.

Opcionalmente, aceite as licenças pelo terminal:

```bash
yes | sdkmanager --licenses
```

Se o comando `yes` não existir no Windows, execute `sdkmanager --licenses` e
responda `y` a cada licença solicitada.

### 3.5 Criar um `local.properties` se o Gradle não encontrar o SDK

Normalmente o Android Studio cria esse arquivo automaticamente. Se o Gradle
mostrar `SDK location not found`, crie manualmente `apps/mobile/local.properties`
com uma única linha apontando para o SDK.

Linux:

```properties
sdk.dir=/home/SEU_USUARIO/Android/Sdk
```

macOS:

```properties
sdk.dir=/Users/SEU_USUARIO/Library/Android/sdk
```

Windows, usando barras normais:

```properties
sdk.dir=C:/Users/SEU_USUARIO/AppData/Local/Android/Sdk
```

Substitua `SEU_USUARIO` pelo seu usuário real. Esse arquivo é local e não deve
ser commitado.

## 4. Criar e iniciar um dispositivo Android

Você pode usar um emulador ou um aparelho físico. O emulador é o caminho mais
reprodutível para desenvolvimento.

### 4.1 Criar um emulador pelo Android Studio

1. Abra **Tools > Device Manager**.
2. Clique em **Create device**.
3. Escolha um telefone, por exemplo Pixel, e clique em **Next**.
4. Selecione uma imagem de sistema com API 37.
5. Se a imagem estiver marcada como ausente, clique em **Download** e aguarde.
6. Escolha a arquitetura recomendada para sua máquina:
   - `x86_64` em computadores Intel/AMD;
   - `arm64-v8a` em computadores ARM, quando disponível.
7. Clique em **Next**, mantenha a orientação padrão e clique em **Finish**.
8. No Device Manager, clique no botão de iniciar do novo dispositivo.
9. Aguarde a tela inicial do Android aparecer completamente.

Se o emulador estiver lento ou não iniciar, habilite a virtualização no BIOS/UEFI
e instale o hypervisor apropriado ao sistema operacional.

### 4.2 Iniciar um emulador pelo terminal

Liste os AVDs disponíveis:

```bash
emulator -list-avds
```

Inicie o AVD substituindo `NOME_DO_AVD` pelo nome retornado:

```bash
emulator -avd NOME_DO_AVD
```

Mantenha esse terminal aberto enquanto usa o app ou inicie o processo em
background conforme o comportamento do seu shell.

### 4.3 Usar um aparelho físico

1. Abra **Settings > About phone** no aparelho.
2. Toque sete vezes em **Build number** para habilitar as opções de
   desenvolvedor.
3. Em **Developer options**, habilite **USB debugging**.
4. Conecte o aparelho por USB.
5. Aceite a confirmação da chave RSA no aparelho.
6. Execute `adb devices` no computador.

O estado precisa ser `device`. Se aparecer `unauthorized`, desbloqueie o
aparelho e aceite a janela de autorização. Se aparecer `offline`, desconecte e
conecte o cabo novamente.

### 4.4 Validar o dispositivo

Execute:

```bash
adb start-server
adb devices
```

Resultado esperado, para emulador:

```text
List of devices attached
emulator-5554    device
```

Se não houver uma linha com estado `device`, não avance para a instalação do
APK.

## 5. Preparar o checkout do monorepo

### 5.1 Ir para a raiz correta

A raiz é a pasta que contém o `package.json` principal:

```bash
cd /caminho/para/timeline_project/main
test -f package.json
test -d apps/mobile
```

No Windows PowerShell:

```powershell
Set-Location C:\caminho\para\timeline_project\main
Test-Path package.json
Test-Path apps/mobile
```

Se qualquer verificação falhar, você está em outra pasta.

### 5.2 Instalar as dependências JavaScript

A instalação deve ser feita na raiz:

```bash
corepack pnpm install --frozen-lockfile
```

Se o lockfile não corresponder aos manifests, não remova arquivos para forçar a
instalação. Verifique se a branch está atualizada e rode a instalação normal
somente se a alteração do lockfile for intencional:

```bash
corepack pnpm install
```

### 5.3 Abrir o módulo Android no Android Studio

O projeto Gradle Android fica em `apps/mobile`, não na raiz do monorepo.

1. No Android Studio, escolha **Open**.
2. Selecione a pasta `apps/mobile`.
3. Confirme que o módulo `app` aparece no painel **Project**.
4. Aguarde o Gradle Sync terminar.
5. Se aparecer uma solicitação de JDK, selecione o JDK 21 configurado no passo
   2.5.
6. Se aparecer uma solicitação para instalar SDK ou Build Tools, aceite e
   aguarde.

O Android Studio pode permanecer aberto, mas os comandos oficiais deste runbook
continuam sendo executados a partir da raiz pelo pnpm.

## 6. Configurar o ambiente local do backend

O app Kotlin debug aponta, por padrão, para o Auth, no login e em `/api/*`:

```text
http://localhost:3002
```

O script `pnpm dev:mobile` usa `adb reverse` para fazer essa porta do
emulador/aparelho chegar ao Auth da máquina de desenvolvimento, seja qual for a
porta dele no `.env.local`. Portanto, o
backend precisa estar rodando no computador, e não dentro do emulador.

### 6.1 Definir as credenciais do 1Password

No terminal usado para iniciar os serviços, defina os pares de acesso do auth,
da API e do worker (um Environment e uma Service Account de leitura para cada um,
[1Password](./onepassword.md)):

```bash
export AUTH_OP_SERVICE_ACCOUNT_TOKEN='COLE_AQUI_O_TOKEN_DO_AUTH'
export AUTH_OP_ENVIRONMENT_ID='COLE_AQUI_O_ID_DE_auth_dev'
export API_OP_SERVICE_ACCOUNT_TOKEN='COLE_AQUI_O_TOKEN_DA_API'
export API_OP_ENVIRONMENT_ID='COLE_AQUI_O_ID_DE_api_dev'
export WORKER_OP_SERVICE_ACCOUNT_TOKEN='COLE_AQUI_O_TOKEN_DO_WORKER'
export WORKER_OP_ENVIRONMENT_ID='COLE_AQUI_O_ID_DE_worker_dev'
```

Não coloque aspas adicionais no valor real além das aspas usadas pelo shell e
não salve essas linhas em um arquivo versionado.

Valide o acesso:

```bash
pnpm secrets:check
```

Resultado esperado:

O comando mostra, por Environment, os nomes resolvidos e os que faltam, sem os
valores.

Se aparecer `o par de acesso de auth_dev não está definido`, exporte os pares no
mesmo terminal. Se aparecer variável ausente, peça ao responsável pelo
Environment para completar a configuração; não invente valores para chaves de
criptografia, banco ou autenticação.

Para manter as variáveis entre sessões, configure-as no mecanismo de segredos
aprovado pela equipe. Consulte também
[`onepassword.md`](./onepassword.md).

### 6.2 Escolher o tipo de checkout

Há dois caminhos:

- **Worktree principal:** siga o passo 6.3 e crie `.env.local` manualmente.
- **Worktree secundária:** siga o passo 6.4 e deixe o script de provisionamento
  escolher portas e bancos isolados.

Não misture os dois caminhos no mesmo checkout sem entender qual `.env.local`
está ativo.

### 6.3 Configurar a worktree principal

Este passo cria apenas configurações locais não secretas. As credenciais ficam
no 1Password.

Abra ou crie o arquivo `.env.local` na raiz com o editor de sua preferência:

```bash
${EDITOR:-vi} .env.local
```

Insira exatamente estas linhas:

```dotenv
WEB_PORT=3000
API_PORT=3001
API_HOST=127.0.0.1
AUTH_PORT=3002
AUTH_HOST=127.0.0.1
```

Salve o arquivo e confirme que ele existe:

```bash
test -f .env.local
```

Não adicione `AUTH_KEY_ENCRYPTION_KEY` ou outros segredos a esse arquivo: eles
vêm do loader do 1Password. A API e o
Auth não usam banco externo.

Se alguma das portas estiver ocupada, escolha outras portas livres e use os
mesmos números em todo o procedimento. Por exemplo, se API usar `3101` e Auth
`3102`, altere `API_PORT` e `AUTH_PORT` no `.env.local`; o script mobile lerá
`AUTH_PORT` automaticamente.

Ao trocar a porta do Auth na worktree principal, diga também aos outros serviços
onde ele está, no mesmo `.env.local`:

```dotenv
AUTH_SERVICE_URL=http://127.0.0.1:3102
BACKEND_URL=http://127.0.0.1:3102
```

Sem `AUTH_SERVICE_URL`, a API procura na porta `3002` as chaves que conferem o
crachá, não as encontra e responde 401 a tudo. `BACKEND_URL` é o endereço que o
web usa. Numa worktree secundária, os dois saem das portas dela sozinhos.

### 6.4 Configurar uma worktree secundária

Em uma worktree secundária, execute na raiz:

```bash
pnpm worktree:provision
```

Esse comando:

1. calcula portas livres e cria `.env.local` com elas;
2. publica o alias `<worktree>.braid.local` (Caddy e `/etc/hosts`);
3. aplica as migrations da API (`app.db`), dos agentes (`.data/agents.sqlite`) e do Auth nos arquivos `.data/api.sqlite` e
   `.data/auth.sqlite` da worktree e cria o usuário admin;
4. executa o build, sobe web, API e Auth e confere o login.

O comando não provisiona a worktree principal por segurança. Não use
`FORCE_MAIN=1` sem ter certeza de que deseja substituir o `.env.local` e o
ambiente local da principal.

Ao terminar, anote as portas exibidas no resumo do comando. A do Auth será usada
automaticamente por `pnpm dev:mobile`, desde que o `.env.local` permaneça na
raiz dessa mesma worktree.

## 7. Aplicar migrations

### 7.1 Worktree principal

A API e o Auth guardam tudo em arquivos SQLite na raiz do repositório,
`.data/api.sqlite` e `.data/auth.sqlite` (ADR 0024 e 0025): não há banco para
subir. Os dois aplicam as migrations pendentes sozinhos ao subir; para aplicar
antes:

```bash
pnpm secrets:exec -- pnpm db:migrate
pnpm secrets:exec -- pnpm --filter @repo/auth run db:migrate
```

### 7.2 Worktree secundária

Se você executou `pnpm worktree:provision`, não repita os comandos desta seção:
o provisionamento já aplicou as migrations.

Se o provisionamento falhou antes das migrations, corrija a mensagem de erro e
execute novamente:

```bash
pnpm worktree:provision
```

O script é idempotente: reaproveita o `.env.local` e os bancos que já existem.

## 8. Subir API e Auth

Mantenha dois terminais abertos na raiz do repositório. Ambos precisam ter os pares
`AUTH_OP_*`, `API_OP_*` e `WORKER_OP_*` configurados.

### Terminal A — API

```bash
pnpm dev:api
```

### Terminal B — Auth

```bash
pnpm dev:auth
```

Os processos ficam em modo watch. Não feche esses terminais enquanto usar o app.

Como alternativa, um único comando sobe web, API e Auth:

```bash
pnpm dev
```

O web não é necessário para abrir o app Android, mas é útil para comparação
visual e para acessar a tela web de login.

### 8.1 Verificar API e Auth

Em um terceiro terminal, confira o código HTTP de cada um:

```bash
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3001/docs
curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3002/health/ready
```

No PowerShell, use `curl.exe` no lugar de `curl` e `NUL` no lugar de `/dev/null`.

O esperado é `401` na API, que está no ar e recusa quem chega sem o crachá do
Auth, e `200` no Auth. `000` é falta de conexão.

Se você usa portas diferentes, substitua `3001` e `3002` pelos valores de
`API_PORT` e `AUTH_PORT` em `.env.local`.

Se algum não tiver conexão:

1. confirme que os terminais A e B continuam em execução;
2. confira as portas em `.env.local`;
3. confira o log do processo que falhou;
4. valide novamente `pnpm secrets:check`;
5. confira se os arquivos `.data/api.sqlite` e `.data/auth.sqlite` existem
   (a API e o Auth os criam ao subir):

   ```bash
   ls -l .data/
   ```

## 9. Configurar as URLs do app Kotlin

### 9.1 Usando as portas padrão

Nenhuma alteração é necessária. O build debug usa este endereço, tanto para o
login quanto para `/api/*`:

```text
braid.authUrl=http://localhost:3002
```

### 9.2 Usando portas diferentes

Também não é preciso mudar o app: `pnpm dev:mobile` encaminha a porta `3002` do
aparelho para a porta do Auth no `.env.local`.

Só o endereço do MCP que a tela "Chaves de acesso" copia sai com a porta `3002`.
Para copiá-lo com a porta real, crie ou edite `apps/mobile/local.properties`,
adicione a linha abaixo e instale o app de novo; o script encaminha essa porta
também:

```properties
braid.authUrl=http://localhost:PORTA_DO_AUTH
```

`braid.apiUrl` não existe mais. O build ignora essa linha, se ela ainda estiver
no arquivo, porque o app nunca fala direto com a porta da API.

Esse arquivo também pode conter `sdk.dir`. Não substitua uma linha `sdk.dir`
existente; apenas acrescente as propriedades `braid.*`.

Use `localhost`, não o IP `10.0.2.2`, quando executar pelo fluxo padrão deste
runbook. O script `scripts/mobile/dev.sh` configura o encaminhamento com
`adb reverse`.

## 10. Compilar e testar o app

### 10.1 Rodar os testes unitários Kotlin

Com o SDK configurado, execute na raiz:

```bash
pnpm --filter @repo/mobile run test
```

Esse comando não precisa de um emulador, mas precisa do JDK, do Android SDK e
das dependências Gradle disponíveis.

### 10.2 Verificar lint

```bash
pnpm --filter @repo/mobile run lint
```

O comando executa `ktlintCheck` e `lintDebug`.

### 10.3 Gerar o APK debug

```bash
pnpm --filter @repo/mobile run build
```

O APK esperado é gerado em:

```text
apps/mobile/app/build/outputs/apk/debug/app-debug.apk
```

Você não precisa gerar keystore ou definir variáveis de release para este passo.

## 11. Instalar e abrir o app

### 11.1 Caminho recomendado: `pnpm dev:mobile`

Confirme primeiro o dispositivo:

```bash
adb devices
```

Depois, na raiz do repositório, execute:

```bash
pnpm dev:mobile
```

O script faz, nesta ordem:

1. lê `AUTH_PORT` de `.env.local` ou `.env`;
2. executa `adb reverse` da porta `3002` do aparelho para a do Auth e, se ela
   for outra, também da porta real;
3. executa `installDebug` pelo Gradle;
4. abre `app.braid.mobile/.MainActivity`.

Ao final, o aplicativo Braid deve aparecer no dispositivo. A primeira execução
pode demorar porque o Gradle baixa o wrapper e as dependências.

Confirme os encaminhamentos:

```bash
adb reverse --list
```

Você deve ver `tcp:3002` encaminhada para a porta do Auth no host. A porta da API
não aparece, porque o app não a usa.

### 11.2 Caminho manual

Se precisar executar cada etapa separadamente:

```bash
AUTH_PORT=3002
adb reverse tcp:3002 "tcp:${AUTH_PORT}"
pnpm --filter @repo/mobile run android
```

Troque o valor de `AUTH_PORT` pela porta real do Auth. O comando `android` instala o debug e
abre a Activity principal, mas não configura `adb reverse` sozinho.

### 11.3 Caminho pelo Android Studio

1. Abra o projeto `apps/mobile`.
2. Aguarde o Gradle Sync.
3. Na barra superior, selecione a configuração `app`.
4. Selecione o emulador ou aparelho com estado `device`.
5. Clique em **Run**.

Antes de usar o botão **Run**, execute manualmente:

```bash
adb reverse tcp:3002 tcp:3002
```

Se o Auth usar outra porta, troque só o segundo número. O botão do Android
Studio instala e abre o app, mas não lê automaticamente `AUTH_PORT` do
`.env.local`.

## 12. Fazer login no primeiro uso

Ao abrir um banco novo, o app mostra a tela de login.

Use uma conta de desenvolvimento já existente, se a equipe fornecer uma.

Se o ambiente local estiver vazio e a política do projeto permitir criar uma
conta administrativa, configure `ADMIN_PASSWORD` no Environment local do
1Password e execute:

```bash
pnpm secrets:exec -- pnpm --filter @repo/auth run create-admin
```

Esse comando cria ou atualiza a conta:

```text
E-mail: admin@admin.com
Senha: o valor de ADMIN_PASSWORD do Environment local
```

Não passe a senha na linha de comando e não a coloque em `.env.local`.

Preencha o e-mail e a senha na tela do app. Após o login, o app deve chamar
`/api/*` no Auth com um bearer token e abrir a agenda.

## 13. Validação completa

Considere a execução concluída somente quando todos os itens abaixo forem
verdadeiros:

- [ ] `node --version` mostra Node 24 ou superior.
- [ ] `corepack pnpm --version` mostra pnpm 11.
- [ ] `java -version` e `javac -version` mostram JDK 21.
- [ ] `adb version` funciona.
- [ ] `adb devices` mostra pelo menos um dispositivo com estado `device`.
- [ ] As migrations da API foram aplicadas.
- [ ] As migrations do Auth foram aplicadas.
- [ ] API responde `401` em `/docs`.
- [ ] Auth responde `200` em `/health/ready`.
- [ ] `pnpm --filter @repo/mobile run test` passa.
- [ ] `pnpm --filter @repo/mobile run build` passa.
- [ ] `adb reverse --list` mostra `tcp:3002` encaminhada para a porta do Auth.
- [ ] O APK debug foi instalado.
- [ ] A tela de login aparece.
- [ ] O login é aceito.
- [ ] A agenda carrega dados ou uma agenda vazia sem erro de rede.

Para observar os logs do processo Android:

```bash
adb logcat --pid="$(adb shell pidof app.braid.mobile)"
```

Se `pidof` não retornar um PID, abra o app novamente e repita o comando.

## 14. Encerrar a sessão de desenvolvimento

Para parar API e Auth, volte aos terminais correspondentes e pressione
`Ctrl+C`.

Numa worktree secundária, os servidores sobem em segundo plano; encerre-os com
`pnpm worktree:stop-dev`. Os dados ficam nos arquivos SQLite em `.data/`.

Para remover o encaminhamento de portas do dispositivo:

```bash
adb reverse --remove-all
```

Para desinstalar o app debug, sem alterar o código:

```bash
adb uninstall app.braid.mobile
```

## 15. Problemas comuns

### `adb: command not found`

O `platform-tools` não está no `PATH`.

1. Abra o SDK Manager e copie o Android SDK Location.
2. Confirme que existe `<SDK>/platform-tools/adb`.
3. Adicione `<SDK>/platform-tools` ao `PATH` conforme o passo 3.3.
4. Feche e reabra o terminal.
5. Execute `adb version` novamente.

### `no devices/emulators found`

O emulador não está iniciado ou o aparelho não foi autorizado.

1. Inicie o AVD no Device Manager.
2. Aguarde a tela inicial terminar de carregar.
3. Execute `adb kill-server` e `adb start-server`.
4. Execute `adb devices`.
5. Em aparelho físico, desbloqueie a tela e aceite a chave RSA.

### `SDK location not found`

O Gradle não encontrou o SDK.

1. Confirme `ANDROID_HOME`.
2. Confirme que o diretório existe.
3. Crie `apps/mobile/local.properties` com `sdk.dir=...` conforme o passo 3.5.
4. Rode novamente o build.

### `Android Gradle plugin requires Java 17` ou erro relacionado ao JDK

O Android Gradle Plugin exige no mínimo Java 17, mas este projeto padroniza JDK
21 para manter o ambiente local igual ao CI.

1. Execute `java -version` no terminal.
2. Corrija `JAVA_HOME` para o JDK 21.
3. Configure **Gradle JDK** como JDK 21 no Android Studio.
4. Feche processos Gradle antigos:

   ```bash
   (cd apps/mobile && ./gradlew --stop)
   ```

5. Tente novamente.

### `Failed to find target with hash string android-37.1`

O SDK Platform 37.1 não está instalado.

1. Abra o SDK Manager.
2. Instale **Android SDK Platform 37.1**.
3. Instale ou atualize **Android SDK Build-Tools**.
4. Rode o build novamente.

### `pnpm secrets:check` falha

Verifique, nesta ordem:

1. Verifique os tokens sem imprimi-los:

   ```bash
   for v in AUTH_OP_SERVICE_ACCOUNT_TOKEN API_OP_SERVICE_ACCOUNT_TOKEN WORKER_OP_SERVICE_ACCOUNT_TOKEN; do
     if [ -n "${!v:-}" ]; then echo "$v definido"; else echo "$v ausente"; fi
   done
   ```

   Se algum estiver ausente, exporte-o novamente.
2. `AUTH_OP_ENVIRONMENT_ID`, `API_OP_ENVIRONMENT_ID` e `WORKER_OP_ENVIRONMENT_ID` apontam para `auth_dev`, `api_dev` e `worker_dev`.
3. Cada Service Account tem acesso ao Environment dela.
4. As variáveis de cada Environment (lista em [1Password](./onepassword.md)) estão preenchidas no 1Password.

Não substitua uma chave ausente por valor aleatório.

### API ou Auth não iniciam

1. Execute as migrations novamente (o erro aparece no terminal se um arquivo
   SQLite foi migrado por uma versão mais nova).
2. Confirme que nenhum outro processo segura o mesmo arquivo `.data/*.sqlite`.
3. Confirme `API_PORT` e `AUTH_PORT`.
4. Verifique se outra aplicação já usa as portas.
5. Leia a primeira mensagem de erro do terminal; erros posteriores podem ser
   apenas consequência da primeira falha.

### O app abre, mas mostra erro de rede

1. Confirme API e Auth com `curl` no host, como no passo 8.1.
2. Confirme o dispositivo com `adb devices`.
3. Execute `adb reverse --list`.
4. Refaça o encaminhamento, com a porta real do Auth no segundo número:

   ```bash
   adb reverse tcp:3002 tcp:3002
   ```

5. Se `apps/mobile/local.properties` tiver `braid.authUrl`, confira se a porta é
   a do Auth.
6. Reinstale o debug com `pnpm dev:mobile`.
7. Leia o Logcat para identificar se o erro é de API, Auth ou autenticação.

### O login funciona, mas a API responde 401 a tudo

O pedido chegou à API sem um crachá do Auth que ela consiga conferir.

1. Reinstale o debug com `pnpm dev:mobile`: um APK antigo ainda chama a porta da
   API direto.
2. Se a porta do Auth não for `3002` na worktree principal, confira
   `AUTH_SERVICE_URL` no `.env.local` (passo 6.3) e reinicie a API.

### O login retorna erro

1. Confirme que o Auth responde `200` em `/health/ready`.
2. Confirme que as migrations do Auth foram aplicadas.
3. Confirme e-mail e senha.
4. Se o banco for novo, crie a conta de desenvolvimento com `create-admin` e
   `ADMIN_PASSWORD`, conforme o passo 12.
5. Apague a instalação do app somente se precisar limpar uma sessão persistida:

   ```bash
   adb uninstall app.braid.mobile
   pnpm dev:mobile
   ```

### O Gradle não consegue baixar dependências

O primeiro build precisa de acesso à internet para baixar o Gradle e as
bibliotecas Maven.

1. Confirme acesso a `services.gradle.org`, `dl.google.com` e Maven Central.
2. Verifique proxy ou VPN corporativa.
3. Tente novamente sem interromper o download.
4. Não apague o cache global do Gradle como primeira tentativa.

## 16. Comandos de referência rápida

Depois que a máquina já estiver configurada, o fluxo diário é:

```bash
cd /caminho/para/timeline_project/main

# uma vez por checkout ou quando o lockfile mudar
corepack pnpm install --frozen-lockfile

# em terminais separados, com 1Password configurado
pnpm dev:api
pnpm dev:auth

# com o emulador/aparelho já em `adb devices`
pnpm dev:mobile
```

Antes da primeira execução em uma máquina nova, conclua todos os passos deste
documento; a sequência curta acima pressupõe SDK, JDK, Docker, banco e acesso
ao 1Password já configurados.

## Referências do repositório

- [`README.md`](../../README.md) — visão geral do monorepo e versões mínimas.
- [`mobile-rewrite.md`](./mobile-rewrite.md) — arquitetura e plano da reescrita
  nativa.
- [`onepassword.md`](./onepassword.md) — configuração do Environment local.
- [`mobile-release.md`](../mobile-release.md) — somente para build release e
  assinatura; não é necessário para desenvolvimento debug.
- [`scripts/mobile/dev.sh`](../../scripts/mobile/dev.sh) — `adb reverse`,
  instalação e abertura do app.
- [`apps/mobile/app/build.gradle.kts`](../../apps/mobile/app/build.gradle.kts) —
  SDK, JDK, URLs debug e dependências Android.
