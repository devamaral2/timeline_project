import { describe, expect, it } from "vitest";
import { ROUTING_PACKAGE } from "./index";

describe("@repo/routing", () => {
  it("expoe a entrada do pacote", () => {
    expect(ROUTING_PACKAGE).toBe("@repo/routing");
  });
});
