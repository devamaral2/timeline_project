import { AccessDeniedError } from "../../common/errors";
import { isAllowed } from "../../domain/rbac/effective-permissions";
import { coversSuperAdmin } from "../../domain/rbac/resolve-user-permissions";
import { PostgresRbacRepository } from "../persistence/postgres-rbac.repository";
import { PostgresUserRepository } from "../persistence/postgres-user.repository";
import { PostgresSessionRepository } from "../persistence/postgres-session.repository";
import { AuthenticationFailedError } from "../../common/errors";
import { canSignIn } from "../../domain/users/user";
import type { AuthenticatedActor } from "../../domain/users/user";
import type { Permission } from "../../domain/rbac/permissions";

export const ACCESS_RESOURCES = ["task", "tag", "artifact", "recurrence", "agent"] as const;
export const ACCESS_ACTIONS = ["read", "create", "update", "delete", "execute"] as const;
export type AccessResource = (typeof ACCESS_RESOURCES)[number];
export type AccessAction = (typeof ACCESS_ACTIONS)[number];

export interface AccessRequest {
  userId: string;
  sessionId: string;
  resource: AccessResource;
  action: AccessAction;
  targetUserId?: string;
}

/** The auth service alone interprets roles, permissions, and ownership. */
export interface CurrentUserResult {
  userId: string;
  email: string;
  name: string;
  sessionId: string;
  roles: string[];
  permissions: Permission[];
  denies: Permission[];
}

export class AuthorizationService {
  constructor(
    private readonly sessions: PostgresSessionRepository,
    private readonly users: PostgresUserRepository,
    private readonly rbac: PostgresRbacRepository,
  ) {}

  async currentUser(actor: AuthenticatedActor): Promise<CurrentUserResult> {
    const [session, user] = await Promise.all([
      this.sessions.findActiveSession({ sessionId: actor.sessionId, userId: actor.userId }),
      this.users.findById(actor.userId),
    ]);
    if (!session || !user || !canSignIn(user)) throw new AuthenticationFailedError("session or user not active");
    const access = await this.rbac.resolvedAccessOf(actor.userId);
    return { userId: user.id, email: user.email, name: user.name, sessionId: session.id, roles: access.roleKeys, permissions: access.permissions, denies: access.denies };
  }

  /**
   * A leitura de um visitante com o link da agenda (ADR 0027): vale o que o dono do link ainda pode ler. Nao ha
   * sessao; quem garante que o link e a conta seguem ativos e o repositorio do link, a cada pedido.
   */
  async executeSharedRead(input: { userId: string; resource: "task" | "artifact" }): Promise<void> {
    const access = await this.rbac.resolvedAccessOf(input.userId);
    const isReader = ["member", "admin", "viewer"].some((role) => access.roleKeys.includes(role)) &&
      !access.denies.includes("*:manage");
    if (!isReader || (input.resource === "task" && !isAllowed(access, "task", "read"))) {
      throw new AccessDeniedError("shared read not authorized");
    }
  }

  /** A pessoa de uma credencial sem sessao continua ativa? A conferencia de cada pedido. */
  async requireActiveUser(userId: string): Promise<void> {
    const user = await this.users.findById(userId);
    if (!user || !canSignIn(user)) throw new AuthenticationFailedError("user not active");
  }

  /**
   * O pedido sem sessao que age sempre como uma pessoa: a chave de acesso (ADR 0060) e o token por execucao (ADR 0061). Vale o
   * que o papel dela pode agora.
   */
  async executeAccessKey(input: Omit<AccessRequest, "sessionId" | "targetUserId">): Promise<void> {
    await this.requireActiveUser(input.userId);
    assertAllowed(await this.rbac.resolvedAccessOf(input.userId), input);
  }

  /**
   * A pessoa e administradora agora? A mesma regra do `admin` do cabecalho que a API recebe (#488), para quem nao tem sessao nesta
   * conversa: o worker pergunta antes de usar a chave do app fora do modelo gratis (#492). Conta que nao existe ou nao pode
   * entrar nao e administradora.
   */
  async isAdmin(userId: string): Promise<boolean> {
    const user = await this.users.findById(userId);
    if (!user || !canSignIn(user)) return false;
    return coversSuperAdmin(await this.rbac.resolvedAccessOf(userId));
  }

  /** `admin` (#488) e o super-admin inteiro, a regra de `/auth/admin`, pelo que o banco diz agora e nao pelo JWT. */
  async execute(input: AccessRequest): Promise<{ userId: string; sessionId: string; email: string; name: string; admin: boolean }> {
    const [session, user] = await Promise.all([
      this.sessions.findActiveSession({ sessionId: input.sessionId, userId: input.userId }),
      this.users.findById(input.userId),
    ]);
    if (!session || !user || !canSignIn(user)) throw new AuthenticationFailedError("session or user not active");

    const access = await this.rbac.resolvedAccessOf(input.userId);
    assertAllowed(access, input);

    return { userId: user.id, sessionId: session.id, email: user.email, name: user.name, admin: coversSuperAdmin(access) };
  }
}

/** O que o papel da pessoa deixa fazer com o recurso, sobre os dados dela ou de outra. */
function assertAllowed(
  access: Awaited<ReturnType<PostgresRbacRepository["resolvedAccessOf"]>>,
  input: Pick<AccessRequest, "userId" | "targetUserId" | "resource" | "action">,
): void {
  const targetUserId = input.targetUserId ?? input.userId;
  const crossUser = targetUserId !== input.userId;
  const superAdmin = coversSuperAdmin(access);
  const roleKeys = access.roleKeys;
  const isWriter = (roleKeys.includes("member") || roleKeys.includes("admin")) && !access.denies.includes("*:manage");
  const isReader = (isWriter || roleKeys.includes("viewer")) && !access.denies.includes("*:manage");
  const canManageResource = (input.resource === "task" || input.resource === "tag") &&
    isAllowed(access, input.resource, "manage");

  if (crossUser && !superAdmin && !canManageResource) throw new AccessDeniedError("target user not authorized");

  if (input.resource === "task" || input.resource === "tag") {
    if ((input.action !== "read" && !isWriter) || input.action === "execute" || !isAllowed(access, input.resource, input.action)) {
      throw new AccessDeniedError("action not authorized");
    }
  } else {
    // A leitura do agente devolve cartoes de tarefa e artefatos: quem nao pode ler tarefa nao a le por la.
    if (input.resource === "agent" && input.action === "read" && !isAllowed(access, "task", "read")) {
      throw new AccessDeniedError("action not authorized");
    }
    if (input.action === "read" ? !isReader : !isWriter) {
      throw new AccessDeniedError("action not authorized");
    }
  }
}
