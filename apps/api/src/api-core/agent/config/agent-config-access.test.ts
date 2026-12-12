import { AgentFileInputError, AgentFileNotFoundError } from "@repo/agent-files";
import { expect, test } from "vitest";
import { NotFoundError } from "../../../common/http-errors";
import { InvalidInputError } from "../errors/agent.errors";
import { configAsNotFound } from "./agent-config-access";

test("o arquivo ou backup que nao existe vira 404", async () => {
  await expect(configAsNotFound(() => Promise.reject(new AgentFileNotFoundError("x")))).rejects.toBeInstanceOf(NotFoundError);
});

test("o pedido que o servico recusa (caminho fora da pasta, arquivo grande) continua 400", async () => {
  await expect(configAsNotFound(() => Promise.reject(new AgentFileInputError("Caminho fora da pasta.")))).rejects.toBeInstanceOf(InvalidInputError);
});

test("o resto segue como estava", async () => {
  const boom = new Error("disco");
  await expect(configAsNotFound(() => Promise.reject(boom))).rejects.toBe(boom);
  await expect(configAsNotFound(() => ({ ok: true }))).resolves.toEqual({ ok: true });
});
