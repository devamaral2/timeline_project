import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { appDatabasePath } from "./app-database";

const root = resolve(__dirname, "../../../../..");

describe("appDatabasePath", () => {
  it("sem valor, usa .data/api.sqlite na raiz do monorepo (app.db e o api.sqlite de sempre)", () => {
    expect(appDatabasePath({})).toBe(resolve(root, ".data/api.sqlite"));
    expect(appDatabasePath({ API_DATABASE_PATH: "" })).toBe(resolve(root, ".data/api.sqlite"));
  });

  it("aceita um caminho absoluto e resolve o relativo a partir da raiz", () => {
    expect(appDatabasePath({ API_DATABASE_PATH: "/data/api.sqlite" })).toBe("/data/api.sqlite");
    expect(appDatabasePath({ API_DATABASE_PATH: "tmp/x.sqlite" })).toBe(resolve(root, "tmp/x.sqlite"));
  });
});
