# Braid Mobile — assinatura do release

O APK de release é assinado fora do repositório. O arquivo do keystore e suas
senhas devem ficar no 1Password; o GitHub Actions recebe somente os valores
necessários através de Secrets.

## Gerar uma versão nova

```bash
pnpm release:mobile                # testes do mobile, build assinado e conferência
pnpm release:mobile --skip-tests   # sem os testes
pnpm release:mobile --install      # e instala no aparelho visível no `adb devices`
pnpm release:mobile --bump patch   # sobe a versão base (patch, minor ou major)
pnpm release:mobile --drive        # e envia o APK para o Google Drive
```

A skill `/publicar-mobile` roda `--bump patch --drive` (ou a parte que você passar).

O script (`scripts/mobile/release.sh`) lê as seis variáveis do ambiente e completa
o que faltar com `apps/mobile/.secrets/release.env` (fora do Git, uma linha
`CHAVE=valor` por variável; outro arquivo com `BRAID_MOBILE_RELEASE_ENV`). Cada
execução recebe um `versionCode` maior que o anterior (minutos desde
2024-01-01 UTC), então o APK instala por cima da versão já instalada, e um
`versionName` com a data (`0.1.0-20261117.2338`). A base é a versão de
`apps/mobile/package.json` mais um patch por commit (sem merges) que mexeu em `apps/mobile`,
`packages/contracts`, `packages/theme` ou `packages/timeline` desde o último commit que alterou
essa versão (`scripts/mobile/auto-version.sh`): o release automático, que não usa `--bump`,
também avança. Commitar o bump de um release manual zera a contagem. Depois do build ele confere a assinatura contra o
keystore, a versão e as URLs de produção dentro do APK (e que não sobrou
`localhost`), e copia o resultado para `dist/mobile/braid-<versão>.apk` e
`dist/mobile/braid-latest.apk`. Mudanças não commitadas em `apps/mobile` ou
`packages` entram no APK; o script avisa quando há alguma.

## Versão automática

Quando uma rodada do timer de limpeza remove ao menos uma worktree, ela dispara o
serviço de usuário `braid-android-release`
(`scripts/worktree/android-release.mjs`). `pnpm worktree:pr-cleanup:install`
instala os dois; rodar a limpeza à mão não dispara o serviço.

- Gera só se a `origin/main` mudou `apps/mobile`, `packages/contracts`,
  `packages/theme` ou `packages/timeline` desde o último APK automático. Sem APK
  automático anterior, gera.
- Roda `release.sh --drive`, com testes e sem `--bump`: a base da versão é a de
  `apps/mobile/package.json` mais os commits do app desde então (`auto-version.sh`); nada muda
  no repositório.
- Compila num clone próprio, em `~/.local/share/braid/android-release`; o APK da
  última execução fica em `dist/mobile/` dele. A assinatura e as URLs vêm de
  `apps/mobile/.secrets/release.env` da principal.
- O commit publicado fica em `.git/braid-android-release/publicado` e só avança
  quando o envio ao Drive termina. Uma falha é tentada de novo na próxima remoção
  ou settle, ou na hora com `systemctl --user start braid-android-release`.

O T3 Code remove as próprias worktrees, então a limpeza nunca as veria para
publicar. Por isso a ação "Publicar Android" do `t3.json` roda no settle
(`android-release.mjs --request`) e anota o pedido no mesmo serviço. Settle é o
fim da conversa e, na maioria das vezes, o merge da PR. Sem o serviço instalado
nesta máquina, a ação publica ali mesmo; as ações do `t3.json` são importadas uma
vez em Settings → Projects → Actions.

Log: `journalctl --user -u braid-android-release`. Para saber se geraria agora:
`node scripts/worktree/android-release.mjs --check`; `--no-drive` compila sem
publicar.

## Google Drive

O `--drive` envia `braid-<versão>.apk` e `braid-latest.apk` para a pasta
`Braid/APKs` (`BRAID_DRIVE_FOLDER`) do remote `gdrive` (`BRAID_DRIVE_REMOTE`)
do rclone e mostra o link do arquivo. O remote é conferido antes do build. A
versão nova só é gravada em `apps/mobile/package.json` depois que o APK passa
na conferência, e fica sem commit.

Depois que o tamanho do APK novo no Drive bate com o local, os `braid-*.apk`
anteriores da pasta vão para a lixeira do Drive: ficam só o novo e o
`braid-latest.apk`. A lixeira guarda cada um por 30 dias, e as cópias de
`dist/mobile/` não são tocadas. Se a limpeza falhar, o script avisa com um `!`
e a publicação continua válida.

Configuração única por máquina:

```bash
sudo pacman -S rclone
```

```bash
rclone config create gdrive drive scope=drive.file
```

O segundo comando abre o navegador para o login no Google. O escopo
`drive.file` só dá ao rclone acesso aos arquivos que ele mesmo criou.

## Gerar o keystore uma única vez

Defina senhas fortes e mantenha-as no item do 1Password antes de executar:

```bash
export MOBILE_KEYSTORE_PASSWORD='senha-do-keystore'
export MOBILE_KEY_PASSWORD='senha-da-chave'
export MOBILE_KEY_ALIAS='braid-release'
scripts/mobile/generate-release-keystore.sh
```

Guarde `apps/mobile/.secrets/braid-release.jks` no item de assinatura do Braid
Mobile no 1Password. Não faça commit do arquivo nem das senhas.

## Configurar o GitHub Actions

Crie estes Secrets no repositório, usando o mesmo item do 1Password:

- `MOBILE_KEYSTORE_BASE64`: conteúdo base64 do arquivo `.jks` (por exemplo,
  `base64 -w0 apps/mobile/.secrets/braid-release.jks`)
- `MOBILE_KEYSTORE_PASSWORD`
- `MOBILE_KEY_ALIAS`
- `MOBILE_KEY_PASSWORD`
- `MOBILE_API_BASE_URL`: URL HTTPS do **gateway Auth** de produção (a mesma de
  `MOBILE_AUTH_BASE_URL`), não a do serviço da API; veja "Qual URL usar" abaixo
- `MOBILE_AUTH_BASE_URL`: URL HTTPS real do auth de produção

O endereço do MCP que a tela "Chaves de acesso" copia sai do de autenticação: `https://auth.<domínio>` vira
`https://api.<domínio>/mcp`, o `MCP_PUBLIC_URL` do web. Só numa instalação que publique o MCP em outro endereço,
passe `MOBILE_MCP_PUBLIC_URL` no ambiente do `assembleRelease`.

Quando uma alteração do mobile chegar à `main`, o job `mobile-release` decodifica
o keystore apenas no diretório temporário do runner, executa `assembleRelease` e
publica o APK assinado como artifact `braid-mobile-release`. Nenhum APK é
publicado automaticamente na Play Store.

## Qual URL usar

O app manda o bearer do usuário em toda chamada, e quem valida esse bearer é o
gateway Auth, que repassa `/api/*` à API com o crachá curto que assina em cada pedido (a API só
confia nesse crachá, ADR 0070). A API interna não aceita o bearer do app e responde 401 a tudo. Por isso
`MOBILE_API_BASE_URL` aponta para o mesmo host do Auth (`https://auth.<domínio>`).

Antes do build o `release.sh` lê `/.well-known/jwks.json` desse endereço, que o Auth publica sem credencial: 200 passa,
401 é a API interna (recusa) e 421 é um nome que o Auth não atende (`AUTH_PUBLIC_HOSTS`, ADR 0083; recusa). Qualquer
outra resposta só avisa.

Em 2026-12-01 o Ingress de produção do host `api.` passou a apontar para o
serviço certo (antes ia para o Auth, e o app só funcionava por isso). Os APKs
feitos com `MOBILE_API_BASE_URL=https://api.…` pararam de conectar; o
`release.sh` recusa o endereço da API interna (ele responde 401).

## Build local assinado

```bash
export MOBILE_KEYSTORE_PATH="$PWD/apps/mobile/.secrets/braid-release.jks"
export MOBILE_KEYSTORE_PASSWORD='senha-do-keystore'
export MOBILE_KEY_ALIAS='braid-release'
export MOBILE_KEY_PASSWORD='senha-da-chave'
export MOBILE_API_BASE_URL='https://auth.seu-dominio.tld'
export MOBILE_AUTH_BASE_URL='https://auth.seu-dominio.tld'
cd apps/mobile
./gradlew assembleRelease
```

Sem as seis variáveis, `assembleRelease` falha intencionalmente para impedir
que um APK sem assinatura ou apontando para um placeholder seja gerado por
engano.

## Validação manual contra produção

Esta etapa exige um domínio de produção real, um dispositivo/emulador Android
conectado e uma conta de teste. O repositório não contém credenciais nem
assume um domínio; `api.SEUDOMINIO` e `auth.SEUDOMINIO` são rejeitados pelo
build de release.

Com o APK assinado gerado e o dispositivo visível em `adb devices`:

```bash
adb install -r apps/mobile/app/build/outputs/apk/release/app-release.apk
adb shell am start -n app.braid.mobile/.MainActivity
```

Faça login com a conta de teste e percorra todos os itens de
[`docs/mobile-parity.md`](mobile-parity.md), registrando no issue RAF-178 cada
divergência encontrada. Inclua pelo menos: agenda, criação/edição/exclusão,
tags, voz, lembretes, chat e histórico.
