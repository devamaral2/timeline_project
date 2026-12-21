/**
 * Fixtures das chaves de acesso (#466): as respostas de `GET` e `POST /auth/access-keys` (os tipos de
 * `@repo/contracts/access-key`) e os textos, rotulos, validades e blocos de configuracao do MCP da tela do web, para o
 * Android dizer e copiar o mesmo. As chaves daqui sao inventadas.
 */

import { createdLabel, expiryFrom, expiryLabel, isExpired, lastUsedLabel, waitLabel } from "@/lib/access-keys/labels";
import { mcpPublicUrl } from "@/lib/access-keys/mcp-url";
import { ACCESS_KEY_TEXTS } from "@/lib/access-keys/texts";
import {
  ACCESS_KEY_NAME_MAX_LENGTH,
  ACCESS_KEY_VALIDITY_OPTIONS,
  type AccessKeySummary,
  type CreatedAccessKey,
  MCP_KEY_PLACEHOLDER,
  mcpSetups,
} from "../../../packages/contracts/src/access-key";

/** O fuso em que os rotulos com data sao gerados; o teste do app formata no mesmo. */
const TIME_ZONE = "America/Sao_Paulo";
const NOW = "2026-12-20T15:00:00.000Z";
const KEY = "bak_chave-inventada-para-teste-Zq9x";

const laptop: AccessKeySummary = {
  id: "ak_laptop",
  name: "meu notebook",
  lastFour: "Ab12",
  createdAt: "2026-12-01T12:05:00.000Z",
  expiresAt: null,
  lastUsedAt: "2026-12-19T02:30:00.000Z",
};

const expired: AccessKeySummary = {
  id: "ak_old",
  name: "servidor antigo",
  lastFour: "Cd34",
  createdAt: "2026-09-01T12:00:00.000Z",
  expiresAt: "2026-10-01T12:00:00.000Z",
  lastUsedAt: null,
};

const created: CreatedAccessKey = {
  id: "ak_new",
  name: "celular",
  lastFour: KEY.slice(-4),
  createdAt: NOW,
  expiresAt: null,
  lastUsedAt: null,
  key: KEY,
};

const { key: _key, ...createdSummary } = created;

/** Os textos sem argumento. Ficam de fora `visitor` (o app nao tem o visitante so leitura do web, ADR 0027) e `setupUnavailable` (o app sempre tem um endereco). */
const plainTexts = Object.fromEntries(
  Object.entries(ACCESS_KEY_TEXTS).filter(([name, value]) => typeof value === "string" && name !== "visitor" && name !== "setupUnavailable"),
);

const cases = <Args extends unknown[]>(run: (...args: Args) => unknown, inputs: Args[]) =>
  inputs.map((args) => ({ args, result: run(...args) ?? null }));

/** Os rotulos com data saem no fuso de quem olha: aqui ele e fixado enquanto sao gerados. */
function inTimeZone<T>(build: () => T): T {
  const previous = process.env.TZ;
  process.env.TZ = TIME_ZONE;
  try {
    return build();
  } finally {
    if (previous === undefined) delete process.env.TZ;
    else process.env.TZ = previous;
  }
}

const labels = () =>
  inTimeZone(() => {
    const now = new Date(NOW);
    const dates = ["2026-10-01T12:00:00.000Z", NOW, "2027-01-05T02:00:00.000Z"];
    return {
      timeZone: TIME_ZONE,
      now: NOW,
      isExpired: cases((value: string | null) => isExpired(value, now), [[null], ...dates.map((date) => [date] as [string])]),
      expiryLabel: cases((value: string | null) => expiryLabel(value, now), [[null], ...dates.map((date) => [date] as [string])]),
      lastUsedLabel: cases(lastUsedLabel, [[null], ["2026-12-19T02:30:00.000Z"], ["2026-03-05T03:00:00.000Z"]]),
      createdLabel: cases(createdLabel, dates.map((date) => [date] as [string])),
      expiryFrom: cases((days: number | null) => expiryFrom(days, now), ACCESS_KEY_VALIDITY_OPTIONS.map((option) => [option.days] as [number | null])),
      waitLabel: cases(waitLabel, [[null], [1], [60], [61], [900], [3600]]),
    };
  });

const URL_PROD = "https://api.braidapp.site/mcp";

export function accessKeyFixtures() {
  return {
    "access-keys-empty": { keys: [] as AccessKeySummary[] },
    "access-keys-list": { keys: [laptop, expired] },
    "access-keys-after-create": { keys: [createdSummary, laptop, expired] },
    "access-keys-after-revoke": { keys: [expired] },
    "access-key-created": created,
    "access-keys-texts": {
      plain: plainTexts,
      nameMaxLength: ACCESS_KEY_NAME_MAX_LENGTH,
      lastFour: cases(ACCESS_KEY_TEXTS.lastFour, [["Ab12"]]),
      copySetupLabel: cases(ACCESS_KEY_TEXTS.copySetupLabel, [["Codex"]]),
      setupCopied: cases(ACCESS_KEY_TEXTS.setupCopied, [["Codex"]]),
      creationLimit: cases(ACCESS_KEY_TEXTS.creationLimit, [["15 minutos"]]),
      revokeLabel: cases(ACCESS_KEY_TEXTS.revokeLabel, [["meu notebook"]]),
      revokeConfirmation: cases(ACCESS_KEY_TEXTS.revokeConfirmation, [["meu notebook"]]),
      revoked: cases(ACCESS_KEY_TEXTS.revoked, [["meu notebook"]]),
    },
    "access-keys-labels": labels(),
    "access-keys-setup": {
      placeholder: MCP_KEY_PLACEHOLDER,
      validity: ACCESS_KEY_VALIDITY_OPTIONS,
      setups: cases(mcpSetups, [
        [URL_PROD, KEY],
        [URL_PROD, null],
        ["http://localhost:3002/mcp", KEY],
      ]),
      /**
       * O endereco do MCP que o web mostra, ao lado do endereco do auth que o app conhece: em desenvolvimento, o do
       * proprio web; em producao, o do manifesto (`ops/production/apps.template.yaml` com o dominio no lugar).
       */
      mcpUrl: [
        { authBaseUrl: "http://localhost:3002", result: mcpPublicUrl({ AUTH_PORT: "3002" }) },
        { authBaseUrl: "http://localhost:4102/", result: mcpPublicUrl({ AUTH_PORT: "4102" }) },
        { authBaseUrl: "https://auth.braidapp.site", result: URL_PROD },
        { authBaseUrl: "https://api.braidapp.site", result: URL_PROD },
      ],
    },
  };
}
