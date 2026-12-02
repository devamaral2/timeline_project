import { expect, test } from "vitest";
import { AGENT_KIND_HUE, agentKindHue } from "./kind";

test("every agent kind has its own hue", () => {
  const hues = Object.values(AGENT_KIND_HUE);
  expect(new Set(hues).size).toBe(hues.length);
  for (const hue of hues) {
    expect(hue).toBeGreaterThanOrEqual(0);
    expect(hue).toBeLessThan(360);
  }
});

test("an unknown kind falls back to the brand teal instead of NaN", () => {
  expect(agentKindHue("kind_that_does_not_exist")).toBe(AGENT_KIND_HUE.request);
});
