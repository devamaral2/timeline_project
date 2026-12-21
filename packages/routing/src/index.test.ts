import { describe, expect, it } from "vitest";
import * as routing from "./index";

describe("@repo/routing", () => {
  it("expoe a entrada do pacote", () => {
    expect(routing.ROUTING_PACKAGE).toBe("@repo/routing");
  });

  it("expoe a decisao, a atualizacao da execucao e as portas", () => {
    for (const name of ["decideRoute", "forcedDecision", "toRunUpdate", "ROUTING_CONFIG", "routerArtifacts", "SensitiveDataError", "writeIntentSchema", "queryIntentSchema"]) {
      expect(routing, name).toHaveProperty(name);
    }
  });
});
