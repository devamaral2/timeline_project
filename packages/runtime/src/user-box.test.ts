import { describe, expect, test } from "vitest";
import { signRunToken, verifyRunToken } from "./run-token";
import { deriveUserBoxSecret, userBoxId, userBoxUrl } from "./user-box";

const MASTER = "m".repeat(40);

describe("deriveUserBoxSecret", () => {
  test("cada usuario tem o proprio segredo, estavel, e nenhum e o segredo mestre", () => {
    const a = deriveUserBoxSecret(MASTER, "user-a");
    const b = deriveUserBoxSecret(MASTER, "user-b");
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(a).toBe(deriveUserBoxSecret(MASTER, "user-a"));
    expect(a).not.toBe(b);
    expect(a).not.toContain(MASTER);
  });

  test("outro segredo mestre da outro segredo para o mesmo usuario", () => {
    expect(deriveUserBoxSecret(MASTER, "user-a")).not.toBe(deriveUserBoxSecret("n".repeat(40), "user-a"));
  });

  test("um token assinado para o box de A nao vale no box de B", () => {
    const token = signRunToken({ secret: deriveUserBoxSecret(MASTER, "user-a"), userId: "user-a", runId: "r-1", projectId: "p-1", role: "coder" });
    expect(verifyRunToken(token, deriveUserBoxSecret(MASTER, "user-a"))?.userId).toBe("user-a");
    expect(verifyRunToken(token, deriveUserBoxSecret(MASTER, "user-b"))).toBeUndefined();
  });

  test("recusa segredo mestre curto e usuario vazio", () => {
    expect(() => deriveUserBoxSecret("curto", "user-a")).toThrow(/32/);
    expect(() => deriveUserBoxSecret(MASTER, "")).toThrow();
    expect(() => deriveUserBoxSecret(MASTER, "   ")).toThrow();
  });
});

describe("userBoxId e userBoxUrl", () => {
  test("o nome e um rotulo DNS que so depende do id, diferente para cada usuario", () => {
    const a = userBoxId("user-a");
    expect(a).toMatch(/^box-[0-9a-f]{24}$/);
    expect(a).toBe(userBoxId("user-a"));
    expect(a).not.toBe(userBoxId("user-b"));
  });

  test("um id com caracteres de host ou de caminho nao muda o host do endereco", () => {
    for (const hostile of ["user-a.other-ns", "../user-b", "user-a@evil.example:80/x", "box-123"]) {
      const url = new URL(userBoxUrl(hostile, { namespace: "braid-boxes" }));
      expect(url.hostname).toBe(`${userBoxId(hostile)}.braid-boxes.svc.cluster.local`);
      expect(url.port).toBe("3800");
      expect(url.pathname).toBe("/");
    }
  });

  test("recusa namespace que nao e rotulo DNS", () => {
    expect(() => userBoxUrl("user-a", { namespace: "Braid_Boxes" })).toThrow(/namespace/);
    expect(() => userBoxUrl("user-a", { namespace: "a.b" })).toThrow(/namespace/);
  });
});
