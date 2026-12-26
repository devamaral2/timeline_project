# Banco do Auth

O auth guarda tudo num arquivo SQLite ([ADR 0025](../adr/0025-auth-em-sqlite.md)), sobre o mesmo cliente da API
(`packages/sqlite`).

| Onde | Arquivo |
| --- | --- |
| Produção | `/data/auth.sqlite`, no volume `auth-data` do pod `auth` |
| Worktree local | `.data/auth.sqlite`, na raiz da worktree |
| Outro caminho | `AUTH_DATABASE_PATH` |

Não há credencial de banco: o acesso ao arquivo é o acesso ao volume. O servidor e os CLIs (`create-admin`,
`rotate-signing-key`, `device-key`, `password:update`, `cleanup-auth-data`) abrem o mesmo arquivo; o `BEGIN IMMEDIATE`
faz uma escrita esperar a outra, inclusive entre processos.

## Migrations

O auth aplica as migrations pendentes ao abrir o banco, depois de copiar o arquivo para
`<arquivo>.antes-de-<migration>.sqlite`. Em produção isso acontece a cada subida do pod; não há passo de migração no
deploy. A cópia só dura enquanto a migration não dá certo: se falha e é tentada de novo, a primeira fica como está e uma
segunda, `…-ultima.sqlite`, é substituída a cada tentativa; quando dá certo, as cópias daquele banco saem. O mesmo vale
para a API. O caminho de volta de uma release é o [backup que o deploy faz antes de
aplicar](./deploy-k3s.md#migration-que-falha-na-subida-api-ou-auth-reiniciando). Para rodar sem subir o servidor:

```bash
pnpm --filter @repo/auth run db:migrate
```

Os arquivos ficam em `apps/auth/migrations/` e seguem as regras de `.agents/skills/db-migrations/SKILL.md`. Cada
migration nova sobe `auth_schema_meta.version` e `AUTH_SCHEMA_VERSION` (`apps/auth/src/db/readiness.ts`) juntos; o
deploy confere os dois com `ops/production/check-auth-schema.sh`.

## Acesso aos arquivos

O banco, o `-wal`, o `-shm` e as cópias são `0600`, e a pasta, `0700`, corrigidos a cada abertura (`@repo/sqlite`). Se o
processo não é o dono (a raiz de um volume do `local-path` costuma ser do root), o log traz `Nao deu para deixar <caminho> so
para o dono (EPERM)` e o serviço segue. Quem mexer no volume à mão deve deixar os arquivos com o uid 1000: com `0600`, um
banco de outro usuário não abre.

Para conferir em produção de quem é a pasta de cada volume (a resposta é o uid e o modo, por exemplo `1000 700`):

```bash
kubectl -n braid exec deploy/api -c api -- stat -c '%u %a' /data
kubectl -n braid exec deploy/auth -- stat -c '%u %a' /data
```

Se o uid não for 1000, a pasta segue com o modo antigo (os arquivos dentro dela já são `0600`). Ache o diretório do volume no
servidor e passe-o ao usuário do serviço; a abertura seguinte o deixa `0700`:

```bash
kubectl get pv "$(kubectl -n braid get pvc api-data -o jsonpath='{.spec.volumeName}')" -o jsonpath='{.spec.hostPath.path}{.spec.local.path}{"\n"}'
sudo chown 1000:1000 <diretório>      # e o mesmo com o pvc auth-data
kubectl -n braid rollout restart deployment/api deployment/auth
```

## Chaves de assinatura

A chave privada é guardada cifrada com a `AUTH_KEY_ENCRYPTION_KEY` e amarrada ao `kid` dela. Na primeira subida depois da
release que amarrou, o auth recifra as que estavam no formato anterior, numa transação, sem trocar `kid` nem derrubar
sessões; se a ativa não abrir, a subida falha e nada muda. A imagem anterior recusa o banco (migration `0008`), então voltar
de release restaura o `auth.sqlite` de antes, como em qualquer migration.

## Cópia pontual do Postgres antigo para o SQLite

O auth usa só o SQLite (ADR 0025), e o `deploy-release.sh` não toca mais num Postgres (#461): a cópia dos dados do banco
antigo, que ele fazia no primeiro deploy do auth em SQLite, saiu. O comando continua para quem precisa trazer um banco
antigo uma vez, à mão, com a URL do dono do banco `braid_auth` pela entrada padrão (nunca por argumento):

```bash
kubectl -n braid exec -i deploy/auth -- node apps/auth/dist/db/copy-from-postgres.cli.js --url-from-stdin
```

As chaves de assinatura chegam do Postgres no formato anterior: **reinicie o auth logo depois da cópia** (`kubectl -n braid
rollout restart deploy/auth`), que as recifra na subida. Até lá ele não assina nada.

A cópia traz usuários (com o hash da senha), papéis, permissões, chaves de dispositivo, chaves de assinatura (troca a
chave que o auth criou ao subir: os tokens já emitidos continuam válidos) e a auditoria. Sessões, refresh tokens, convites e
contadores de tentativa ficam de fora: todo mundo faz login de novo, e um convite em aberto é reemitido. É uma
transação só, conferida tabela a tabela; um arquivo que já tem usuários é recusado sem gravar nada.

Numa worktree, do Postgres local para `.data/auth.sqlite`, a URL (`AUTH_DATABASE_URL`) vem do seu shell ou da entrada
padrão: nenhum Environment do 1Password guarda o Postgres, e o `worktree:provision` não grava nada disso. O arquivo de
destino precisa estar sem usuários (descarte o `.data/auth.sqlite` antes, se puder):

```bash
AUTH_DATABASE_URL='postgres://…' pnpm secrets:exec -- pnpm --filter @repo/auth run db:copy-from-postgres
```

## Sinais de que algo está errado

- `GET /health/ready` responde **503**: o arquivo não abriu, o schema não bate com `AUTH_SCHEMA_VERSION`, ou não há
  chave de assinatura ativa (veja o runbook de rotação de chave).
- O pod não sobe e o log diz `The database was migrated by a newer build`: uma imagem mais antiga abriu um arquivo que
  uma mais nova migrou. Volte para a imagem nova ou [restaure o backup que o deploy fez antes de
  aplicar](./deploy-k3s.md#migration-que-falha-na-subida-api-ou-auth-reiniciando).
- `database is locked` depois de 5 s: outro processo segura uma transação longa no mesmo arquivo. Veja se há um CLI
  parado no meio.

## Backup e restauração

O `backup.sh` copia o arquivo com o banco no ar (`VACUUM INTO`), confere `PRAGMA integrity_check` e o guarda no pacote
cifrado como `auth.sqlite`. Nunca copie o `.sqlite` e o `-wal` soltos. Num cluster novo, siga
[restaurar um backup](./restaurar-backup.md). Para voltar só o auth num cluster em uso, pare o auth
(`kubectl -n braid scale deployment/auth --replicas=0`), ponha a cópia em `/data/auth.sqlite` no volume, apague
`auth.sqlite-wal` e `auth.sqlite-shm` e suba de novo.

## O que não fazer

- Não edite uma migration já aplicada: o migrador recusa o arquivo pelo checksum. Faça outra em cima dela.
- Não aponte dois pods para o mesmo volume: o deployment é `Recreate` de propósito.
- Não ponha o arquivo em sistema de arquivos de rede: o SQLite em WAL não funciona nele.
