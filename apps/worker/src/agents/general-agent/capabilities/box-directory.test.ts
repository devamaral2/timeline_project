import { signRunToken, verifyRunToken } from "@repo/runtime/run-token";
import { deriveUserBoxSecret, userBoxId } from "@repo/runtime/user-box";
import { describe, expect, it } from "vitest";
import { createUserBoxDirectory } from "./box-directory";

const MASTER = "m".repeat(40);

describe("o diretorio de boxes por usuario (ADR 0057)", () => {
  it("na nuvem cada usuario tem o proprio endereco e o proprio segredo, derivados do id", () => {
    const directory = createUserBoxDirectory({ masterSecret: MASTER, namespace: "braid-boxes" });
    const a = directory.resolve("user-a");
    const b = directory.resolve("user-b");

    expect(a).toEqual({ kind: "cloud", url: `http://${userBoxId("user-a")}.braid-boxes.svc.cluster.local:3800`, secret: deriveUserBoxSecret(MASTER, "user-a") });
    expect(b?.url).not.toBe(a?.url);
    expect(b?.secret).not.toBe(a?.secret);
  });

  it("o token que o worker assina para a execucao de A nao abre o box de B", () => {
    const directory = createUserBoxDirectory({ masterSecret: MASTER, namespace: "braid-boxes" });
    const a = directory.resolve("user-a");
    const b = directory.resolve("user-b");
    if (!a?.secret || !b?.secret) throw new Error("sem box");
    const token = signRunToken({ secret: a.secret, userId: "user-a", runId: "r", projectId: "p", role: "coder" });

    expect(verifyRunToken(token, a.secret)?.userId).toBe("user-a");
    expect(verifyRunToken(token, b.secret)).toBeUndefined();
  });

  it("o box local vale no lugar do da nuvem, com o segredo do usuario da execucao", () => {
    const directory = createUserBoxDirectory({ masterSecret: MASTER, namespace: "braid-boxes", localUrl: "http://127.0.0.1:3801" });

    expect(directory.resolve("user-a")).toEqual({ kind: "local", url: "http://127.0.0.1:3801", secret: deriveUserBoxSecret(MASTER, "user-a") });
  });

  it("sem o segredo mestre o box segue tendo endereco: o token vem do auth (ADR 0061)", () => {
    expect(createUserBoxDirectory({ namespace: "braid-boxes" }).resolve("user-a")).toEqual({ kind: "cloud", url: `http://${userBoxId("user-a")}.braid-boxes.svc.cluster.local:3800` });
  });

  it("sem namespace e sem box local nao ha box; sem usuario tambem nao", () => {
    expect(createUserBoxDirectory({ masterSecret: MASTER }).resolve("user-a")).toBeUndefined();
    expect(createUserBoxDirectory({ masterSecret: MASTER, namespace: "braid-boxes" }).resolve("")).toBeUndefined();
  });
});
