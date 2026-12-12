import { BadRequestError } from "../../common/http-errors";

/** O cursor das atualizacoes: o `seq` do ultimo que o cliente viu; ausente, desde o comeco. */
export function parseCursor(raw: string | string[] | undefined): number {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === "") return 0;
  const cursor = Number(value);
  if (!Number.isInteger(cursor) || cursor < 0) throw new BadRequestError("Invalid cursor");
  return cursor;
}
