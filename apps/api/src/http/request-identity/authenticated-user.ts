/** Identidade validada pelo gateway de autenticação antes de chegar à API. */
export interface AuthenticatedUser {
  userId: string;
  sessionId?: string;
  /** Só a chave de dispositivo do serviço local traz permissões; uma sessão comum não. */
  permissions?: readonly string[];
  /** Visitante com o link da agenda: `userId` e o dono do link, e so vale leitura (ADR 0027). */
  shared?: boolean;
  email?: string;
  displayName?: string;
}
