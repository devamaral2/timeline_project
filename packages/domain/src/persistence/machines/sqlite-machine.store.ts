import {
  MACHINE_MODEL_FAILURES, MACHINE_MODEL_FITS, MACHINE_MODEL_STATES, MACHINE_OSES, MACHINE_PROGRAM_STATES, MACHINE_PROGRAMS,
  MACHINE_REQUEST_ACTIONS, type MachineModelReport, type MachineProgramReport,
} from "@repo/contracts";
import { c, rowDecoder, sql, type SqliteDatabase } from "@repo/sqlite";
import type {
  MachineStore, RequestDecision, RequestOutcome, StoredMachine, StoredMachineWithRequests, StoredRequest,
} from "../../machines/ports/machine-store";

const row = rowDecoder({
  id: c.text,
  name: c.text,
  os: c.oneOf(MACHINE_OSES),
  appVersion: c.text,
  programs: c.json<MachineProgramReport[]>(),
  models: c.json<MachineModelReport[]>(),
  lastSeenAt: c.timestamp,
});

const requestRow = rowDecoder({
  modelId: c.text,
  id: c.integer,
  action: c.oneOf(MACHINE_REQUEST_ACTIONS),
  requestedAt: c.timestamp,
});

const COLUMNS = sql`id, name, os, app_version AS "appVersion", programs, models, last_seen_at AS "lastSeenAt"`;

/** O que o banco guarda e o que o contrato aceita: a lista so entra pelo relato conferido, e este filtro nao deixa o resto sair. */
const known = (programs: readonly MachineProgramReport[]): MachineProgramReport[] =>
  programs
    .filter((entry) => MACHINE_PROGRAMS.includes(entry.program) && MACHINE_PROGRAM_STATES.includes(entry.state))
    .map(({ program, state, version }) => ({ program, state, version }));

const knownModels = (models: readonly MachineModelReport[]): MachineModelReport[] =>
  models
    .filter((model) => MACHINE_MODEL_FITS.includes(model.fit) && MACHINE_MODEL_STATES.includes(model.state) && (model.failure === null || MACHINE_MODEL_FAILURES.includes(model.failure)))
    .map(({ id, name, company, companyId, bytes, fit, state, downloadedBytes, failure }) => ({ id, name, company, companyId, bytes, fit, state, downloadedBytes, failure }));

export class SqliteMachineStore implements MachineStore {
  constructor(private readonly db: SqliteDatabase) {}

  async list(userId: string): Promise<StoredMachineWithRequests[]> {
    const rows = await this.db.all(sql`SELECT ${COLUMNS} FROM machines WHERE user_id = ${userId} ORDER BY last_seen_at DESC, id`, row);
    const requests = await this.db.all(
      sql`SELECT machine_id AS "machineId", model_id AS "modelId", id, action, requested_at AS "requestedAt"
        FROM machine_model_requests WHERE user_id = ${userId} ORDER BY id`,
      rowDecoder({ machineId: c.text, modelId: c.text, id: c.integer, action: c.oneOf(MACHINE_REQUEST_ACTIONS), requestedAt: c.timestamp }),
    );
    return rows.map((machine) => ({
      ...machine,
      programs: known(machine.programs),
      models: knownModels(machine.models),
      requests: requests.filter((request) => request.machineId === machine.id).map(({ machineId: _machine, ...request }) => request),
    }));
  }

  async linkProject(userId: string, machineId: string, projectId: string): Promise<void> {
    await this.db.execute(sql`
      UPDATE machines SET linked_projects = json_insert(linked_projects, '$[#]', ${projectId})
      WHERE user_id = ${userId} AND id = ${machineId}
        AND NOT EXISTS (SELECT 1 FROM json_each(linked_projects) WHERE value = ${projectId})`);
  }

  async save(
    userId: string, machine: StoredMachine, handledRequestId: number, validFrom: Date, max: number, now: Date, linkedProjectIds?: readonly string[],
  ): Promise<StoredRequest[] | null> {
    return this.db.transaction(async (tx) => {
      const programs = sql.json(known(machine.programs));
      const models = knownModels(machine.models);
      const json = sql.json(models);
      const linked = linkedProjectIds && sql.json([...new Set(linkedProjectIds)]);
      const updated = await tx.execute(sql`
        UPDATE machines SET name = ${machine.name}, os = ${machine.os}, app_version = ${machine.appVersion},
          programs = ${programs}, models = ${json}, linked_projects = ${linked ?? sql`linked_projects`}, request_seq = max(request_seq, ${handledRequestId}), last_seen_at = ${machine.lastSeenAt}
        WHERE user_id = ${userId} AND id = ${machine.id}`);
      if (updated.rowCount === 0) {
        const [{ total } = { total: 0 }] = await tx.all(sql`SELECT count(*) AS total FROM machines WHERE user_id = ${userId}`, rowDecoder({ total: c.integer }));
        if (total >= max) return null;
        // Uma maquina nova (ou a que a pessoa removeu e o app trouxe de volta) segue o que o app ja tratou: o proximo pedido nao
        // pode nascer com um numero que ele ja confirmou.
        await tx.execute(sql`
          INSERT INTO machines (user_id, id, name, os, app_version, programs, models, linked_projects, request_seq, last_seen_at, created_at)
          VALUES (${userId}, ${machine.id}, ${machine.name}, ${machine.os}, ${machine.appVersion}, ${programs}, ${json}, ${linked ?? "[]"}, ${handledRequestId}, ${machine.lastSeenAt}, ${now})`);
      }
      await tx.execute(sql`
        DELETE FROM machine_model_requests
        WHERE user_id = ${userId} AND machine_id = ${machine.id}
          AND (id <= ${handledRequestId} OR requested_at < ${validFrom} OR model_id NOT IN ${sql.in(models.map((model) => model.id))})`);
      return tx.all(
        sql`SELECT model_id AS "modelId", id, action, requested_at AS "requestedAt"
          FROM machine_model_requests WHERE user_id = ${userId} AND machine_id = ${machine.id} ORDER BY id`,
        requestRow,
      );
    });
  }

  async request(
    userId: string, machineId: string, modelId: string, now: Date,
    decide: (machine: StoredMachineWithRequests, pending: StoredRequest | null) => RequestDecision,
  ): Promise<RequestOutcome> {
    return this.db.transaction(async (tx) => {
      const [found] = await tx.all(sql`SELECT ${COLUMNS} FROM machines WHERE user_id = ${userId} AND id = ${machineId}`, row);
      if (!found) return { found: false };
      const pendings = await tx.all(
        sql`SELECT model_id AS "modelId", id, action, requested_at AS "requestedAt"
          FROM machine_model_requests WHERE user_id = ${userId} AND machine_id = ${machineId} ORDER BY id`,
        requestRow,
      );
      const machine: StoredMachineWithRequests = { ...found, programs: known(found.programs), models: knownModels(found.models), requests: pendings };
      const pending = pendings.find((request) => request.modelId === modelId) ?? null;
      const decision = decide(machine, pending);
      if (decision.kind === "keep") return { found: true, machine };
      const [{ next } = { next: 1 }] = await tx.all(
        sql`UPDATE machines SET request_seq = request_seq + 1 WHERE user_id = ${userId} AND id = ${machineId} RETURNING request_seq AS next`,
        rowDecoder({ next: c.integer }),
      );
      await tx.execute(sql`
        INSERT INTO machine_model_requests (user_id, machine_id, model_id, id, action, requested_at)
        VALUES (${userId}, ${machineId}, ${modelId}, ${next}, ${decision.action}, ${now})
        ON CONFLICT (user_id, machine_id, model_id) DO UPDATE SET id = excluded.id, action = excluded.action, requested_at = excluded.requested_at`);
      const written: StoredRequest = { id: next, modelId, action: decision.action, requestedAt: now };
      return { found: true, machine: { ...machine, requests: [...pendings.filter((request) => request.modelId !== modelId), written] } };
    });
  }

  async remove(userId: string, id: string): Promise<boolean> {
    return this.db.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM machine_model_requests WHERE user_id = ${userId} AND machine_id = ${id}`);
      return (await tx.execute(sql`DELETE FROM machines WHERE user_id = ${userId} AND id = ${id}`)).rowCount > 0;
    });
  }
}
