import { SCREEN_STALE_MESSAGE, SCREEN_WAIT_CANCELLED_MESSAGE } from "@repo/contracts/computer-screen";
import { describe, expect, it } from "vitest";
import { CANCELLED_WHILE_WAITING_MESSAGE, STALE_SCREEN_MESSAGE } from "../../apps/agent-box/src/box/screen-reading";

/**
 * O box nao depende dos contratos, entao repete os dois recados (#438). O worker so os entrega sem conferir quando sao iguais
 * letra por letra: se um lado mudar sozinho, o recado passa pela conferencia de conteudo.
 */
describe("os recados do box sobre a tela", () => {
  it("sao os mesmos no box e nos contratos", () => {
    expect(STALE_SCREEN_MESSAGE).toBe(SCREEN_STALE_MESSAGE);
    expect(CANCELLED_WHILE_WAITING_MESSAGE).toBe(SCREEN_WAIT_CANCELLED_MESSAGE);
  });
});
