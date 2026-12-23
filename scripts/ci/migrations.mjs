// Migration que ja esta na `main` nao muda (#553): o banco de quem atualiza guarda a soma do que aplicou
// (packages/sqlite/src/migrate.ts) e se recusa a subir quando o arquivo muda. Aqui isso reprova antes do merge.
//
// Uso: node scripts/ci/migrations.mjs [base]     (base = origin/main; o clone precisa do historico inteiro)
import { execFileSync } from "node:child_process";

const PASTAS = [":(glob)apps/*/migrations/**", ":(glob)packages/*/migrations/**"];
const MOTIVO = { M: "alterada", D: "apagada ou renomeada", T: "trocada de tipo" };

const git = (...args) => execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const base = process.argv[2] ?? "origin/main";
let anterior;
try {
  anterior = git("merge-base", base, "HEAD").trim();
} catch {
  console.error(`migrations: sem ancestral comum com ${base}. O clone precisa do historico inteiro (fetch-depth: 0).`);
  process.exit(2);
}

// `--no-renames`: renomear aparece como apagar e criar. Do ancestral comum ate o HEAD, so criacao (A) e aceita.
const campos = git("diff", "--no-renames", "--name-status", "-z", anterior, "HEAD", "--", ...PASTAS).split("\0");
const problemas = [];
for (let i = 0; i + 1 < campos.length; i += 2) {
  const [estado, arquivo] = [campos[i], campos[i + 1]];
  if (estado !== "A") problemas.push(`${MOTIVO[estado] ?? estado}: ${arquivo}`);
}

if (problemas.length > 0) {
  console.error(`migrations: ja publicadas em ${base} nao mudam. Desfaca e crie uma migration nova.\n${problemas.join("\n")}`);
  process.exit(1);
}
console.log(`migrations: nenhuma migration publicada em ${base} mudou.`);
