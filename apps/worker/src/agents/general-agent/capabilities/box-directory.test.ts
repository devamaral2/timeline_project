import { signRunToken, verifyRunToken } from "@repo/runtime/run-token";
import { deriveUserBoxSecret } from "@repo/runtime/user-box";
import { describe, expect, it } from "vitest";
import { createUserBoxDirectory } from "./box-directory";

const MASTER = "m".repeat(40);
const LOCAL = "http://127.0.0.1:3801";

describe("o box local do dono (modo local, ADR 0057)", () => {
  it("vale o endereco da configuracao, com o segredo do usuario da execucao", () => {
    const directory = createUserBoxDirectory({ masterSecret: MASTER, localUrl: LOCAL });

    expect(directory.resolve("user-a")).toEqual({ url: LOCAL, secret: deriveUserBoxSecret(MASTER, "user-a") });
  });

  it("o token que o worker assina para a execucao de A nao abre o box de B", () => {
    const directory = createUserBoxDirectory({ masterSecret: MASTER, localUrl: LOCAL });
    const a = directory.resolve("user-a");
    const b = directory.resolve("user-b");
    if (!a?.secret || !b?.secret) throw new Error("sem box");
    const token = signRunToken({ secret: a.secret, userId: "user-a", runId: "r", projectId: "p", role: "coder" });

    expect(verifyRunToken(token, a.secret)?.userId).toBe("user-a");
    expect(verifyRunToken(token, b.secret)).toBeUndefined();
  });

  it("sem o segredo mestre o box segue tendo endereco: o token vem do auth (ADR 0061)", () => {
    expect(createUserBoxDirectory({ localUrl: LOCAL }).resolve("user-a")).toEqual({ url: LOCAL });
  });

  it("na nuvem o worker nao calcula endereco: sem box local nao ha box aqui; sem usuario tambem nao", () => {
    expect(createUserBoxDirectory({ masterSecret: MASTER }).resolve("user-a")).toBeUndefined();
    expect(createUserBoxDirectory({ masterSecret: MASTER, localUrl: LOCAL }).resolve("")).toBeUndefined();
  });
});
