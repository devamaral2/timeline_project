// O que o repositorio promete antes do merge (#553), lido como dado: actions e imagens fixadas pelo conteudo, sem
// credencial guardada no clone, permissao por job, o check `validate` cobrindo tudo, Dependabot, CODEOWNERS e as excecoes
// da varredura de segredos.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const versionados = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" }).split("\0").filter(Boolean);
const workflows = readdirSync(join(ROOT, ".github/workflows")).map((name) => `.github/workflows/${name}`);

/** Os jobs de um workflow: nome -> texto do job (chaves a dois espacos abaixo de `jobs:`). */
function jobs(texto) {
  const corpo = texto.slice(texto.indexOf("\njobs:\n") + "\njobs:\n".length);
  const partes = corpo.split(/^ {2}([\w-]+):\n/m);
  const mapa = new Map();
  for (let i = 1; i < partes.length; i += 2) mapa.set(partes[i], partes[i + 1]);
  return mapa;
}

/** Os passos de um job: cada item da lista `steps:`. */
const passos = (job) => job.split(/^ {6}- /m).slice(1);

test("toda action e fixada por SHA com a versao no comentario, e toda imagem de action por digest", () => {
  for (const arquivo of workflows) {
    for (const [, uso] of read(arquivo).matchAll(/^\s*(?:- )?uses:\s*(.+)$/gm)) {
      if (uso.startsWith("./")) continue;
      if (uso.startsWith("docker://")) assert.match(uso, /@sha256:[0-9a-f]{64}$/, `${arquivo}: ${uso}`);
      else assert.match(uso, /^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/, `${arquivo}: ${uso}`);
    }
  }
});

test("nenhum checkout guarda a credencial no clone", () => {
  for (const arquivo of workflows) {
    for (const [nome, job] of jobs(read(arquivo))) {
      for (const passo of passos(job).filter((passo) => passo.includes("actions/checkout@"))) {
        assert.match(passo, /^\s+persist-credentials: false$/m, `${arquivo}: job ${nome}`);
      }
    }
  }
});

test("o workflow nao concede nada de saida e cada job declara o que usa", () => {
  for (const arquivo of workflows) {
    const texto = read(arquivo);
    assert.match(texto, /^permissions: \{\}$/m, `${arquivo}: falta \`permissions: {}\` no topo`);
    for (const [nome, job] of jobs(texto)) assert.match(job, /^ {4}permissions:/m, `${arquivo}: job ${nome}`);
  }
});

test("o check `validate` exige as checagens de seguranca no pull request", () => {
  const ci = jobs(read(".github/workflows/ci.yml"));
  const validate = ci.get("validate");
  const needs = validate.match(/^ {4}needs: \[(.+)\]$/m)?.[1].split(", ") ?? [];
  for (const nome of ["checks", "secrets", "migrations", "dependencies"]) {
    assert.ok(ci.has(nome), `ci.yml sem o job ${nome}`);
    assert.ok(needs.includes(nome), `validate nao espera ${nome}`);
    assert.match(validate, new RegExp(`\\$\\{\\{ needs\\.${nome}\\.result \\}\\}`), `validate nao confere ${nome}`);
  }
});

test("o script do `validate` so deixa passar `skipped` fora do pull request", () => {
  const validate = jobs(read(".github/workflows/ci.yml")).get("validate");
  const script = validate.slice(validate.indexOf("run: |\n") + "run: |\n".length).replace(/^ {10}/gm, "");
  const rodar = (GATILHO, resultados) =>
    spawnSync("bash", ["-e", "-c", script], {
      env: { PATH: process.env.PATH, GATILHO, CHECKS_RESULT: "success", SECRETS_RESULT: "success", MIGRATIONS_RESULT: "success", DEPENDENCIES_RESULT: "success", ...resultados },
    }).status;
  const puladas = { SECRETS_RESULT: "skipped", MIGRATIONS_RESULT: "skipped", DEPENDENCIES_RESULT: "skipped" };

  assert.equal(rodar("pull_request", {}), 0);
  for (const nome of ["CHECKS_RESULT", "SECRETS_RESULT", "MIGRATIONS_RESULT", "DEPENDENCIES_RESULT"]) {
    for (const resultado of ["failure", "cancelled", "skipped"]) assert.equal(rodar("pull_request", { [nome]: resultado }), 1, `${nome}=${resultado}`);
  }
  assert.equal(rodar("workflow_dispatch", puladas), 0);
  assert.equal(rodar("workflow_dispatch", { ...puladas, CHECKS_RESULT: "failure" }), 1);
});

test("os jobs de seguranca rodam as checagens do repositorio", () => {
  const ci = jobs(read(".github/workflows/ci.yml"));
  assert.match(ci.get("secrets"), /scripts\/ci\/gitleaks\.sh pr/);
  assert.match(ci.get("secrets"), /fetch-depth: 0/);
  assert.match(ci.get("migrations"), /node scripts\/ci\/migrations\.mjs origin\/main/);
  assert.match(ci.get("migrations"), /fetch-depth: 0/);
  assert.match(ci.get("dependencies"), /pnpm audit --audit-level high/);
  assert.match(ci.get("dependencies"), /pnpm licenses list --json \| node scripts\/ci\/licenses\.mjs/);
  assert.match(read(".github/workflows/security-weekly.yml"), /^ {2}schedule:$/m);
  assert.match(read(".github/workflows/security-weekly.yml"), /scripts\/ci\/gitleaks\.sh history/);
});

test("o gitleaks vem fixado por versao e soma, e nunca imprime o que achou", () => {
  const script = read("scripts/ci/gitleaks.sh");
  assert.match(script, /^VERSAO=\d+\.\d+\.\d+$/m);
  assert.match(script, /^SOMA=[0-9a-f]{64}$/m);
  assert.match(script, /sha256sum -c/);
  for (const chamada of script.match(/"\$gitleaks" (git|dir) .*$/gm) ?? []) assert.match(chamada, /--redact/, chamada);
});

test("toda imagem de fora e fixada por digest", () => {
  const imagem = /@sha256:[0-9a-f]{64}$/;
  const compose = versionados.filter((path) => /(^|\/)(docker-)?compose(-\w+)?(\.[\w-]+)?\.ya?ml$/.test(path));
  const dockerfiles = versionados.filter((path) => /(^|\/)Dockerfile$/.test(path));
  assert.ok(compose.length >= 3 && dockerfiles.length >= 7, "a lista de arquivos encolheu: confira o filtro");
  for (const path of compose) {
    for (const [, ref] of read(path).matchAll(/^\s*image:\s*(\S+)/gm)) {
      // `${VAR}` vem de fora do repo; braid-*:dev e construida pelo proprio compose.
      if (ref.startsWith("${") || /^braid-[\w-]+:dev$/.test(ref)) continue;
      assert.match(ref, imagem, `${path}: ${ref}`);
    }
  }
  for (const path of dockerfiles) {
    const texto = read(path);
    const args = Object.fromEntries([...texto.matchAll(/^ARG (\w+)=(\S+)/gm)].map(([, nome, valor]) => [nome, valor]));
    const estagios = new Set([...texto.matchAll(/^FROM \S+ AS (\S+)/gm)].map(([, nome]) => nome));
    for (const [, ref] of texto.matchAll(/^FROM (?:--platform=\S+ )?(\S+)/gm)) {
      if (estagios.has(ref)) continue;
      const resolvida = ref.replace(/^\$\{(\w+)\}$/, (_, nome) => args[nome] ?? "");
      assert.match(resolvida, imagem, `${path}: ${ref}`);
    }
    for (const [, sintaxe] of texto.matchAll(/^# syntax=(\S+)/gm)) assert.match(sintaxe, imagem, `${path}: # syntax`);
  }
});

test("toda skill vinda do GitHub esta presa a um commit", () => {
  const { skills } = JSON.parse(read("skills-lock.json"));
  const soltas = Object.entries(skills).filter(([, skill]) => skill.sourceType === "github" && !/^[0-9a-f]{40}$/.test(skill.commit ?? ""));
  assert.deepEqual(soltas.map(([nome]) => nome), []);
});

test("o Dependabot cobre pacotes, actions, imagens e o Android, com a mesma espera do pnpm", () => {
  const blocos = read(".github/dependabot.yml").split(/^ {2}- package-ecosystem: /m).slice(1);
  const porEcossistema = Object.fromEntries(blocos.map((bloco) => [bloco.split("\n")[0], bloco]));
  assert.deepEqual(Object.keys(porEcossistema).sort(), ["docker", "docker-compose", "github-actions", "gradle", "npm"]);
  const dias = Number(read("pnpm-workspace.yaml").match(/^minimumReleaseAge: (\d+)$/m)[1]) / (24 * 60);
  for (const [nome, bloco] of Object.entries(porEcossistema)) {
    assert.match(bloco, new RegExp(`^ {6}default-days: ${dias}$`, "m"), `${nome}: cooldown`);
  }
  assert.match(porEcossistema.gradle, /\/apps\/mobile/);
  // Toda pasta com Dockerfile ou compose entra; uma nova sem registro ficaria sem atualizacao.
  for (const path of versionados.filter((path) => /(^|\/)Dockerfile$/.test(path))) {
    assert.match(porEcossistema.docker, new RegExp(`^ {6}- /${dirname(path).replaceAll(".", "\\.")}$`, "m"), path);
  }
  for (const path of versionados.filter((path) => /(^|\/)(docker-)?compose(-\w+)?(\.[\w-]+)?\.ya?ml$/.test(path))) {
    assert.match(porEcossistema["docker-compose"], new RegExp(`^ {6}- /${dirname(path).replaceAll(".", "\\.")}$`, "m"), path);
  }
});

test("o CODEOWNERS tem dono para tudo", () => {
  assert.match(read(".github/CODEOWNERS"), /^\* @devamaral2$/m);
});

test("o CodeQL roda no pull request, na main e toda semana", () => {
  const codeql = read(".github/workflows/codeql.yml");
  for (const gatilho of ["pull_request", "push", "schedule"]) assert.match(codeql, new RegExp(`^ {2}${gatilho}:`, "m"), gatilho);
  for (const linguagem of ["javascript-typescript", "actions", "c-cpp"]) assert.ok(codeql.includes(linguagem), linguagem);
});

test("excecao de segredo com caminho e presa a regras, para nao liberar o arquivo inteiro", () => {
  const blocos = read(".gitleaks.toml").split(/^\[\[allowlists\]\]$/m).slice(1);
  const semRegra = blocos.filter((bloco) => /^paths = /m.test(bloco) && !/^targetRules = /m.test(bloco));
  // A unica que libera arquivos inteiros e a dos exemplos do sanitizador.
  assert.deepEqual(semRegra.map((bloco) => bloco.match(/^description = "(.+)"$/m)[1]), ["exemplos do sanitizador"]);
  for (const bloco of blocos.filter((bloco) => /^targetRules = /m.test(bloco))) {
    if (/^paths = /m.test(bloco)) assert.match(bloco, /^condition = "AND"$/m);
  }
});
