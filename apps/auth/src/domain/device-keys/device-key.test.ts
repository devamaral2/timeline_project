import { describe, expect, it } from "vitest";
import { deviceRoutePrefixes, permissionAllowsPath } from "./device-key";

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

  it("o gateway abre um prefixo por permissão", () => {
    expect([...deviceRoutePrefixes()].sort()).toEqual(["api/deploy-report", "api/transcription-worker"]);
  });
});
