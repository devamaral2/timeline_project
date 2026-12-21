/**
 * O contrato do lugar onde os computadores das pessoas rodam (ADR 0064). Cinco operacoes, todas idempotentes, sobre o computador
 * de UMA pessoa: nao ha lista. A conta de quantos estao ligados e a fila sao do auth; aqui so se faz o que ele pede. Trocar de
 * lugar (outro cluster, um servico de maquinas) e escrever outra implementacao disto, sem mudar o agente nem as telas.
 */
export interface ComputerHost {
  /** Cria ou atualiza o computador e NAO muda se ele esta ligado ou dormindo. Um computador novo nasce dormindo. */
  ensure(userId: string): Promise<{ address: string; power: ComputerPower }>;
  /** Liga (criando o que faltar) e so termina quando o computador atende; passado o prazo, e erro. */
  wake(userId: string): Promise<{ address: string }>;
  /** Desliga; o disco fica. Um computador que nao existe continua nao existindo. */
  pause(userId: string): Promise<void>;
  /** Remove tudo o que e da pessoa naquele lugar, inclusive o volume. So termina quando sumiu. */
  delete(userId: string): Promise<void>;
  /** O endereco do computador, ou nada quando ele nao existe. Quem usa o computador recebe o endereco, nao o calcula. */
  address(userId: string): Promise<string | undefined>;
}

export type ComputerPower = "on" | "off";
