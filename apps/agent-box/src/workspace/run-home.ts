import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

/**
 * O ambiente do terminal de uma execucao: a pasta pessoal dela, para que o que uma grava na configuracao (git, npm, gh, o shell) nao
 * seja herdado por outra. Nada disto muda a pasta pessoal da pessoa, onde fica o perfil do navegador (ADR 0065).
 *
 * `shared` e o computador do dono (modo `local`): o cache e os dados dos programas continuam os dele (o que se baixa e a loja do pnpm),
 * e o git da execucao inclui o `.gitconfig` dele, para um commit ter autor, sem a execucao poder muda-lo. No box do conteiner o cache
 * ja fica no `/tmp` (a imagem o define).
 */
export async function runEnvironment(
  env: Readonly<Record<string, string | undefined>>,
  home: string,
  { shared }: { shared: boolean },
): Promise<Record<string, string | undefined>> {
  await mkdir(home, { recursive: true, mode: 0o700 });
  const person = env.HOME;
  const { XDG_CONFIG_HOME: _config, XDG_STATE_HOME: _state, ...inherited } = env;
  if (!shared || !person) {
    const { XDG_DATA_HOME: _data, ...own } = inherited;
    return { ...own, HOME: home };
  }
  // `wx`: a configuracao que a execucao ja escreveu nao volta atras.
  await writeFile(join(home, ".gitconfig"), `[include]\n\tpath = ${join(person, ".gitconfig")}\n`, { flag: "wx", mode: 0o600 }).catch(() => undefined);
  return {
    ...inherited,
    HOME: home,
    XDG_CACHE_HOME: env.XDG_CACHE_HOME ?? join(person, ".cache"),
    XDG_DATA_HOME: env.XDG_DATA_HOME ?? join(person, ".local", "share"),
  };
}
