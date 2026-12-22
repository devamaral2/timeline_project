import type { Credential } from "@repo/contracts/access-key";

/** A identidade que o cracha do auth afirma, conferido antes de a requisição chegar a uma rota (ADR 0070). */
export interface AuthenticatedUser {
  userId: string;
  sessionId?: string;
  /**
   * Com que credencial a pessoa entrou, como o cracha do auth disse (ADR 0060 e 0070). Uma rota que so aceita sessao compara com
   * `session`. Todo pedido que chega por HTTP a traz; so os testes dos casos de uso, que nao passam pelo cracha, a omitem.
   */
  credential?: Credential;
  /** A execucao do agente, do token por execucao: rotula o que a execucao cria (`created_by_run_id`). So o auth a diz. */
  runId?: string;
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
