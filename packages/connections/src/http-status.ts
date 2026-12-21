/** O status HTTP do erro do SDK do Composio, que o guarda no proprio erro ou na causa dele. */
export function composioHttpStatus(error: unknown): number | undefined {
  let current = error as { statusCode?: unknown; status?: unknown; cause?: unknown } | undefined;
  for (let depth = 0; current && depth < 4; depth += 1) {
    const status = current.statusCode ?? current.status;
    if (typeof status === "number") return status;
    current = current.cause as typeof current;
  }
  return undefined;
}
