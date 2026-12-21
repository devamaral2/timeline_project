import { jsonMerge, rowDecoder, sql, type SqlFragment, type Tx } from "@repo/sqlite";
import type { AgentConversation } from "./records";
import type { StoreContext } from "./store-context";
import { refundFreeSlotIn } from "./usage-repository";
import { insertThreadIn } from "./threads-repository";
import { type ConversationKind, conversationsTable } from "./tables";

const projection = conversationsTable.select();
const decoder = rowDecoder(conversationsTable.columns);

export interface NewConversation {
  userId: string;
  /** `chat` por padrao. */
  kind?: ConversationKind;
  title?: string;
  projectId?: string;
  /** A identidade que o relator escolheu (o `sessionId` local): criar de novo a mesma devolve a que existe. */
  externalKey?: string;
  meta?: Record<string, unknown>;
}

export interface ConversationPatch {
  title?: string | null;
  projectId?: string | null;
  /** Mescla as chaves de primeiro nivel nos metadados. */
  meta?: Record<string, unknown>;
}

export interface ConversationListFilter {
  kind?: ConversationKind;
  projectId?: string;
  limit?: number;
}

/** A conversa nasce com um projeto: o dado ou o padrao da pessoa, que se resolve antes da transacao. */
export async function prepareConversation(context: StoreContext, input: NewConversation): Promise<NewConversation> {
  return { ...input, projectId: input.projectId ?? (await context.defaultProject?.(input.userId)) };
}

/** Cria a conversa (ou devolve a da mesma identidade externa) na transacao de quem chama; `input` ja preparada. */
export async function createConversationIn(
  tx: Tx,
  context: StoreContext,
  input: NewConversation,
): Promise<{ conversation: AgentConversation; created: boolean }> {
  const { now, newId } = context;
  const kind = input.kind ?? "chat";
  if (input.externalKey !== undefined) {
    const existing = await tx.get(
      sql`SELECT ${projection} FROM agent_conversations
        WHERE user_id = ${input.userId} AND kind = ${kind} AND external_key = ${input.externalKey}`,
      decoder,
    );
    if (existing) return { conversation: existing, created: false };
  }
  const id = newId();
  const at = now();
  await tx.execute(
    conversationsTable.insert({
      id,
      userId: input.userId,
      kind,
      title: input.title ?? null,
      projectId: input.projectId ?? null,
      externalKey: input.externalKey ?? null,
      meta: input.meta ?? {},
      createdAt: at,
      updatedAt: at,
    }),
  );
  // A conversa e uma thread de mesmo id: o titulo e o projeto moram nas duas (a escrita de uma leva a outra, abaixo).
  await insertThreadIn(tx, { id, userId: input.userId, kind, title: input.title ?? null, projectId: input.projectId ?? null, at });
  const conversation = await tx.get(sql`SELECT ${projection} FROM agent_conversations WHERE id = ${id}`, decoder);
  if (!conversation) throw new Error(`Conversation ${id} vanished after insert`);
  return { conversation, created: true };
}

export class ConversationsRepository {
  constructor(private readonly context: StoreContext) {}

  /** Cria a conversa; com `externalKey` ja usada (mesmo usuario e tipo), devolve a que existe, sem muda-la. */
  async create(input: NewConversation): Promise<{ conversation: AgentConversation; created: boolean }> {
    const prepared = await prepareConversation(this.context, input);
    return this.context.database.transaction((tx) => createConversationIn(tx, this.context, prepared));
  }

  /** A conversa do usuario; a de outro usuario nao existe para quem pergunta. */
  async get(id: string, userId: string): Promise<AgentConversation | undefined> {
    return this.context.database.get(
      sql`SELECT ${projection} FROM agent_conversations WHERE id = ${id} AND user_id = ${userId}`,
      decoder,
    );
  }

  async findByExternalKey(userId: string, kind: ConversationKind, externalKey: string): Promise<AgentConversation | undefined> {
    return this.context.database.get(
      sql`SELECT ${projection} FROM agent_conversations
        WHERE user_id = ${userId} AND kind = ${kind} AND external_key = ${externalKey}`,
      decoder,
    );
  }

  /** As do usuario, a de atividade mais recente primeiro. */
  async list(userId: string, filter: ConversationListFilter = {}): Promise<AgentConversation[]> {
    const where: SqlFragment[] = [sql`user_id = ${userId}`];
    if (filter.kind !== undefined) where.push(sql`kind = ${filter.kind}`);
    if (filter.projectId !== undefined) where.push(sql`project_id = ${filter.projectId}`);
    return this.context.database.all(
      sql`SELECT ${projection} FROM agent_conversations WHERE ${sql.join(where, " AND ")}
        ORDER BY updated_at DESC, id DESC LIMIT ${filter.limit ?? 50}`,
      decoder,
    );
  }

  /** `undefined`: nao existe, ou e de outro usuario. */
  async update(id: string, patch: ConversationPatch, userId: string): Promise<AgentConversation | undefined> {
    const { database, now } = this.context;
    return database.transaction(async (tx) => {
      const assignments: SqlFragment[] = [sql`updated_at = ${now()}`];
      if (patch.title !== undefined) assignments.push(sql`title = ${patch.title}`);
      if (patch.projectId !== undefined) assignments.push(sql`project_id = ${patch.projectId}`);
      if (patch.meta !== undefined) assignments.push(sql`meta = ${jsonMerge(sql.raw("meta"), patch.meta)}`);
      await tx.execute(sql`UPDATE agent_conversations SET ${sql.join(assignments)} WHERE id = ${id} AND user_id = ${userId}`);
      // O espelho na thread de mesmo id: o titulo e o projeto da conversa sao os da thread, e o projeto vale tambem para os turnos.
      if (patch.title !== undefined) {
        await tx.execute(sql`UPDATE agent_threads SET title = ${patch.title}, updated_at = ${now()} WHERE id = ${id} AND user_id = ${userId}`);
      }
      if (patch.projectId !== undefined) {
        await tx.execute(sql`UPDATE agent_threads SET project_id = ${patch.projectId}, updated_at = ${now()} WHERE id = ${id} AND user_id = ${userId}`);
        await tx.execute(sql`UPDATE agent_runs SET project_id = ${patch.projectId} WHERE thread_id = ${id} AND user_id = ${userId}`);
      }
      return tx.get(sql`SELECT ${projection} FROM agent_conversations WHERE id = ${id} AND user_id = ${userId}`, decoder);
    });
  }

  /**
   * Apaga a conversa e a thread dela, e com elas os turnos (as execucoes), o log e os jobs deles. O turno ainda aberto acaba
   * aqui como um cancelamento: a vaga gratis dele volta se o modelo nao foi chamado (o registro de uso nao e apagado).
   */
  async delete(id: string, userId: string): Promise<boolean> {
    return this.context.database.transaction(async (tx) => {
      const open = await tx.all<{ id: string }>(
        sql`SELECT id FROM agent_runs WHERE (conversation_id = ${id} OR thread_id = ${id}) AND user_id = ${userId} AND status IN ('queued', 'running')`,
      );
      for (const run of open) await refundFreeSlotIn(tx, this.context, run.id, { status: "cancelled" }, this.context.now());
      const result = await tx.execute(sql`DELETE FROM agent_conversations WHERE id = ${id} AND user_id = ${userId}`);
      await tx.execute(sql`DELETE FROM agent_threads WHERE id = ${id} AND user_id = ${userId}`);
      return result.rowCount > 0;
    });
  }
}

