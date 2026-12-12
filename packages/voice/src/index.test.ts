import { describe, expect, it } from "vitest";
import { VOICE_PACKAGE } from "./index";

describe("@repo/voice", () => {
  it("expoe a entrada do pacote", () => {
    expect(VOICE_PACKAGE).toBe("@repo/voice");
  });
});
