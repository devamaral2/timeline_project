import { describe, expect, it } from "vitest";
import { type DevicePermission, deviceRoutePrefixes, keyAllowsPath } from "./device-key";

const MACHINE = "3f0c2b7a-1d2e-4f5a-8b9c-0d1e2f3a4b5c";
const permissionAllowsPath = (permission: DevicePermission, path: string) => keyAllowsPath({ permission }, path);

describe("rotas que cada permissão de chave de dispositivo abre", () => {
  it("a permissão de transcrição abre só o prefixo do serviço local, e a de deploy só o do relato", () => {
    expect(permissionAllowsPath("transcription:work", "/api/transcription-worker/next")).toBe(true);
    expect(permissionAllowsPath("transcription:work", "/api/deploy-report/runs/r1")).toBe(false);
    expect(permissionAllowsPath("deploy:report", "/api/deploy-report/runs/r1")).toBe(true);
    expect(permissionAllowsPath("deploy:report", "/api/transcription-worker/next")).toBe(false);
  });

  it("nenhuma das duas abre as rotas de sessão", () => {
    for (const permission of ["transcription:work", "deploy:report"] as const) {
      expect(permissionAllowsPath(permission, "/api/tasks")).toBe(false);
      expect(permissionAllowsPath(permission, "/api/tasks/t1/deploy")).toBe(false);
    }
  });

  it("o prefixo vale por segmento inteiro: um irmão com o mesmo começo não passa", () => {
    expect(permissionAllowsPath("deploy:report", "/api/deploy-reports/runs/r1")).toBe(false);
    expect(permissionAllowsPath("deploy:report", "/api/deploy-report")).toBe(true);
  });

  it("a do programa dos modelos abre só as rotas do computador dela", () => {
    const key = { permission: "local-models:run", machineId: MACHINE } as const;
    expect(keyAllowsPath(key, `/api/local-models/${MACHINE}`)).toBe(true);
    expect(keyAllowsPath(key, `/api/local-models/${MACHINE}/orders/7/accept`)).toBe(true);
    for (const path of [
      "/api/local-models", `/api/local-models/${MACHINE}0`, "/api/local-models/00000000-0000-4000-8000-000000000000", `/api/ai/machines/${MACHINE}`,
      `/api/transcription-worker/${MACHINE}`, "/api/tasks",
    ]) expect(keyAllowsPath(key, path), path).toBe(false);
  });

  it("uma chave dessas sem computador não abre nada", () => {
    expect(permissionAllowsPath("local-models:run", "/api/local-models")).toBe(false);
    expect(permissionAllowsPath("local-models:run", `/api/local-models/${MACHINE}`)).toBe(false);
  });

  it("o gateway abre um prefixo por permissão", () => {
    expect([...deviceRoutePrefixes()].sort()).toEqual(["api/deploy-report", "api/local-models", "api/transcription-worker"]);
  });
});
