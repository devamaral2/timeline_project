/**
 * Os erros do vault. As mensagens sao fixas e nenhum leva `cause`: o valor cifrado, a chave privada e o que veio errado na
 * variavel nunca entram num erro, que acaba em log e em tela.
 */
export type VaultErrorCode = "not_configured" | "invalid_config" | "unknown_version" | "cannot_open";

export class VaultError extends Error {
  constructor(
    readonly code: VaultErrorCode,
    message: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

/** A variavel do par esta vazia: o vault nao esta pronto neste ambiente. */
export class VaultNotConfiguredError extends VaultError {
  constructor(variable: "VAULT_PUBLIC_KEY" | "VAULT_PRIVATE_KEY") {
    super("not_configured", `O vault nao esta configurado: ${variable} esta vazia.`);
  }
}

/** A variavel do par existe e nao esta no formato esperado. */
export class VaultConfigError extends VaultError {
  constructor(variable: "VAULT_PUBLIC_KEY" | "VAULT_PRIVATE_KEY") {
    super("invalid_config", `${variable} nao esta no formato esperado (vN:<chave>). Gere o par com pnpm vault:keygen.`);
  }
}

/** A linha foi cifrada para uma versao do par que este chaveiro nao tem. Nao e o mesmo que nao haver chave salva. */
export class VaultUnknownVersionError extends VaultError {
  constructor(readonly keyVersion: number) {
    super("unknown_version", `A versao ${Number(keyVersion)} do par do vault nao esta disponivel.`);
  }
}

/** O texto cifrado nao abre: foi alterado, ou e de outra pessoa, de outro nome ou de outro par. */
export class VaultOpenError extends VaultError {
  constructor() {
    super("cannot_open", "O texto cifrado do vault nao abre.");
  }
}
