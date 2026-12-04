import { MODES, modeFilePath, modeLabel, parseMode, readMode, writeMode } from "./targets/mode";

/**
 * `pnpm transcriber:mode` mostra a escolha; `pnpm transcriber:mode production|local|both` a troca. O serviço lê o arquivo
 * a cada volta, então a troca vale em até um intervalo de busca, sem reiniciar.
 */
async function main(): Promise<number> {
  const file = modeFilePath(process.env);
  const [argument] = process.argv.slice(2);

  if (argument === undefined) {
    const { mode, invalid } = await readMode(file);
    if (invalid) console.warn(`${file} diz "${invalid}", que não é um modo; vale o padrão.`);
    console.log(`${mode}: ${modeLabel(mode)}`);
    return 0;
  }

  const mode = parseMode(argument);
  if (!mode) {
    console.error(`modo desconhecido: ${argument}. Use ${MODES.join(", ")} (ou produção, worktrees, ambos).`);
    return 2;
  }
  await writeMode(file, mode);
  console.log(`${mode}: ${modeLabel(mode)}. O serviço aplica na próxima busca, sem reiniciar.`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (cause) => {
    console.error(cause instanceof Error ? cause.message : cause);
    process.exit(1);
  },
);
