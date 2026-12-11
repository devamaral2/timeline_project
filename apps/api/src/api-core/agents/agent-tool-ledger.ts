import type { TouchedEntity } from "./agent-executor";

/**
 * O livro das chamadas de ferramenta de escrita (spec #321, ADR 0038): cada chamada que gravou deixa aqui o resultado,
 * sob uma chave derivada do passo e do id da chamada que o pi deu. Se o worker morre depois de gravar e antes de a
 * sessao guardar o resultado, a retomada repete a chamada com o mesmo id e recebe o resultado de antes, sem gravar de
 * novo. A chave e do passo, nao da sessao: a sessao atravessa execucoes e turnos, e o id de uma chamada so vale dentro
 * da execucao em que o pi o deu.
 */

/** O que uma chamada que gravou devolveu: o que o agente leu e o que ela tocou. */
export interface RecordedToolCall {
  /** O texto do resultado da ferramenta, como o agente o leu. */
  text: string;
  /** Os ids que o resultado mostrou ao agente (passam a valer como alvo). */
  ids: string[];
  touched: TouchedEntity[];
}

/** A chave de uma chamada: o passo que a fez e o id que o pi deu a ela. */
export function toolCallKey(stepId: string, toolCallId: string): string {
  return `${stepId}:${toolCallId}`;
}

export interface AgentToolLedger {
  /** O resultado gravado da chamada, ou nada se ela nunca gravou. */
  find(stepId: string, key: string): Promise<RecordedToolCall | undefined>;
  /**
   * Grava o resultado da chamada. Com `tx` (a transacao da escrita que a chamada fez), o resultado existe se e somente
   * se a escrita existe; sem ela, e uma gravacao a parte (a ferramenta que nao grava na mesma transacao).
   */
  record(tx: unknown, stepId: string, key: string, call: RecordedToolCall): Promise<void>;
}

/** O que os testes usam no lugar do banco. */
export class InMemoryAgentToolLedger implements AgentToolLedger {
  readonly calls = new Map<string, RecordedToolCall>();

  async find(_stepId: string, key: string): Promise<RecordedToolCall | undefined> {
    const call = this.calls.get(key);
    return call ? structuredClone(call) : undefined;
  }

  async record(_tx: unknown, _stepId: string, key: string, call: RecordedToolCall): Promise<void> {
    this.calls.set(key, structuredClone(call));
  }
}
