/**
 * O vault (ADR 0066): o que a API, o worker e as telas precisam ler iguais. E JS de verdade, por isso tem o subpath
 * `@repo/contracts/vault`. Nenhum formato daqui traz a chave: depois de salva, so os 4 ultimos caracteres voltam.
 */

/**
 * Os nomes dos servicos. A lista e fixa e cada nome tem um endereco fixo no codigo: a pessoa nunca informa o endereco de um servico daqui.
 * O vault aceita tambem o id de cada provedor do catalogo de modelos (`@repo/contracts/providers`), com o endereco do pi, e o de
 * cada provedor que a propria pessoa acrescentou (`@repo/contracts/custom-providers`), o unico com um endereco dela (ADR 0098).
 */
export const VAULT_KEY_NAMES = ["openrouter", "anthropic", "openai", "composio", "exa", "firecrawl", "github", "ai-memory"] as const;
export type VaultKeyName = (typeof VAULT_KEY_NAMES)[number];

export function isVaultKeyName(value: string): value is VaultKeyName {
  return (VAULT_KEY_NAMES as readonly string[]).includes(value);
}

/** Uma chave menor que isto nao mostra nenhum caractere: quatro seriam uma parte grande demais dela. */
export const VAULT_LAST_FOUR_MIN_LENGTH = 20;
export const VAULT_KEY_MIN_LENGTH = 8;
export const VAULT_KEY_MAX_LENGTH = 4096;

/** O `code` do 503 de quando o par do vault nao esta configurado: nada foi gravado. */
export const VAULT_NOT_READY_CODE = "vault_not_ready";

export const VAULT_KEY_STATUSES = ["checking", "valid", "rejected"] as const;
export type VaultKeyStatus = (typeof VAULT_KEY_STATUSES)[number];

export interface VaultKeyDto {
  /** `null` quando a chave tem menos de `VAULT_LAST_FOUR_MIN_LENGTH` caracteres. */
  lastFour: string | null;
  status: VaultKeyStatus;
  /** A chave continua "conferindo" e o worker desistiu: o servico nao respondeu. Salvar de novo tenta outra vez. */
  checkFailed: boolean;
  savedAt: string;
  /** Quando o servico aceitou ou recusou; `null` enquanto nao respondeu. */
  checkedAt: string | null;
}

/** `Name` e um nome de servico na lista do vault; na chave de um provedor do catalogo (spec #434), o id dele. */
export interface VaultEntryDto<Name extends string = VaultKeyName> {
  name: Name;
  /** A chave em vigor, que ja foi aceita. So ela e usada, e so com `status` `valid`; `rejected`, o servico passou a recusa-la. */
  current: VaultKeyDto | null;
  /** A chave nova que ainda nao substituiu a em vigor: `checking`, ou `rejected` (a em vigor continua valendo). */
  candidate: VaultKeyDto | null;
}

export interface VaultDto {
  /** `false`: o par do vault nao esta configurado neste ambiente e nada pode ser salvo. */
  ready: boolean;
  /** Um item por nome de `VAULT_KEY_NAMES`, na ordem da lista. */
  keys: VaultEntryDto[];
}
