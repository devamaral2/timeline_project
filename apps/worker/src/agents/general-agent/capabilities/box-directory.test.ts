import { describe, expect, it } from "vitest";
import { createUserBoxDirectory } from "./box-directory";

const LOCAL = "http://127.0.0.1:3801";

describe("o box local do dono (modo local, ADR 0057)", () => {
  it("vale o endereco da configuracao; a credencial vem do emissor do auth", () => {
    const directory = createUserBoxDirectory({ localUrl: LOCAL });

    expect(directory.resolve("user-a")).toEqual({ url: LOCAL });
  });

  it("na nuvem o worker nao calcula endereco: sem box local nao ha box aqui; sem usuario tambem nao", () => {
    expect(createUserBoxDirectory({}).resolve("user-a")).toBeUndefined();
    expect(createUserBoxDirectory({ localUrl: LOCAL }).resolve("")).toBeUndefined();
  });
});
