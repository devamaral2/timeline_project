import { isAgentFeatureId, MODEL_EFFORTS, personAgentNameKey, PERSON_AGENT_ICONS, PERSON_AGENT_KINDS, PERSON_AGENT_ORIGINS } from "@repo/contracts";
import { ROLES } from "@repo/contracts/agent-runs";
import { c, type RowDecoder, rowDecoder, sql, type SqliteDatabase } from "@repo/sqlite";
import type { PersonAgentStore, PersonAgentWrite } from "../../person-agents/ports/person-agent-store";
import type { StoredPersonAgent } from "../../person-agents/types/person-agent";

const row = rowDecoder({
  id: c.text,
  kind: c.oneOf(PERSON_AGENT_KINDS),
  origin: c.oneOf(PERSON_AGENT_ORIGINS).nullable(),
  name: c.text,
  icon: c.oneOf(PERSON_AGENT_ICONS),
  when: c.text,
  how: c.text,
  access: c.oneOf(ROLES).nullable(),
  modelProvider: c.text.nullable(),
  modelId: c.text.nullable(),
  modelEffort: c.oneOf(MODEL_EFFORTS).nullable(),
  modelFast: c.boolean,
  modelUltracode: c.boolean,
  modelNoDataCollection: c.boolean,
  features: c.json<string[]>().nullable(),
  programs: c.json<string[]>().nullable(),
  skills: c.json<string[]>(),
  position: c.integer,
  removedAt: c.timestamp.nullable(),
});

const byPerson = (userId: string) => sql`
  SELECT id, kind, origin, name, icon, when_to_use AS "when", how_to_work AS "how", access,
    model_provider AS "modelProvider", model_id AS "modelId", model_effort AS "modelEffort",
    model_fast AS "modelFast", model_ultracode AS "modelUltracode",
    model_no_data_collection AS "modelNoDataCollection", features, programs, skills, position, removed_at AS "removedAt"
  FROM person_agents WHERE user_id = ${userId}`;

function toAgent({ modelProvider, modelId, modelEffort, modelFast, modelUltracode, modelNoDataCollection, removedAt, features, ...agent }: typeof row extends RowDecoder<infer Row> ? Row : never): StoredPersonAgent {
  return {
    ...agent,
    // Um recurso que saiu do app nao derruba a leitura: so deixa de contar.
    features: features?.filter(isAgentFeatureId) ?? null,
    model: modelProvider && modelId && modelEffort
      ? {
          provider: modelProvider, model: modelId, effort: modelEffort, ...(modelFast ? { fast: true } : {}), ...(modelUltracode ? { ultracode: true } : {}),
          ...(modelNoDataCollection ? { noDataCollection: true } : {}),
        }
      : null,
    removed: removedAt !== null,
  };
}

const list = (values: readonly string[] | null) => (values === null ? null : sql.json(values));

export class SqlitePersonAgentStore implements PersonAgentStore {
  constructor(
    private readonly db: SqliteDatabase,
    private readonly clock: () => Date = () => new Date(),
  ) {}

  async list(userId: string): Promise<StoredPersonAgent[]> {
    return (await this.db.all(byPerson(userId), row)).map(toAgent);
  }

  async write<T>(userId: string, decide: (rows: readonly StoredPersonAgent[]) => PersonAgentWrite<T>): Promise<T> {
    return this.db.transaction(async (tx) => {
      const outcome = decide((await tx.all(byPerson(userId), row)).map(toAgent));
      if (outcome.delete !== undefined) await tx.execute(sql`DELETE FROM person_agents WHERE id = ${outcome.delete} AND user_id = ${userId}`);
      const now = this.clock();
      for (const agent of outcome.save ?? []) {
        const { provider = null, model = null, effort = null, fast = false, ultracode = false, noDataCollection = false } = agent.model ?? {};
        await tx.execute(sql`
          INSERT INTO person_agents (id, user_id, kind, origin, name, name_key, icon, when_to_use, how_to_work, access,
            model_provider, model_id, model_effort, model_fast, model_ultracode, model_no_data_collection, features, programs, skills, position, removed_at, created_at,
            updated_at)
          VALUES (${agent.id}, ${userId}, ${agent.kind}, ${agent.origin}, ${agent.name}, ${personAgentNameKey(agent.name)}, ${agent.icon},
            ${agent.when}, ${agent.how}, ${agent.access}, ${provider}, ${model}, ${effort},
            ${fast ? 1 : 0}, ${ultracode ? 1 : 0}, ${noDataCollection ? 1 : 0}, ${list(agent.features)}, ${list(agent.programs)}, ${sql.json(agent.skills)}, ${agent.position},
            ${agent.removed ? now : null}, ${now}, ${now})
          ON CONFLICT (id) DO UPDATE SET
            name = excluded.name, name_key = excluded.name_key, icon = excluded.icon, when_to_use = excluded.when_to_use,
            how_to_work = excluded.how_to_work, access = excluded.access, model_provider = excluded.model_provider,
            model_id = excluded.model_id, model_effort = excluded.model_effort, model_fast = excluded.model_fast,
            model_ultracode = excluded.model_ultracode, model_no_data_collection = excluded.model_no_data_collection, features = excluded.features, programs = excluded.programs,
            skills = excluded.skills, position = excluded.position,
            removed_at = excluded.removed_at, updated_at = excluded.updated_at`);
      }
      return outcome.result;
    });
  }
}
