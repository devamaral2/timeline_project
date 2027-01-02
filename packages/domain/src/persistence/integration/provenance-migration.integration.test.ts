import { DatabaseSync, loadMigrations, migrateDatabase, pendingMigrations } from "@repo/sqlite";
import { describe, expect, test } from "vitest";
import { APP_MIGRATIONS_DIR } from "../database/app-database";

/**
 * Os checksums que as migrations ja tinham quando viviam em `apps/api/migrations` (sha256 do arquivo, fim de linha
 * normalizado), tirados do historico do git antes da mudanca de pasta. Um banco que ja aplicou 0000..0018 guarda
 * exatamente isto em `schema_migrations`: se um arquivo mudar, o banco existente passa a ser visto como editado.
 */
const APPLIED_BEFORE_THE_MOVE: Record<string, string> = {
  "0000_inicial.sql": "97bfd900821ffe7d528e95a0ded7af0c9c1db7a5edeb0a68936299f33023aa4f",
  "0001_tarefa_de_chat.sql": "0eb11e5fcb1a7a4f8daa74b404400cf343925db2927df6f5949d3e13ef197537",
  "0002_transcricao_do_youtube.sql": "b7a30ff25ae461cd8c7597f1cda3b43107c56dd7a1e3f73cfb7d437cd8ced52f",
  "0003_modelo_do_artefato.sql": "145af59e273f4e08807d90fc053ec48d8458566b214761f16cae201ac89227ca",
  "0004_projeto_no_artefato.sql": "ea7f307ddc5e549c44604bfc6ac377d8190bbef696d842b5aa478381c07d0d58",
  "0005_descricao_do_projeto.sql": "4f17c9222e15f59f3fe0210af423f3de5778c16c9f9af81b9b3c0f6585e655da",
  "0006_resumo_do_whatsapp.sql": "a5c5ac916ea8b179b83ebfd3a9948ccbc528056c1b112b62aeaf9c62af5b73dc",
  "0007_tarefa_de_deploy.sql": "c4b1f8e5e2e84f081ad27e81df03f9bc54ca8d13ced75646427b51a4886b71b8",
  "0008_log_da_etapa_de_deploy.sql": "20e1b8f50aeca27e540739abd1a5f511dcf22df5bc1bd1060f0ae8adcf586b0b",
  "0009_log_removido_do_deploy.sql": "ce74a87213b6063d1f8c6d1e0353cf559c96cdce1b434ca6f9b0ce64880294ad",
  "0010_glifo_e_cor_do_projeto.sql": "f7f97cf425337b444f0a1790ff21657a3a7d25634dff5e79859271088e1479bd",
  "0011_mais_glifos_do_projeto.sql": "1511ba2c5c3e18d093b1f391522da50363e3f09e3a61a18ddbb575c83f85ff7c",
  "0012_mais_formas_do_projeto.sql": "4c184cce5d03beafcb7a3ff94da083777554488cbc468f9b792447a33572aa6c",
  "0013_mais_formas_do_projeto.sql": "7977ca13b03f27cc9c5f082bd5b64e1ee96eb21fd6f83d474ae90b91166d8d93",
  "0014_chat_local.sql": "0d93739879a2acb2c6125b9619859a90f8860d588acb55a3f865d72e284e5288",
  "0015_catalogo_da_marca_do_projeto.sql": "3152f65c0542fa3584111d59d46fc23ef2318123dfeec6fb1a1cf0a9904bca28",
  "0016_marca_em_uso_do_projeto.sql": "6773d9b952264559ddf581402932e17907a8cd7f792ffb12aebaf230254568ee",
  "0017_treinos_do_relogio.sql": "b9d4ca1924ddb959f476e22930f925d88c62854ff2b49952e050b4d0ab7998c5",
  "0018_execucao_agendada.sql": "ded7c07c15277a56b47bbdf55802423e3bc385f54a3c6f739253b9b137196fb9",
};

const PROVENANCE = "0019_proveniencia_e_idempotencia.sql";
const CONTRACTION = "0020_contracao_do_trabalho_de_agente.sql";
const TASK_STATUS = "0021_status_de_tarefa.sql";
const BOOKMARK = "0022_artefato_salvo.sql";
const VAULT = "0023_vault.sql";
const PROJECT_RUN = "0024_projeto_guarda_a_execucao.sql";
const DEFAULT_MODEL = "0025_modelo_padrao.sql";
const ROUTER_MODEL = "0026_modelo_do_roteador.sql";
const PERSON_AGENTS = "0027_agentes_da_pessoa.sql";
const MODEL_EFFORTS = "0028_esforco_e_chaves_do_padrao.sql";
const CUSTOM_TYPES = "0030_tipos_de_artefato_da_pessoa.sql";
const CONTENT_ORIGIN = "0031_origem_do_conteudo.sql";
const CUSTOM_TYPE_ORIGIN = "0032_origem_dos_tipos_da_pessoa.sql";
const MACHINES = "0033_maquinas_da_pessoa.sql";
const MACHINE_MODELS = "0034_modelos_da_maquina.sql";
const MACHINE_ORDERS = "0035_ordens_ao_computador.sql";
const WRITE_PERMISSIONS = "0036_permissoes_de_escrita.sql";
const WRITE_REQUESTS = "0037_pedidos_de_escrita.sql";
const WRITE_CONTINUATION = "0038_continuacao_dos_pedidos_de_escrita.sql";
const WRITE_PINNED_STATE = "0039_estado_preso_dos_pedidos.sql";
const AGENT_FEATURES = "0040_recursos_dos_agentes.sql";
const PERSON_SKILLS = "0041_skills_da_pessoa.sql";
const CUSTOM_PROVIDERS = "0042_outros_provedores.sql";
const CUSTOM_APIS = "0043_apis_personalizadas.sql";
const OLLAMA_MODELS = "0044_modelos_do_ollama.sql";
const PROJECT_CODE = "0045_projeto_com_repositorio.sql";
const NO_TURN_ORDERS = "0046_sem_ordens_de_turno.sql";
const WRITTEN_SKILLS = "0047_skills_criadas_pela_pessoa.sql";
const NO_DATA_COLLECTION = "0048_sem_coleta_de_dados.sql";

describe("as migrations que ja foram aplicadas", () => {
  test("um banco que parou na 0018 so tem as que vieram depois pendentes, sem ser visto como mais novo ou editado", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE schema_migrations (name TEXT PRIMARY KEY NOT NULL, checksum TEXT NOT NULL, applied_at TEXT NOT NULL DEFAULT '')");
    const insert = db.prepare("INSERT INTO schema_migrations (name, checksum) VALUES (?, ?)");
    for (const [name, checksum] of Object.entries(APPLIED_BEFORE_THE_MOVE)) insert.run(name, checksum);

    const pending = pendingMigrations(db, loadMigrations(APP_MIGRATIONS_DIR));

    expect(pending.map((migration) => migration.name)).toEqual([PROVENANCE, CONTRACTION, TASK_STATUS, BOOKMARK, VAULT, PROJECT_RUN, DEFAULT_MODEL, ROUTER_MODEL, PERSON_AGENTS, MODEL_EFFORTS, CUSTOM_TYPES, CONTENT_ORIGIN, CUSTOM_TYPE_ORIGIN, MACHINES, MACHINE_MODELS, MACHINE_ORDERS, WRITE_PERMISSIONS, WRITE_REQUESTS, WRITE_CONTINUATION, WRITE_PINNED_STATE, AGENT_FEATURES, PERSON_SKILLS, CUSTOM_PROVIDERS, CUSTOM_APIS, OLLAMA_MODELS, PROJECT_CODE, NO_TURN_ORDERS, WRITTEN_SKILLS, NO_DATA_COLLECTION]);
  });
});

/** A migration `0019` abre `created_by_run_id` e `idempotency_key` em `tasks` e `artifacts` (spec #346). */
describe("a migration da proveniencia e da idempotencia", () => {
  const migrations = loadMigrations(APP_MIGRATIONS_DIR);
  const index = migrations.findIndex((migration) => migration.name === PROVENANCE);

  function databaseBefore(): DatabaseSync {
    expect(index).toBeGreaterThan(0);
    const db = new DatabaseSync(":memory:");
    migrateDatabase(db, { migrations: migrations.slice(0, index) });
    db.exec(`
      INSERT INTO projects (id, user_id, name, personal, glyph) VALUES ('d1', 'user-1', 'diario', 1, 'wave'), ('d2', 'user-2', 'diario', 1, 'wave');
      INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name) VALUES
        ('antiga', 'user-1', 'd1', 'human', 'common', 'todo', 'Ja existia');
      INSERT INTO artifacts (id, user_id, project_id, type, name, data) VALUES
        ('nota-antiga', 'user-1', 'd1', 'text', 'Nota', '{"body":"a"}');`);
    return db;
  }

  const insertTask = (db: DatabaseSync, id: string, userId: string, key: string | null, runId: string | null = null) =>
    db
      .prepare(`INSERT INTO tasks (id, user_id, project_id, actor, kind, status, name, idempotency_key, created_by_run_id)
        VALUES (?, ?, ?, 'agent', 'request', 'completed', 'T', ?, ?)`)
      .run(id, userId, userId === "user-1" ? "d1" : "d2", key, runId);
  const insertArtifact = (db: DatabaseSync, id: string, userId: string | null, key: string | null, runId: string | null = null) =>
    db
      .prepare(`INSERT INTO artifacts (id, user_id, project_id, type, name, data, idempotency_key, created_by_run_id)
        VALUES (?, ?, ?, 'text', 'A', '{"body":"a"}', ?, ?)`)
      .run(id, userId, userId === "user-1" ? "d1" : userId === "user-2" ? "d2" : null, key, runId);

  test("o que ja existia segue como estava, sem proveniencia e sem chave", () => {
    const db = databaseBefore();

    migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });

    expect(db.prepare("SELECT created_by_run_id AS run, idempotency_key AS key FROM tasks WHERE id = 'antiga'").get()).toEqual({ run: null, key: null });
    expect(db.prepare("SELECT created_by_run_id AS run, idempotency_key AS key FROM artifacts WHERE id = 'nota-antiga'").get()).toEqual({ run: null, key: null });
    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  test("created_by_run_id e um identificador logico: nenhuma chave estrangeira aponta para outro banco", () => {
    const db = databaseBefore();
    migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });

    insertTask(db, "t1", "user-1", null, "run-que-nao-existe-aqui");
    insertArtifact(db, "a1", "user-1", null, "run-que-nao-existe-aqui");

    expect(db.prepare("PRAGMA foreign_key_check").all()).toEqual([]);
    for (const table of ["tasks", "artifacts"]) {
      const references = db.prepare(`SELECT "from" AS column FROM pragma_foreign_key_list('${table}')`).all().map((row) => (row as { column: string }).column);
      expect(references).not.toContain("created_by_run_id");
    }
  });

  test.each([
    ["tarefa", insertTask],
    ["artefato", insertArtifact],
  ] as const)("a chave de idempotencia da %s e unica por usuario e so vale quando existe", (_name, insert) => {
    const db = databaseBefore();
    migrateDatabase(db, { migrations: migrations.slice(0, index + 1) });

    insert(db, "x1", "user-1", "run-1:chamada-1");
    insert(db, "x2", "user-2", "run-1:chamada-1");
    insert(db, "x3", "user-1", null);
    insert(db, "x4", "user-1", null);

    expect(() => insert(db, "x5", "user-1", "run-1:chamada-1")).toThrow(/UNIQUE/);
    expect(() => insert(db, "x6", "user-1", "")).toThrow(/CHECK/);
  });
});
