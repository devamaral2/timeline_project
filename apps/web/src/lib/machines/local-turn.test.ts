import { describe, expect, test } from "vitest";
import { ApiRequestError } from "@/lib/api/client-request";
import { machineFixture, machineModelFixture } from "@/test/fake-api/machines";
import { localSendFailureText, localTargetByName } from "./local-turn";

describe("a conversa com o modelo do computador", () => {
  const machine = machineFixture({ models: [machineModelFixture({ state: "ready" }), machineModelFixture({ id: "gemma-4-e4b", name: "Gemma 4 E4B", state: "available" })] });

  test("o modelo do último turno é achado pelo nome, só se está pronto no computador que guarda a conversa", () => {
    expect(localTargetByName([machine], machine.id, "Bonsai 2 9B")).toEqual({ machineId: machine.id, modelId: "bonsai-2-9b", name: "Bonsai 2 9B" });
    expect(localTargetByName([machine], machine.id, "Gemma 4 E4B")).toBeUndefined();
    expect(localTargetByName([machine], "outro", "Bonsai 2 9B")).toBeUndefined();
    expect(localTargetByName([machine], machine.id, undefined)).toBeUndefined();
  });

  test("a recusa da API vira o texto dela; o que não é dela fica para o texto comum do chat", () => {
    const refused = (status: number, kind: ConstructorParameters<typeof ApiRequestError>[0], code?: string) => new ApiRequestError(kind, status, "POST", "/x", code);
    expect(localSendFailureText(refused(409, "conflict", "machine_offline"))).toBe("Esse computador está desligado. Abra o app dele e tente de novo.");
    expect(localSendFailureText(refused(409, "conflict", "conversation_elsewhere"))).toBe("Essa conversa só continua no computador em que ela começou.");
    expect(localSendFailureText(refused(404, "not_found"))).toBe("Esse computador não está mais na sua lista.");
    expect(localSendFailureText(refused(409, "conflict", "algo_novo"))).toBeUndefined();
    expect(localSendFailureText(new Error("rede"))).toBeUndefined();
  });
});
