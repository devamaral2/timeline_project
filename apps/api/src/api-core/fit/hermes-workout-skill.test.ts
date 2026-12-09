import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

/**
 * A skill do Hermes de treinos do relogio segue como na `main` enquanto o Hermes e o runtime de producao (ticket #334):
 * `ops/production/sync-hermes-skills.sh` a manda ao Hermes, que le o `.fit` pelos scripts dela. A do pi mora em
 * `agents/profiles/skills/treinos-do-relogio`; a troca so acontece na virada.
 */
const skill = (path: string) => fileURLToPath(new URL(`../../../../../ops/hermes/skills/productivity/wearable-workout-data/${path}`, import.meta.url));

test("a skill do Hermes de treinos do relogio mantem os scripts do .fit", () => {
  expect(existsSync(skill("scripts/fit_summary.py"))).toBe(true);
  expect(existsSync(skill("scripts/fit_to_braid.py"))).toBe(true);
});

test("a skill do Hermes nao manda usar a ferramenta read_fit_file, que so o pi tem", () => {
  expect(readFileSync(skill("SKILL.md"), "utf8")).not.toContain("read_fit_file");
});
