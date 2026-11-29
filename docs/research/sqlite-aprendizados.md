# SQLite em aplicações como as nossas: o que aprendemos com t3code, hermes-agent e ai-memory

Pesquisa feita em 2026-11-24 para preparar a troca de Postgres por SQLite no
`timeline_project`. Lemos o código dos três projetos que já usam SQLite em produção e
fizemos um inventário de tudo que o `timeline_project` usa hoje do Postgres.

| Repositório | Commit lido | Linguagem |
|---|---|---|
| `t3code` (`~/Documents/projects/t3code`) | `32882540` (2026-11-11) | TypeScript, Node, Effect |
| `hermes-agent` (`~/Documents/projects/hermes-agent`) | `e3bf4be5` (2026-11-11) | Python |
| `ai-memory` (`~/Documents/projects/ai-memory`) | `8591d758` (2026-11-22) | Rust |
| `timeline_project` (este repositório) | `899d3331` (2026-11-24) | NestJS, Drizzle, `pg` |

As citações seguem o formato `repositório/caminho:linha`. Sem prefixo, o caminho é deste
repositório. Os fatos gerais sobre o SQLite apontam para a documentação oficial em
sqlite.org.

## Resumo

- **Os três projetos convergem nos fundamentos.** Usam WAL, `busy_timeout` explícito,
  `BEGIN IMMEDIATE` em toda escrita, uma única conexão de escrita e conexões de leitura
  abertas como somente leitura, `journal_size_limit` para o arquivo `-wal` não crescer
  sem limite, e SQL escrito à mão, sem ORM.
- **Na migração, cada um escolheu um caminho.** O t3code usa migrações TypeScript numeradas,
  todas numa única transação. O hermes-agent usa um schema declarativo que adiciona as
  colunas que faltam na abertura e numera só as migrações de dados. O ai-memory usa arquivos
  SQL imutáveis, embutidos no binário pela biblioteca refinery, com uma transação por arquivo.
- **Os três recusam abrir um banco que uma versão mais nova já migrou**, ou ao menos detectam
  esse caso. O Drizzle não faz isso.
- **O `ALTER TABLE` do SQLite não muda PK, CHECK nem tipo.** Hermes-agent e ai-memory
  reconstroem a tabela: criam uma nova, copiam os dados, apagam a antiga e renomeiam. O
  t3code evita esse caso só acrescentando ou removendo colunas.
- **`PRAGMA foreign_keys` não tem efeito dentro de uma transação.** O `drizzle-kit` gera
  `PRAGMA foreign_keys=OFF` no meio do SQL que o migrator do Drizzle roda dentro de `BEGIN`.
  Na prática, a reconstrução de uma tabela-pai com `ON DELETE CASCADE` apagaria as filhas
  (seção 2.5).
- **No `timeline_project`, o difícil não é trocar o driver.** O código depende de recursos
  que só o Postgres tem: fila com `FOR UPDATE SKIP LOCKED`, advisory locks no auth, arrays,
  `timestamptz` com `interval` e `AT TIME ZONE`, e o "SQL do agente", que usa o parser do
  Postgres. A seção 5 lista cada um.
- **Duas coisas ajudam.** Produção roda uma réplica por serviço, e a API e o auth já têm
  bancos separados. Cada serviço pode ter o seu arquivo SQLite, sem escritores de processos
  diferentes disputando o mesmo arquivo.

---

## 1. Os três projetos lado a lado

| | t3code | hermes-agent | ai-memory |
|---|---|---|---|
| Driver | `node:sqlite` (`DatabaseSync`) por trás do `SqlClient` do Effect (`t3code/packages/shared/src/nodeSqliteClient.ts:1`) | `sqlite3` da biblioteca padrão, síncrono (`hermes-agent/hermes_state.py:797-812`) | `rusqlite 0.41` com SQLite embutido, mais `refinery 0.10` (`ai-memory/Cargo.toml:127-128`) |
| Bancos | Um: `statev2.sqlite` (`t3code/apps/server/src/config.ts:150`). O mobile tem outro, via `expo-sqlite` | Mais de 12 por perfil. `state.db` é o central (`hermes-agent/hermes_state.py`) | Um: `<data_dir>/db/memory.sqlite` (`ai-memory/crates/ai-memory-store/src/lib.rs:156-158`) |
| Escrita | Uma conexão, controlada por um semáforo de 1 vaga (`nodeSqliteClient.ts:1082`) | Uma conexão de escrita por processo, com retry na aplicação (`hermes_state.py:1014-1070`) | Uma thread que é dona da conexão e recebe comandos por um canal `mpsc` (`ai-memory/crates/ai-memory-store/src/writer.rs:1-8`) |
| Leitura | 4 conexões em worker threads, abertas com `readOnly` (`nodeSqliteClient.ts:296-297`) | Pool de conexões `mode=ro`, usado só quando o banco está em WAL (`hermes_state.py:765-773`, `:861-882`) | Até 4 conexões `SQLITE_OPEN_READ_ONLY`, rodando em `spawn_blocking` (`ai-memory/crates/ai-memory-store/src/reader.rs:3275-3296`) |
| Consultas | Template `sql\`...\`` com parâmetros, `AS "camelCase"` e linhas validadas por `Schema` | SQL à mão com `?` e `sqlite3.Row` | SQL à mão com `prepare_cached` e mapeamento manual em `query_map` |
| Versão do schema | Tabela `effect_sql_migrations` | Tabela `schema_version`, hoje em 33 (`hermes-agent/hermes_state_common.py:296`) | Tabela `refinery_schema_history` |
| Formato da migração | 82 arquivos `.ts` numerados (`001_` a `082_`) | DDL declarativo, mais uma cadeia de migrações de dados | 112 arquivos `V01__*.sql` a `V112__*.sql` |
| Transação da migração | Uma só, para todas as pendentes | Uma transação para a abertura do schema; backfills grandes em lotes | Uma por arquivo |
| Banco de versão mais nova | Bloqueia antes de abrir (`t3code/apps/server/src/cloud/servicePreflight.ts:63-69`) | Só no banco de métricas (`hermes-agent/hermes_cli/observability/shared_metrics.py:529-545`) | Recusa com `DataSchemaAhead` (`ai-memory/crates/ai-memory-store/src/migrations.rs:130-150`) |
| Mudança de PK, CHECK ou tipo | Não faz; só `ADD COLUMN` e `DROP COLUMN` | Reconstrói a tabela dentro de `BEGIN IMMEDIATE` | Reconstrói a tabela, com chaves estrangeiras desligadas em volta do runner |
| Testes | `:memory:` para migrações, arquivo temporário para WAL | Sempre arquivo em `tmp_path` | `open_in_memory()` para migrações, `TempDir` para WAL |

---

## 2. Como cada um faz migração

### 2.1 t3code: migrações TypeScript numeradas, todas numa transação

- **Formato.** Cada migração é um arquivo `NNN_Nome.ts` que exporta um `Effect` e escreve
  SQL com o mesmo template `sql\`...\`` do resto do código
  (`t3code/apps/server/src/persistence/Migrations/001_OrchestrationEvents.ts:1-28`). As 82
  migrações ficam registradas num array `as const`, com imports estáticos e sem varrer
  pastas em tempo de execução (`t3code/apps/server/src/persistence/Migrations.ts:89-173`). Um
  teste confirma que todo arquivo da pasta está nesse registro
  (`t3code/apps/server/src/persistence/Migrations.test.ts:183-196`).
- **Runner.** É o `Migrator` da biblioteca Effect. Ele cria
  `effect_sql_migrations (migration_id, created_at, name)`, lê o maior id registrado e roda
  só os ids acima dele, em ordem numérica
  (`t3code/.repos/effect/packages/effect/src/sql/Migrator.ts:165-169`, `:271-298`).
- **Transação.** Tudo roda numa única transação, aberta com `BEGIN IMMEDIATE`. O registro das
  migrações pendentes é gravado *antes* de elas rodarem (`Migrator.ts:304-315`, `:352`).
  Se qualquer uma falhar, o schema e o histórico voltam juntos. Se um segundo processo tentar
  migrar ao mesmo tempo, ele esbarra na chave primária do registro e recebe `Locked`.
- **Limite do runner.** Ele compara só ids e ignora os nomes. Um id novo que colida com um
  já registrado nunca roda. O t3code se protege disso com `assertV2MigrationsCanRun`, que
  recusa um histórico em que esse salto pularia o schema V2
  (`t3code/apps/server/src/persistence/Migrations.ts:215-218`).
- **Banco de versão mais nova.** `BUILD_MIGRATION_HEAD` é o maior id que o build conhece
  (`t3code/apps/server/src/persistence/databaseMigrationHead.ts:7`). Antes de subir, o
  serviço lê o banco em modo somente leitura e bloqueia se houver id acima desse valor,
  com uma mensagem que diz isso (`t3code/apps/server/src/cloud/servicePreflight.ts:52-69`).
- **CLI contra servidor.** Um comando de CLI que precisaria migrar o banco de um servidor
  vivo falha com `ServerOwnsDatabaseError` em vez de mudar o schema por baixo dele
  (`t3code/apps/server/src/persistence/Sqlite.ts:25-37`).
- **Troca de formato.** O banco antigo `state.sqlite` não é migrado no lugar. Ele é copiado
  com o backup online do SQLite para um diretório temporário e publicado com `fs.link`, que
  nunca sobrescreve um arquivo existente
  (`t3code/apps/server/src/persistence/initializeV2Database.ts:62-80`).
- **ALTER TABLE.** O t3code nunca reconstrói tabelas. Usa `ADD COLUMN` depois de conferir
  `PRAGMA table_info` (`t3code/apps/server/src/persistence/Migrations/017_ProjectionThreadsArchivedAt.ts:6-16`),
  além de `DROP COLUMN`, `DROP TABLE` e `DROP INDEX`.
- **Dados.** Backfills ficam dentro da própria migração, por exemplo preenchendo uma coluna
  nova com `json_extract` (`t3code/apps/server/src/persistence/Migrations/075_SubagentDeliveryState.ts:8-14`).
  O teste migra até N-1, insere os dados antigos e migra até N
  (`t3code/apps/server/src/persistence/Migrations/024_BackfillProjectionThreadShellSummary.test.ts:9-18`).
- **Funções auxiliares congeladas.** Uma função usada por migrações não acompanha o código
  vivo: "Migrations are history, so they must not follow the live source control hosts"
  (`t3code/apps/server/src/persistence/Migrations/legacyThreadPullRequestKey.ts:3-6`).
- **Mobile.** Usa `PRAGMA user_version` e DDL idempotente a cada abertura, sem histórico
  (`t3code/apps/mobile/src/persistence/mobile-database.ts:133-166`). Isso basta porque o
  banco do mobile é só cache.

### 2.2 hermes-agent: schema declarativo e migrações numeradas só para dados

- **Versão.** A tabela `schema_version` guarda o número 33
  (`hermes-agent/hermes_state_common.py:296`, `:459-461`). O projeto não usa
  `PRAGMA user_version`.
- **Ordem na abertura** (`hermes-agent/hermes_state_schema.py:899-995`):
  1. roda `executescript(SCHEMA_SQL)`, em que todas as tabelas usam `CREATE TABLE IF NOT EXISTS`;
  2. roda `_reconcile_columns`, que compara cada tabela real (via `PRAGMA table_info`) com o DDL
     declarado e faz `ADD COLUMN` do que falta (`hermes_state_schema.py:731-765`);
  3. corrige os formatos que `ADD COLUMN` não resolve, como PK errada;
  4. cria os índices que dependem das colunas recém-adicionadas (`DEFERRED_INDEX_SQL`);
  5. roda `_run_data_migrations`, a cadeia numerada que só contém backfills
     (`hermes_state_schema.py:1020-1126`).
- **Consequência.** Coluna ou tabela nova não sobe o número da versão. A docstring diz que
  "reordered migrations can never skip a column"
  (`hermes-agent/hermes_state_schema.py:899-903`). O que o DDL declarado espera é obtido
  executando o `SCHEMA_SQL` num banco `:memory:` e lendo `PRAGMA table_info`, sem regex
  (`hermes_state_schema.py:683-730`).
- **Processos em paralelo.** Se dois processos abrem o banco ao mesmo tempo, o erro
  `duplicate column` só quer dizer que o outro chegou antes. Erro de lock é relançado para o
  retry com espera aleatória tentar de novo (`hermes_state_schema.py:750-765`).
- **Reconstrução de tabela.** Para mudar PK, CHECK ou tipo, o código faz
  `RENAME → CREATE → INSERT … SELECT → DROP → recriar índices` dentro de um `BEGIN IMMEDIATE`
  (`hermes-agent/hermes_state_schema.py:778-803`). Isso fecha uma janela real: sem o
  `IMMEDIATE`, outro processo que abrisse o banco entre o `RENAME` e o `CREATE` deixaria
  linhas órfãs na tabela antiga. O cron reconstrói para alargar um CHECK e relê o schema
  depois de pegar o lock, para a reconstrução não acontecer duas vezes
  (`hermes-agent/cron/executions.py:108-118`).
- **Backfills pesados.** Um `UPDATE` na tabela inteira segurou o lock de escrita por 261 s
  num banco de 835 mil linhas. O código passou a fatiar por `rowid`, com um commit por fatia
  (`hermes-agent/hermes_state_schema.py:1127-1157`).
- **FTS.** O índice de busca tem uma versão própria (`fts_storage_version`) para a migração
  cara ser opcional sem segurar as outras (`hermes-agent/hermes_state_common.py:301-315`).
- **Bancos menores.** Não têm número de versão: usam `CREATE TABLE IF NOT EXISTS` mais
  `add_column_if_missing`, que ignora só o erro `duplicate column name`
  (`hermes-agent/hermes_cli/sqlite_util.py:82-97`). O banco de métricas é a exceção e recusa
  uma versão que não conhece (`hermes-agent/hermes_cli/observability/shared_metrics.py:529-557`).

### 2.3 ai-memory: arquivos SQL imutáveis, embutidos no binário

- **Formato.** São 112 arquivos `V<n>__nome.sql` em `ai-memory/crates/ai-memory-store/migrations/`,
  incorporados ao binário na compilação por `refinery::embed_migrations!("migrations")`
  (`ai-memory/crates/ai-memory-store/src/migrations.rs:5`). O controle fica em
  `refinery_schema_history`, com versão, nome, data de aplicação e checksum.
- **Runner** (`migrations.rs:1-32`):
  - `set_abort_divergent(true)` aborta se o checksum de uma migração já aplicada mudou, ou
    seja, se alguém editou um arquivo já publicado;
  - `set_abort_missing(true)` aborta se o histórico tem uma versão que o binário não conhece.
- **Transação.** Cada arquivo roda na sua própria transação. Se o V31 falha, o histórico
  para no V30 e o V31 é desfeito; um teste confirma isso (`migrations.rs:494-560`).
- **Banco de versão mais nova.** O código separa "lacuna no histórico" de "banco de versão
  mais nova". No segundo caso devolve `DataSchemaAhead`, com uma mensagem que diz para rodar
  uma versão pelo menos tão nova quanto a que gravou o banco (`migrations.rs:130-150`,
  `ai-memory/crates/ai-memory-store/src/error.rs:126-143`).
- **Imutabilidade garantida no CI.** Um script falha o CI se algum `V*.sql` existente mudar
  em relação ao merge-base (`ai-memory/scripts/check-migrations-immutable.sh:12-26`).
- **Reconstrução de tabela.** Aparece em 28 migrações, quase todas para alargar um CHECK. Como
  o `PRAGMA` dentro da transação do refinery é ignorado, o `Store::open` desliga as chaves
  estrangeiras em volta do runner inteiro (`ai-memory/crates/ai-memory-store/src/lib.rs:275-280`;
  explicado em `migrations/V95__message_editing_state.sql:9-12`).
- **Backfills fora da migração.** A migração só faz o DDL barato. O backfill roda na subida,
  em lotes de 5.000, com `wal_checkpoint(TRUNCATE)` entre eles e um cursor que pode ser
  retomado (`ai-memory/crates/ai-memory-store/src/ops.rs:2022-2150`). Marcadores de progresso
  persistidos evitam varrer tudo de novo a cada subida (`migrations/V104__backfill_watermarks_and_indexes.sql:1-7`).
- **Snapshot antes de migrar.** O servidor copia o diretório de dados antes de abrir o banco
  (`ai-memory/crates/ai-memory-cli/src/commands/serve.rs:1299-1315`). Para voltar de versão,
  restaura-se o snapshot. Abrir o banco com o binário antigo não é uma opção.
- **Fim de linha.** Builds antigos de Windows gravaram checksums com CRLF. O reparo reescreve
  só os checksums históricos conhecidos (`migrations.rs:42-103`). A lição: fixar o fim de
  linha em `.gitattributes` desde o começo.

### 2.4 timeline_project hoje

- **API.** As migrações são geradas por `drizzle-kit generate` (`apps/api/drizzle.config.ts:18-22`)
  e aplicadas por `drizzle-kit migrate`, nunca na subida do processo (`apps/api/src/main.ts:23-25`).
  O controle fica em `drizzle.__drizzle_migrations`. Há 9 migrações, algumas editadas à mão
  (`DEFERRABLE`, seeds), conforme `docs/tdd/novo-banco-de-dados.md:43-47`.
- **Auth.** Usa um migrator próprio. Ele lê `apps/auth/drizzle/`, filtra
  `^\d{4}_[a-z0-9_]+\.sql$`, aplica em ordem lexicográfica com uma transação por arquivo e
  registra o nome do arquivo em `drizzle.applied_migrations` (`apps/auth/src/db/migrate.ts:10`,
  `:41-47`, `:65-68`). O `meta/_journal.json` do auth só tem a entrada `0000`, então o
  migrator do Drizzle não é usado ali.
- **Deploy.** Faz backup, confere a versão do schema do auth (`ops/production/check-auth-schema.sh:6-11`),
  roda os dois `db:migrate` num container descartável e só então roda o `kubectl apply`
  (`ops/production/deploy-release.sh:16-54`).
- **Worktrees.** Criam `<slug>` e `<slug>_auth` no Postgres compartilhado da porta 54391 e
  rodam os dois `db:migrate` (`scripts/worktree/provision-env.sh:126-148`).

### 2.5 Drizzle com SQLite: o que muda e o que preocupa

O `drizzle-orm` 0.45.2 instalado tem os drivers `better-sqlite3`, `libsql`, `bun-sqlite`,
`d1`, `expo-sqlite`, `op-sqlite`, `durable-sqlite` e `sqlite-proxy`. Não tem driver para
`node:sqlite`.

O migrator de SQLite do Drizzle (`drizzle-orm/sqlite-core/dialect.js:643-676`):

- cria `__drizzle_migrations (id SERIAL PRIMARY KEY, hash text, created_at numeric)`;
- lê a última linha pelo `created_at` **antes** de abrir a transação;
- abre `BEGIN` comum, não `IMMEDIATE`, e roda todas as pendentes;
- aplica uma migração se o `created_at` dela for maior que o da última linha registrada,
  sem conferir o nome e sem conferir o hash.

O que isso implica:

1. **Migração mergeada fora de ordem é pulada sem aviso.** Se uma branch traz uma migração
   com data anterior à última já aplicada, ela nunca roda. O migrator de Postgres tem o
   mesmo comportamento (`drizzle-orm/pg-core/dialect.js:56-66`). É a mesma armadilha do t3code
   (só ids acima do maior), mas sem a proteção que o t3code acrescentou.
2. **Não protege contra dois migrators ao mesmo tempo.** A leitura acontece fora da
   transação e o `BEGIN` é deferred. Hoje isso não pesa, porque só o deploy migra, num único
   container.
3. **Não detecta banco de versão mais nova.** Uma imagem antiga abre o banco e não percebe nada.
4. **`PRAGMA foreign_keys=OFF` não tem efeito.** Para mudar uma coluna em SQLite, o
   `drizzle-kit generate` emite `PRAGMA foreign_keys=OFF; CREATE TABLE __new_x …;
   INSERT INTO __new_x … SELECT …; DROP TABLE x; ALTER TABLE __new_x RENAME TO x;
   PRAGMA foreign_keys=ON;` (`drizzle-kit/bin.cjs:25193-25231`). O migrator roda esse SQL
   dentro de `BEGIN`, e o SQLite documenta que esse PRAGMA "is a no-op within a transaction"
   ([pragma foreign_keys](https://www.sqlite.org/pragma.html#pragma_foreign_keys)). Com as
   chaves estrangeiras ligadas, `DROP TABLE` faz um `DELETE FROM` implícito que dispara as
   ações das chaves estrangeiras ([foreignkeys §5](https://www.sqlite.org/foreignkeys.html#fk_schemacommands)).
   Uma tabela-pai como `tasks`, com filhas em `ON DELETE CASCADE`, perderia as filhas. O
   ai-memory resolveu isso desligando as chaves estrangeiras fora da transação, em volta do
   runner.

### 2.6 Comparação das migrações

| Pergunta | t3code | hermes-agent | ai-memory | Drizzle (SQLite) | Auth do timeline (hoje) |
|---|---|---|---|---|---|
| Onde fica o registro | `effect_sql_migrations` | `schema_version` (uma linha) | `refinery_schema_history` | `__drizzle_migrations` | `drizzle.applied_migrations` |
| Unidade de controle | id numérico | número da versão de dados | versão, nome e checksum | `created_at` da pasta | nome do arquivo |
| Como decide o que aplicar | ids acima do maior registrado | colunas por diferença; dados pela versão | o que não está no histórico, abortando em divergência | `created_at` maior que o último | arquivos ainda não registrados |
| Transação | uma para todas, `BEGIN IMMEDIATE` | a abertura do schema; backfills em fatias | uma por arquivo | uma para todas, `BEGIN` | uma por arquivo |
| Edição de migração publicada | não detecta | não se aplica | aborta pelo checksum, e o CI bloqueia | não detecta | não detecta |
| Banco de versão mais nova | bloqueia antes de abrir | não detecta (só métricas) | `DataSchemaAhead` | não detecta | `check-auth-schema.sh` no deploy |
| Reconstrução de tabela | evita | `BEGIN IMMEDIATE` mais `RENAME` | `_new`, cópia, `RENAME`, chaves estrangeiras desligadas fora | gerada, mas com o PRAGMA sem efeito | não se aplica (Postgres) |
| Backfill pesado | dentro da migração | fatias por `rowid` | fora da migração, em lotes, com checkpoint | dentro da migração | dentro da migração |

---

## 3. Padrões que se repetem: o que copiar

### 3.1 PRAGMAs de partida

| PRAGMA | t3code | hermes-agent | ai-memory | Por quê |
|---|---|---|---|---|
| `journal_mode` | `WAL` | `WAL`, com volta para `DELETE` em NFS, SMB, FUSE e ZFS | `WAL` | Leitores não bloqueiam o escritor |
| `synchronous` | `NORMAL` | `FULL` no macOS e no Kanban | `NORMAL` | Com `NORMAL`, o fsync acontece só no checkpoint. Um crash do app não perde nada; uma queda do sistema pode desfazer os últimos commits sem corromper o banco (`t3code/apps/server/src/persistence/Sqlite.ts:52-54`) |
| `busy_timeout` | 5000 ms | 1 s no driver mais retry na aplicação (20 a 60 s) | 5000 ms | Esperar o lock em vez de falhar com `SQLITE_BUSY` |
| `foreign_keys` | `ON` | `ON` onde há chaves estrangeiras | `ON` depois das migrações, `OFF` durante | Vem desligado por padrão e vale por conexão |
| `journal_size_limit` | 128 MiB | 64 MiB (8 MiB no Kanban) | 64 MiB | Sem limite, o `-wal` fica do tamanho da maior transação que já houve. No hermes-agent, um optimize de 3 GB deixou um WAL de 3 GB (`hermes-agent/hermes_state_wal.py:86-93`) |
| `temp_store` | `MEMORY` | configurável | `MEMORY` | Ordenações e journals temporários ficam na RAM |
| `checkpoint_fullfsync` | `ON` | `ON` no macOS | — | No macOS, o fsync comum não esvazia o cache do disco |
| `auto_vacuum` | `INCREMENTAL`, só em banco vazio | — | — | Num banco que já existe, exige `VACUUM` offline (`t3code/apps/server/src/persistence/Sqlite.ts:46-50`) |
| estatísticas | apaga `sqlite_stat1` e roda `ANALYZE sqlite_schema` na subida | — | `analysis_limit=400` mais `PRAGMA optimize` na abertura | Estatísticas coletadas com a tabela pequena levam o planner a varrer a tabela inteira depois que ela cresce |

### 3.2 Uma conexão de escrita, leitores somente leitura

O SQLite aceita um escritor por vez. Os três projetos assumem isso em vez de brigar com o limite:

- **ai-memory**: uma thread é dona da conexão de escrita e recebe comandos por um canal. O
  código diz que isso "eliminates the `database is locked` failure mode […] by construction"
  (`ai-memory/crates/ai-memory-store/src/writer.rs:1-8`).
- **t3code**: um semáforo de uma vaga na conexão de escrita e leituras em worker threads.
  Uma consulta pesada não trava o event loop.
- **hermes-agent**: uma conexão de escrita por processo, um pool `mode=ro` e retry com espera
  aleatória quando há disputa entre processos.

Os leitores abrem o arquivo como somente leitura (`readOnly`, `mode=ro`,
`SQLITE_OPEN_READ_ONLY`). Isso é mais seguro que `PRAGMA query_only`, que o próprio SQL pode
desligar. O t3code recusa ligar o worker de leitura se o banco não estiver em WAL
(`t3code/packages/shared/src/nodeSqliteClient.ts:197-215`). Sem WAL, o lock de leitura
bloquearia os commits.

**No NestJS**: a forma mais simples é uma conexão de escrita (`better-sqlite3` ou `libsql`)
num provider singleton, com as transações de escrita passando por uma fila serial, e uma ou
mais conexões `readonly` para leitura. `better-sqlite3` é síncrono e bloqueia o event loop
durante a consulta. Para consultas pesadas, use um worker thread, como o t3code, ou `libsql`.

### 3.3 `BEGIN IMMEDIATE` em toda escrita

Os três fazem isso, e pelo mesmo motivo: uma transação deferred que já leu não consegue
esperar o lock quando tenta escrever. Ela falha com `SQLITE_BUSY_SNAPSHOT`, e o
`busy_timeout` não resolve.

- `t3code/packages/shared/src/nodeSqliteClient.ts:1251-1252`
- `hermes-agent/hermes_state.py:1014-1022`
- `ai-memory/crates/ai-memory-store/src/lib.rs:266-273`, com teste de regressão em
  `ai-memory/crates/ai-memory-store/tests/suite/writer_immediate.rs:45-58`

No Postgres, `BEGIN` basta. No SQLite, não. Toda transação de escrita do Drizzle precisa
abrir com `IMMEDIATE`: `db.transaction(fn, { behavior: "immediate" })` no driver SQLite.

### 3.4 Quem garante que existe um único dono do arquivo

- **t3code**: uma transação `BEGIN EXCLUSIVE` com `busy_timeout = 0` sobre um arquivo vazio,
  `server-owner.sqlite`. O sistema solta o lock quando o processo morre, mesmo com SIGKILL
  (`t3code/apps/server/src/serverOwnership.ts:179-211`).
- **ai-memory**: `flock` em `.serve.lock` e uma checagem de processos irmãos antes de
  comandos destrutivos (`ai-memory/crates/ai-memory-cli/src/commands/serve.rs:217-273`,
  `ai-memory/crates/ai-memory-cli/src/process_guard.rs:19-62`).
- **hermes-agent**: `flock` na inicialização entre processos e `F_OFD_SETLK` para que um
  `close()` de outro trecho do código não cancele os locks POSIX do WAL
  (`hermes-agent/hermes_state_lockguard.py:1-30`).

No `timeline_project`, isso substitui a garantia que hoje vem do Postgres. Os CLIs do auth
(`create-admin`, `rotate-signing-key`, `cleanup-auth-data`) abririam o mesmo arquivo que o
servidor.

### 3.5 Tipos

| Conceito | t3code | hermes-agent | ai-memory |
|---|---|---|---|
| Data e hora | `TEXT` ISO-8601 | `TEXT` ou `REAL` (epoch) | `INTEGER` em microssegundos |
| JSON | `TEXT`, validado por `Schema` na leitura | `TEXT`, lido com `json_extract` protegido por `json_valid` (`hermes-agent/hermes_state_common.py:90-97`) | `TEXT`, com `json_extract` e `json_each` |
| Booleano | `INTEGER` 0/1 | `INTEGER` 0/1 | `INTEGER` 0/1 |
| ID | `TEXT` | `TEXT` | `BLOB` de 16 bytes |

Nenhum usa `STRICT`. Os três validam os tipos na aplicação.

### 3.6 Manutenção e backup

- **Backup**: todos usam a API de backup online do SQLite e nunca copiam `-wal` ou `-shm`
  soltos. O hermes-agent exclui esses arquivos de propósito: um snapshot novo com um WAL
  antigo gera um restore inconsistente (`hermes-agent/hermes_cli/backup.py:126-131`).
- **VACUUM**: sempre offline ou opcional, porque reescreve o banco inteiro e precisa de
  espaço livre do tamanho dele (`ai-memory/crates/ai-memory-store/src/ops.rs:7262-7266`).
  Depois dele vem um `wal_checkpoint(TRUNCATE)`. O hermes-agent só roda `VACUUM` se 25% ou
  mais das páginas estiverem livres (`hermes-agent/hermes_state_common.py:298-303`).
- **Recuperação de espaço com o banco no ar**: o t3code chama `incremental_vacuum(1)` uma
  página por vez, até 1024 páginas por passada
  (`t3code/apps/server/src/persistence/DatabaseStorage.ts:124-129`).

### 3.7 Testes

- Para migrações e SQL puro, banco em memória (`:memory:`).
- Para WAL, workers e locks, arquivo em diretório temporário. O ai-memory deixa isso escrito:
  "a fixture on the in-memory journal cannot see the defect"
  (`ai-memory/crates/ai-memory-store/tests/suite/wal_bounds.rs:1-15`).
- Para migrações de dados, migrar até N-1, inserir os dados e migrar até N. O t3code e o
  ai-memory expõem `runMigrations({ toMigrationInclusive })` e `run_to(conn, N)`.
- Um banco por teste, um arquivo por teste. Substitui o `CREATE DATABASE api_test_<uuid>` e
  o `TRUNCATE … RESTART IDENTITY CASCADE` de hoje
  (`apps/api/src/infrastructure/persistence/testing/postgres-test-context.ts:28-65`).

---

## 4. Armadilhas documentadas no código

| Armadilha | Fonte |
|---|---|
| `PRAGMA foreign_keys` não tem efeito dentro de uma transação. Desligue antes de abrir a transação da migração | `ai-memory/.../migrations/V95__message_editing_state.sql:9-12`; `hermes-agent/hermes_state_schema.py:861-866` |
| Um `UPDATE` grande segura o lock de escrita por minutos. Fatie por `rowid` | `hermes-agent/hermes_state_schema.py:1127-1157`; `ai-memory/.../ops.rs:2037-2059` |
| Um backfill numa transação só deixa o WAL do tamanho do banco | `ai-memory/.../ops.rs:2037-2059` |
| `executescript` (Python) faz commit implícito e não serve dentro de transação | `hermes-agent/hermes_state_schema.py:316-325` |
| `DROP TRIGGER IF EXISTS` pega o lock de escrita mesmo sem mudar nada | `hermes-agent/hermes_state_schema.py:281-315` |
| `IN (?, …)` tem limite de variáveis (999 em builds anteriores à 3.32). Fatie em ~900 | `hermes-agent/hermes_state_common.py:452-459` |
| Trocar o modo de WAL para DELETE com o banco no ar destrói commits que outros processos ainda não passaram para o arquivo principal | `hermes-agent/hermes_state_wal.py:265-267` |
| WAL quebra em NFS, SMB e alguns FUSE, e corrompe em ZFS sob carga | `hermes-agent/hermes_state_wal.py:24-30` |
| `with conn:` (Python) não fecha a conexão e vaza descritores | `hermes-agent/hermes_cli/sqlite_util.py:1-11` |
| O tokenizer do FTS5 é fixado no `CREATE`. Trocar exige recriar a tabela e reindexar | `ai-memory/.../migrations/V97__fts_split_path_separators.sql:1-17` |
| CRLF muda o checksum da migração | `ai-memory/crates/ai-memory-store/src/migrations.rs:34-103` |
| Um runner que pula ids menores ou iguais ao maior registrado ignora migrações fora de ordem | `t3code/apps/server/src/persistence/Migrations.ts:215-218`; `drizzle-orm/sqlite-core/dialect.js:654-668` |
| `SELECT *` em código antigo quebra quando entram colunas novas. Liste as colunas | `hermes-agent/hermes_cli/observability/shared_metrics.py:547-550` |
| No SQLite, `LIKE` já ignora maiúsculas e minúsculas em ASCII, e o `lower(...) LIKE` de hoje passa a ser redundante | [sqlite.org/lang_expr.html#like](https://www.sqlite.org/lang_expr.html#like) |

---

## 5. O que isso significa para o timeline_project

### 5.1 O que existe hoje

- **Dois bancos Postgres**: `braid` (API) e `braid_auth` (auth), definidos em
  `ops/production/deploy-release.sh:36` e `:40`. São 28 tabelas no total (13 na API e 15 no
  auth) e 18 migrações (9 em cada).
- **A API** usa `drizzle(pool)`, mas boa parte do código é SQL cru: 22 arquivos com
  `` sql`…` `` e 3 arquivos que usam o `Pool` direto (`jobs/postgres-job.store.ts`,
  `requests/postgres-candidate.query.ts`, `requests/postgres-request.store.ts`).
- **O auth** não usa Drizzle em tempo de execução. Faz 69 chamadas a `query()` escritas à mão,
  em 16 arquivos (`apps/auth/src/db/client.ts:12-24`).
- **Produção** tem uma réplica por serviço (`ops/production/apps.template.yaml:7`, `:107`,
  `:156`). O worker de jobs de IA roda no mesmo processo da API
  (`apps/api/src/infrastructure/jobs/jobs.service.ts:97-99`). O MCP e o Hermes não acessam o banco.

### 5.2 O que não tem equivalente direto em SQLite

| # | Dependência | Onde | O que fazer em SQLite |
|---|---|---|---|
| 1 | Fila com `FOR UPDATE SKIP LOCKED`, CTE e `RETURNING`; prazo de reserva com `clock_timestamp()` e `interval` | `apps/api/src/infrastructure/persistence/jobs/postgres-job.store.ts:70-135`; teste de corrida em `apps/api/src/infrastructure/persistence/integration/schema.integration.test.ts:474-494` | Com um único escritor, `UPDATE jobs SET … WHERE id = (SELECT id … LIMIT 1) RETURNING …` dentro de `BEGIN IMMEDIATE` já garante a exclusão. O prazo de reserva passa a ser calculado em epoch ms pela aplicação. A promessa de que duas instâncias da API nunca pegam o mesmo job (`docs/runbook/ai-jobs.md:38-41`) deixa de valer |
| 2 | `pg_advisory_xact_lock` e `SELECT … FOR UPDATE` no auth e na API | `apps/api/src/infrastructure/persistence/shared/tx.ts:15`; `apps/auth/src/db/transaction-locks.ts:4`; `apps/auth/src/auth-core/persistence/postgres-session.repository.ts:130-139` | `BEGIN IMMEDIATE` já serializa todos os escritores do arquivo. Os locks por usuário viram no-op, e os de processos diferentes (CLIs do auth) dependem do dono único do arquivo (3.4). Por ser o auth, isso precisa de revisão de segurança |
| 3 | Arrays `integer[]` e `text[]`, com `cardinality`, `ALL()`, `<@` e `array_agg … FILTER` | `apps/api/src/infrastructure/persistence/database/schema/tasks.ts:59-62`, `:127`, `:142`; `apps/auth/drizzle/0002_authentication_sessions.sql:1-3` | JSON em `TEXT` com `json_array_length` e `json_each`, ou uma tabela filha. Um CHECK em SQLite não aceita subquery, então parte da validação passa para a aplicação |
| 4 | `timestamptz`, `now()`, `clock_timestamp()`, `interval` e `AT TIME ZONE 'America/Sao_Paulo'` | `apps/api/src/infrastructure/persistence/database/schema/tasks.ts:56-79`, `:134`; `apps/api/src/infrastructure/persistence/agent-sql/logical-schema.ts:65` | Escolher uma representação (epoch ms em `INTEGER` é a mais simples para comparar e calcular) e passar o relógio e o fuso para a aplicação |
| 5 | "SQL do agente": parser `libpg-query`, `pg_catalog`, `SET LOCAL TIME ZONE` e `statement_timeout`, `READ ONLY` | `apps/api/src/infrastructure/persistence/agent-sql/validate-agent-sql.ts:1`, `:33`; `apps/api/src/infrastructure/persistence/agent-sql/postgres-scoped-sql.query.ts:59-61`; `apps/api/src/infrastructure/persistence/agent-sql/sql-policy.ts:62-88` | Reescrever para o dialeto do SQLite (com outro validador e uma conexão `readOnly`, que já impede escrita) ou desligar a funcionalidade. Nenhum driver resolve isso |
| 6 | `UNIQUE … DEFERRABLE` para reordenar com `position = position + 1` | `apps/api/drizzle/0000_initial.sql:128` | SQLite só adia chaves estrangeiras. Reordenar em duas fases (posições negativas primeiro) |
| 7 | `jsonb ||` como merge | `apps/api/src/infrastructure/persistence/requests/postgres-request.store.ts:296`, `:412`, `:465`, `:488` | `json_patch()`. Em SQLite, `||` concatena texto e geraria JSON inválido sem erro |
| 8 | Regex `~` em CHECK; triggers `plpgsql`; papéis `auth_owner` e `auth_runtime` com GRANT | `apps/auth/drizzle/0001_users_invites.sql:10`; `apps/auth/drizzle/0000_infrastructure.sql:46-54`; `apps/auth/ops/grant-runtime.sql:2-9` | Validação na aplicação; `CREATE TRIGGER … RAISE(ABORT)` para manter o `audit_log` só com inserções; permissão de arquivo no lugar dos papéis |
| 9 | `ON CONFLICT` sobre índice parcial, que garante a materialização de série uma única vez | `apps/api/src/infrastructure/persistence/tasks/repositories/postgres-task.repository.ts:67-70`; `apps/api/src/infrastructure/persistence/database/schema/tasks.ts:100-105` | O SQLite aceita, mas o `WHERE` do `ON CONFLICT` precisa bater exatamente com o do índice. Cobrir com teste |
| 10 | Operação: `pg_dump`/`pg_restore`, StatefulSet com PVC, Postgres compartilhado das worktrees, Testcontainers nos testes | `ops/production/backup.sh:12-47`; `scripts/worktree/provision-env.sh:126-169`; `test/integration/api.global-setup.ts:5` | Backup online (`VACUUM INTO` ou a API de backup) e `PRAGMA integrity_check`; um PVC por serviço; um arquivo por worktree e por teste |

### 5.3 O que já ajuda

- Uma réplica por serviço, com o worker de IA no mesmo processo da API. O modelo de um
  escritor por arquivo cabe sem mudar a implantação.
- API e auth já são bancos separados, sem consultas que cruzem os dois. Cada pod fica com o
  seu arquivo e o seu PVC.
- Não usa `pgEnum`, `LISTEN/NOTIFY`, full-text, GIN nem sequences. A fila já é por polling
  (`apps/api/src/infrastructure/jobs/jobs.service.ts:101-115`).
- Os IDs de domínio são ULID gerados em JS. O único `gen_random_uuid()` é o token de reserva
  da fila.
- `RETURNING`, `ON CONFLICT`, `WITH RECURSIVE`, comparação de tuplas, `NULLS LAST`, índices
  parciais e índices de expressão existem no SQLite 3.35 ou mais recente e no `sqlite-core`
  do Drizzle.

### 5.4 Decisões antes de começar

1. **Driver.** `better-sqlite3` é síncrono, o mais usado com Drizzle e tem migrator pronto.
   `libsql` é assíncrono e serve tanto para arquivo local quanto remoto. `node:sqlite` é o
   que o t3code usa, mas o Drizzle 0.45.2 não tem driver para ele.
2. **Como migrar.** Ver 5.5.
3. **Ordem.** A API e o auth podem migrar em momentos diferentes. O auth tem menos código,
   mas concentra os riscos de segurança (itens 2 e 8 de 5.2).
4. **Destino do SQL do agente** (item 5 de 5.2): reescrever ou desligar.
5. **Representação do tempo** (item 4 de 5.2): decidir antes de escrever o novo schema,
   porque afeta todas as tabelas.
6. **Como levar os dados de produção** do Postgres para o arquivo SQLite: script de
   exportação e importação, com validação de contagens e checksums.

### 5.5 Recomendação para as migrações

Usar o `drizzle-kit generate` só para **gerar** o SQL, que será revisado e editado como já
acontece hoje (`docs/tdd/novo-banco-de-dados.md:43-47`). A aplicação das migrações fica com
um runner próprio, uma evolução do migrator que o auth já tem (`apps/auth/src/db/migrate.ts`).
O desenho junta o que deu certo nos três projetos:

- **Registro por arquivo**, com nome e checksum (SHA-256 do conteúdo), como o ai-memory. Uma
  migração mergeada fora de ordem roda, em vez de ser pulada.
- **Uma transação por arquivo, aberta com `BEGIN IMMEDIATE`**, como o ai-memory e o auth de
  hoje. O registro é gravado dentro da mesma transação.
- **`PRAGMA foreign_keys=OFF` antes do runner e `ON` depois**, fora de qualquer transação.
  `PRAGMA foreign_key_check` antes do `ON`. Remover dos arquivos gerados os
  `PRAGMA foreign_keys` que o `drizzle-kit` emite.
- **Recusar banco de versão mais nova**: se o registro tem um arquivo que o build não
  conhece, falhar com uma mensagem clara, como o `DataSchemaAhead` do ai-memory e o
  preflight do t3code.
- **Migrações imutáveis, garantidas pelo CI**, com um script como
  `ai-memory/scripts/check-migrations-immutable.sh`, e `*.sql text eol=lf` no `.gitattributes`.
- **Backup online antes de migrar**, já no lugar do `pg_dump` do `deploy-release.sh`.
- **Backfills grandes fora da migração**, em lotes, quando aparecerem.
- **Testes** que migram até N-1, inserem dados e migram até N, num arquivo temporário.

Manter o `drizzle-kit migrate` também funciona enquanto só o deploy migra. Mas o item 4 de
2.5 (o PRAGMA sem efeito) exige editar à mão toda migração que reconstrói uma tabela, e não
há proteção contra migração fora de ordem nem contra banco de versão mais nova.

---

## Fontes

Código lido (fonte primária), nos commits da tabela do topo:

- `t3code`: `packages/shared/src/nodeSqliteClient.ts`, `apps/server/src/persistence/`
  (`Sqlite.ts`, `Migrations.ts`, `Migrations/`, `databaseMigrationHead.ts`,
  `initializeV2Database.ts`, `DatabaseStorage.ts`, `DatabaseMaintenance.ts`), `apps/server/src/serverOwnership.ts`,
  `apps/server/src/cloud/servicePreflight.ts`, `apps/server/src/orchestration-v2/EventSink.ts`,
  `apps/mobile/src/persistence/mobile-database.ts`, `.repos/effect/packages/effect/src/sql/Migrator.ts`.
- `hermes-agent`: `hermes_state.py`, `hermes_state_common.py`, `hermes_state_schema.py`,
  `hermes_state_wal.py`, `hermes_state_maintenance.py`, `hermes_state_lockguard.py`,
  `hermes_cli/sqlite_util.py`, `hermes_cli/kanban_db_connect.py`, `cron/executions.py`,
  `hermes_cli/observability/shared_metrics.py`, `hermes_cli/backup.py`.
- `ai-memory`: `crates/ai-memory-store/src/` (`lib.rs`, `migrations.rs`, `writer.rs`,
  `reader.rs`, `ops.rs`, `error.rs`), `crates/ai-memory-store/migrations/`,
  `crates/ai-memory-cli/src/commands/serve.rs`, `scripts/check-migrations-immutable.sh`.
- `timeline_project`: `apps/api/src/infrastructure/persistence/`, `apps/auth/src/`,
  `apps/api/drizzle/`, `apps/auth/drizzle/`, `ops/production/`, `scripts/worktree/provision-env.sh`.
- Drizzle instalado: `drizzle-orm@0.45.2` (`sqlite-core/dialect.js`, `pg-core/dialect.js`) e
  `drizzle-kit@0.31.10` (`bin.cjs`).

Documentação do SQLite:

- [PRAGMA foreign_keys](https://www.sqlite.org/pragma.html#pragma_foreign_keys): não tem
  efeito dentro de uma transação.
- [Foreign keys, §5](https://www.sqlite.org/foreignkeys.html#fk_schemacommands): `DROP TABLE`
  faz um `DELETE` implícito.
- [Write-Ahead Logging](https://www.sqlite.org/wal.html) e [How to corrupt](https://www.sqlite.org/howtocorrupt.html):
  WAL em sistemas de arquivos de rede e locks POSIX.
- [BEGIN TRANSACTION](https://www.sqlite.org/lang_transaction.html): `DEFERRED`, `IMMEDIATE`, `EXCLUSIVE`.
- [ALTER TABLE](https://www.sqlite.org/lang_altertable.html): o que não pode ser alterado e o
  procedimento de reconstrução da tabela.
