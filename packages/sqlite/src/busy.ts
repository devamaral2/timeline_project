const SQLITE_BUSY = 5;

/** Outro processo tem o lock. `errcode` e o codigo estendido do SQLite, e o primario fica no byte baixo. */
export function isBusy(error: unknown): boolean {
  const code = (error as { errcode?: unknown }).errcode;
  return typeof code === "number" && (code & 0xff) === SQLITE_BUSY;
}
