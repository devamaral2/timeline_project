import type { StructuredCompletion, StructuredRequest } from "../port";

/** Uma chamada que a porta roteirizada recebeu. */
export type RecordedCall = StructuredRequest<never>;

/**
 * A porta de chamada estruturada dos testes: devolve as respostas na ordem, sem rede e sem modelo, e guarda o que
 * recebeu. Um `Error` no roteiro vira uma chamada que falha.
 */
export function scriptedCompletion(
  script: readonly unknown[],
  model = { name: "modelo-de-teste", provider: "provedor-de-teste" },
): { complete: StructuredCompletion; calls: RecordedCall[] } {
  const calls: RecordedCall[] = [];
  const queue = [...script];
  const complete: StructuredCompletion = async (request) => {
    calls.push(request as unknown as RecordedCall);
    if (queue.length === 0) throw new Error("scripted completion: no response left");
    const next = queue.shift();
    if (next instanceof Error) throw next;
    return { value: next as never, model: model.name, provider: model.provider };
  };
  return { complete, calls };
}
