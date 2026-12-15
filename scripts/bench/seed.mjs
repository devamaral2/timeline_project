// Seed de volume dos bancos da API e do Auth, so para o benchmark de latencia (scripts/bench/run.mjs).
//
// Escreve direto no SQLite (node:sqlite), em transacoes grandes, e SEMPRE numa copia do banco que o run.mjs fez
// (VACUUM INTO): nunca no `.data/` da worktree. Todo id comeca com `BENCH`, para o que e do seed ser reconhecivel.
//
// Quem e dono do que (o pior caso para o usuario medido, o admin):
//   - 40% das tarefas e dos artefatos sao do admin; o resto se espalha por 200 usuarios do seed.
//   - o Auth ganha N usuarios e N sessoes (as leituras do proxy buscam a sessao, o usuario e as permissoes).
import { DatabaseSync } from "node:sqlite";

export const OWNER_BUCKETS = 200;
export const ADMIN_TAGS = 200;
const BATCH = 50_000;

// Um ULID: 26 caracteres do alfabeto de Crockford (sem I, L, O, U). O prefixo `01BENCH` marca o que e do seed; `kind` e
// uma letra do alfabeto (T tarefa, P projeto, G tag, R recorrencia, A artefato, S sessao, M usuario).
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const crockford = (n, width) => {
  let out = "";
  for (let v = n; v > 0; v = Math.floor(v / 32)) out = CROCKFORD[v % 32] + out;
  return out.padStart(width, "0");
};
export const benchId = (kind, n) => `01BENCH${kind}${crockford(n, 18)}`;

const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const iso = (ms) => new Date(ms).toISOString();
// Um embaralhamento barato e deterministico: o mesmo seed gera os mesmos dados.
const mix = (i, salt) => Number((BigInt(i + 1) * 2654435761n + BigInt(salt) * 40503n) % 4294967296n);

const STATUSES = ["todo", "doing", "done", "done", "inHold", "cancel", "todo"];
// So `common`: a tarefa `meal`/`training` exige o artefato e os dados do seu tipo para ser lida por id (HTTP 400 sem eles).
const KINDS = ["common"];
const PRIORITIES = ["urgent", "high", "medium", "medium", "low"];

export function openFast(path) {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = OFF; PRAGMA synchronous = OFF; PRAGMA temp_store = MEMORY; PRAGMA cache_size = -262144;");
  return db;
}

/** Roda `rows` linhas em transacoes de `BATCH`, chamando `row(i)` para os parametros. */
function insertMany(db, sql, rows, row) {
  const statement = db.prepare(sql);
  for (let start = 0; start < rows; start += BATCH) {
    db.exec("BEGIN");
    const end = Math.min(rows, start + BATCH);
    for (let i = start; i < end; i++) statement.run(...row(i));
    db.exec("COMMIT");
  }
}

const adminOwns = (i) => i % 5 < 2; // 40%

/**
 * O banco da API: `n` tarefas e `n` artefatos, projetos, tags e recorrencias proporcionais.
 * `adminId` e o dono do que e do admin; `now` ancora as datas (2 anos de tarefas: 1 atras, 1 a frente).
 */
export function seedApi(db, { n, adminId, now }) {
  const nowMs = now.getTime();
  const adminProject = db.prepare("SELECT id, glyph FROM projects WHERE user_id = ? AND personal = 1").get(adminId);
  if (!adminProject) throw new Error("A copia do banco da API nao tem o projeto `diario` do admin.");
  const { glyph } = adminProject;

  db.exec("PRAGMA foreign_keys = OFF");
  const adminProjects = Math.max(10, Math.floor(n / 1000));
  const projectIdOf = (bucket) => benchId("P", bucket);
  insertMany(db, "INSERT INTO projects (id, user_id, name, glyph) VALUES (?, ?, ?, ?)", adminProjects, (i) => [
    projectIdOf(i), adminId, `bench-${i}`, glyph,
  ]);
  insertMany(db, "INSERT INTO projects (id, user_id, name, glyph) VALUES (?, ?, ?, ?)", OWNER_BUCKETS, (i) => [
    projectIdOf(100_000 + i), benchId("M", i), "bench", glyph,
  ]);
  const adminProjectOf = (i) => (mix(i, 1) % (adminProjects + 1) === 0 ? adminProject.id : projectIdOf(mix(i, 2) % adminProjects));

  insertMany(db, "INSERT INTO tags (id, user_id, name) VALUES (?, ?, ?)", ADMIN_TAGS, (i) => [benchId("G", i), adminId, `tag${i}`]);

  // Recorrencias do admin, ja materializadas alem da janela dos testes: a leitura da agenda materializa a serie, e
  // aqui o que se mede e a leitura, nao a geracao em massa.
  const recurrences = Math.max(10, Math.floor(n / 100));
  const through = iso(nowMs + 400 * DAY).slice(0, 10);
  insertMany(
    db,
    `INSERT INTO recurrences (id, user_id, project_id, freq, interval_count, time_of_day, duration_minutes, starts_on, template, materialized_through)
     VALUES (?, ?, ?, 'daily', 1, ?, 30, ?, ?, ?)`,
    recurrences,
    (i) => [
      benchId("R", i), adminId, adminProject.id, `${String(6 + (i % 14)).padStart(2, "0")}:00`,
      iso(nowMs - 400 * DAY).slice(0, 10), JSON.stringify({ name: `Serie bench ${i}` }), through,
    ],
  );

  insertMany(
    db,
    `INSERT INTO tasks (id, user_id, project_id, kind, status, priority, name, description, started_at, estimated_finish_at, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    n,
    (i) => {
      const admin = adminOwns(i);
      const startedMs = nowMs - 365 * DAY + (mix(i, 4) % (730 * 24 * 60)) * MIN;
      const status = mix(i, 5) % 100 < 60 ? STATUSES[mix(i, 6) % STATUSES.length] : null;
      // Uma tarefa sem status (de referencia) exige `startedAt`; as com status podem nao ter data (15%).
      const hasDate = status === null || mix(i, 3) % 100 < 85;
      const created = iso(startedMs - DAY);
      return [
        benchId("T", i),
        admin ? adminId : benchId("M", i % OWNER_BUCKETS),
        admin ? adminProjectOf(i) : projectIdOf(100_000 + (i % OWNER_BUCKETS)),
        KINDS[mix(i, 7) % KINDS.length],
        status,
        PRIORITIES[mix(i, 8) % PRIORITIES.length],
        `Tarefa bench ${i}`,
        `Descricao da tarefa ${i}: texto de tamanho realista para a agenda, com algumas palavras para a busca.`,
        hasDate ? iso(startedMs) : null,
        hasDate ? iso(startedMs + 60 * MIN) : null,
        created,
        created,
      ];
    },
  );
  // Uma tag por tarefa do admin (as de i % 5 < 2): o filtro por tag anda por task_tags.
  insertMany(db, "INSERT INTO task_tags (task_id, tag_id) VALUES (?, ?)", Math.ceil(n * 0.4), (k) => {
    const i = Math.floor(k / 2) * 5 + (k % 2);
    return [benchId("T", i), benchId("G", mix(i, 9) % ADMIN_TAGS)];
  });

  insertMany(
    db,
    "INSERT INTO artifacts (id, user_id, type, name, data, project_id, created_at, updated_at) VALUES (?, ?, 'text', ?, ?, ?, ?, ?)",
    n,
    (i) => {
      const admin = adminOwns(i);
      const at = iso(nowMs - (mix(i, 10) % (365 * 24 * 60)) * MIN);
      return [
        benchId("A", i),
        admin ? adminId : benchId("M", i % OWNER_BUCKETS),
        `Nota bench ${i}`,
        JSON.stringify({ body: `Nota ${i}\n\nUm texto em markdown de tamanho realista, com um paragrafo para a leitura e a busca.` }),
        admin ? adminProjectOf(i) : projectIdOf(100_000 + (i % OWNER_BUCKETS)),
        at,
        at,
      ];
    },
  );

  db.exec("PRAGMA foreign_keys = ON");
  return { adminProjects, recurrences, adminTasks: Math.ceil(n * 0.4) };
}

/** O banco do Auth: `n` usuarios (membros) e `n` sessoes ativas, uma por usuario. */
export function seedAuth(db, { n, now }) {
  const nowIso = iso(now.getTime());
  db.exec("PRAGMA foreign_keys = OFF");
  insertMany(
    db,
    "INSERT INTO users (id, email, name, password_hash, status, created_at, updated_at) VALUES (?, ?, ?, 'x', 'active', ?, ?)",
    n,
    (i) => [benchId("M", i), `bench-${i}@bench.local`, `Bench ${i}`, nowIso, nowIso],
  );
  insertMany(db, "INSERT INTO user_roles (user_id, role_key) VALUES (?, 'member')", n, (i) => [benchId("M", i)]);
  insertMany(
    db,
    "INSERT INTO sessions (id, user_id, amr, auth_time, last_used_at, created_at) VALUES (?, ?, '[\"pwd\"]', ?, ?, ?)",
    n,
    (i) => [benchId("S", i), benchId("M", i), nowIso, nowIso, nowIso],
  );
  db.exec("PRAGMA foreign_keys = ON");
}

/** Estatisticas para o planejador (como um banco em uso teria) e volta para o WAL, o modo dos servidores. */
export function finishSeed(db) {
  db.exec("ANALYZE");
  db.exec("PRAGMA journal_mode = WAL");
}

/** As violacoes de chave estrangeira do que foi semeado (vazio = ok). */
export function foreignKeyViolations(db) {
  return db.prepare("PRAGMA foreign_key_check").all();
}
