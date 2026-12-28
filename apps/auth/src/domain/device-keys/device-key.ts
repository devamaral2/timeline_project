import {
  DEPLOY_REPORT_PERMISSION,
  DEPLOY_REPORT_ROUTE_PREFIX,
  DEVICE_KEY_PREFIX,
  DEVICE_PERMISSIONS,
  LOCAL_MODELS_PERMISSION,
  LOCAL_MODELS_ROUTE_PREFIX,
  TRANSCRIPTION_WORK_PERMISSION,
} from "@repo/contracts/device-key";

/**
 * Chave de dispositivo: credencial de vida longa e revogavel que um servico
 * rodando fora da VPS (o servico local de transcricao) usa no lugar de uma
 * sessao (o servico local de transcricao, o pipeline local de deploy). Ela NAO e
 * uma permissao de papel (RBAC): vive em `device_keys`, tem uma unica permissao e so
 * vale nas rotas que o gateway lista para essa permissao.
 */
export { DEVICE_PERMISSIONS };
export type DevicePermission = (typeof DEVICE_PERMISSIONS)[number];

/** Uma permissao por prefixo: a chave de um servico nunca abre as rotas do outro. */
const DEVICE_ROUTE_PREFIX_OF: Record<DevicePermission, string> = {
  /** As tres operacoes do servico local de transcricao (reservar, renovar o lease, entregar). */
  [TRANSCRIPTION_WORK_PERMISSION]: "api/transcription-worker",
  /** O relato da execucao de deploy do pipeline local (ADR 0031). */
  [DEPLOY_REPORT_PERMISSION]: DEPLOY_REPORT_ROUTE_PREFIX,
  /** O programa dos modelos (ADR 0100); a chave dele ainda e presa a um computador, que vem logo depois do prefixo. */
  [LOCAL_MODELS_PERMISSION]: LOCAL_MODELS_ROUTE_PREFIX,
};

/** Os prefixos de rota que o gateway abre para chaves de dispositivo, um por permissao. */
export function deviceRoutePrefixes(): readonly string[] {
  return Object.values(DEVICE_ROUTE_PREFIX_OF);
}

/**
 * A chave abre o caminho? O caminho e o que a API vai receber (ja normalizado, sem query); o prefixo casa por segmento inteiro. A do
 * programa dos modelos so abre as rotas do computador dela: sem computador, nenhuma.
 */
export function keyAllowsPath({ permission, machineId }: Pick<DeviceKeyIdentity, "permission" | "machineId">, pathname: string): boolean {
  if (permission === LOCAL_MODELS_PERMISSION && !machineId) return false;
  const prefix = `/${DEVICE_ROUTE_PREFIX_OF[permission]}${machineId ? `/${machineId}` : ""}`;
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function looksLikeDeviceKey(token: string): boolean {
  return token.startsWith(DEVICE_KEY_PREFIX);
}

/** Quem a chave representa depois de validada. */
export interface DeviceKeyIdentity {
  keyId: string;
  userId: string;
  permission: DevicePermission;
  /** O computador a que a chave e presa: so na permissao `local-models:run`. */
  machineId?: string;
}
