import { describe, expect, it } from "vitest";
import { roleForTools } from "./role";

describe("roleForTools", () => {
  it("nenhuma -> organizador, internet -> researcher, codigo e ambos -> coder (que ja traz a internet)", () => {
    expect([roleForTools("nenhuma"), roleForTools("internet"), roleForTools("codigo"), roleForTools("ambos")]).toEqual(["organizador", "researcher", "coder", "coder"]);
  });
});
