import { SCREEN_STALE_MESSAGE, SCREEN_WAIT_CANCELLED_MESSAGE } from "@repo/contracts/computer-screen";

/**
 * Um recado do proprio box (#438), igual letra por letra a um texto do produto: nada nele veio de fora, por isso a conferencia de
 * conteudo o deixa passar. Um texto que so o contem nao e um recado.
 */
export class BoxNoticeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BoxNoticeError";
  }
}

const NOTICES: ReadonlySet<string> = new Set([SCREEN_STALE_MESSAGE, SCREEN_WAIT_CANCELLED_MESSAGE]);

export const isBoxNotice = (text: string): boolean => NOTICES.has(text);
