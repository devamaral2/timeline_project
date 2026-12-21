import type { Credential } from "@repo/contracts/access-key";

/** Identidade validada pelo gateway de autenticação antes de chegar à API. */
export interface AuthenticatedUser {
  userId: string;
  sessionId?: string;
  /**
   * Com que credencial a pessoa entrou, como o auth disse (ADR 0060). Uma rota que so aceita sessao compara com `session`;
   * ausente, e um chamador interno que nao passou pelo auth.
   */
  credential?: Credential;
  /**
   * A pessoa e administradora, como o auth disse neste pedido (#488). So vem `true` numa sessao; ausente, e pessoa comum.
   * Nada que o cliente mande sobre papel chega aqui.
   */
  admin?: boolean;
  /** Só a chave de dispositivo do serviço local traz permissões; uma sessão comum não. */
  permissions?: readonly string[];
  /** Visitante com o link da agenda: `userId` e o dono do link, e so vale leitura (ADR 0027). */
  shared?: boolean;
  email?: string;
  displayName?: string;
}
