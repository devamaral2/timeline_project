// Os cinco Dockerfiles de servico repetem a base do Node, a versao do pnpm e a do turbo. Este teste falha quando uma
// delas muda num arquivo e nao nos outros, ou quando se afasta do package.json / pnpm-lock.yaml de verdade.
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const SERVICES = ["api", "auth", "mcp", "web", "agent-box", "box-controller"];
const read = (path) => readFileSync(join(ROOT, path), "utf8");
const dockerfiles = Object.fromEntries(SERVICES.map((name) => [name, read(`apps/${name}/Dockerfile`)]));

/** O valor padrao de um `ARG NAME=valor`. */
const argDefault = (text, name) => text.match(new RegExp(`^ARG ${name}=(\\S+)\\s*$`, "m"))?.[1];

test("os cinco Dockerfiles usam a mesma base do Node, fixada por digest", () => {
  const images = SERVICES.map((name) => argDefault(dockerfiles[name], "NODE_IMAGE"));
  for (const [index, image] of images.entries()) {
    assert.match(image ?? "", /^node:[\w.-]+@sha256:[0-9a-f]{64}$/, `${SERVICES[index]}: NODE_IMAGE sem digest`);
  }
  assert.equal(new Set(images).size, 1, `NODE_IMAGE difere entre os Dockerfiles: ${images.join(" | ")}`);
});

test("os estagios base e runner partem de NODE_IMAGE", () => {
  for (const name of SERVICES) {
    assert.match(dockerfiles[name], /^FROM \$\{NODE_IMAGE\} AS base$/m, `${name}: base`);
    assert.match(dockerfiles[name], /^FROM \$\{NODE_IMAGE\} AS runner$/m, `${name}: runner`);
  }
});

test("TURBO_VERSION e a versao do turbo resolvida no pnpm-lock.yaml", () => {
  const lock = read("pnpm-lock.yaml");
  const resolved = [...lock.matchAll(/^ {2}turbo@(\d+\.\d+\.\d+):$/gm)].map((match) => match[1]);
  assert.equal(new Set(resolved).size, 1, `o lockfile deveria resolver uma versao do turbo: ${resolved.join(", ")}`);
  for (const name of SERVICES) assert.equal(argDefault(dockerfiles[name], "TURBO_VERSION"), resolved[0], name);
});

test("PNPM_VERSION e a versao do packageManager do package.json raiz", () => {
  const packageManager = JSON.parse(read("package.json")).packageManager;
  const version = packageManager.match(/^pnpm@(\d+\.\d+\.\d+)/)?.[1];
  assert.ok(version, `packageManager inesperado: ${packageManager}`);
  for (const name of SERVICES) assert.equal(argDefault(dockerfiles[name], "PNPM_VERSION"), version, name);
});

test("o estagio final de cada imagem termina com um USER numerico", () => {
  for (const name of SERVICES) {
    const users = [...dockerfiles[name].matchAll(/^USER (\S+)\s*$/gm)].map((match) => match[1]);
    assert.ok(users.length > 0, `${name}: sem USER`);
    assert.match(users.at(-1), /^\d+(:\d+)?$/, `${name}: o ultimo USER deve ser numerico (runAsNonRoot), nao ${users.at(-1)}`);
    const finalStage = dockerfiles[name].slice(dockerfiles[name].lastIndexOf("AS runner"));
    assert.match(finalStage, /^USER \d+(:\d+)?\s*$/m, `${name}: o USER numerico precisa estar no estagio runner`);
  }
});

test("a imagem da API leva as tres pastas que o agente com papel do worker le do disco, e o .dockerignore deixa passar o AGENTS.md dos papeis", () => {
  const dockerfile = dockerfiles.api;
  for (const folder of ["roles", "config", "skills"]) {
    assert.match(dockerfile, new RegExp(`^COPY .*--from=pruner /app/apps/worker/${folder} \\./apps/worker/${folder}$`, "m"), folder);
  }
  // O .dockerignore tira todo AGENTS.md do contexto; sem a excecao a imagem sobe sem as instrucoes dos papeis e o worker nao parte.
  const ignore = read(".dockerignore").split("\n");
  assert.ok(ignore.indexOf("**/AGENTS.md") !== -1 && ignore.indexOf("!apps/worker/roles/**/AGENTS.md") > ignore.indexOf("**/AGENTS.md"));
});

test("a imagem da API leva o dist de todo pacote do repo de que a API e o worker dependem em runtime", () => {
  const manifests = new Map(
    readdirSync(join(ROOT, "packages")).map((folder) => {
      const manifest = JSON.parse(read(`packages/${folder}/package.json`));
      return [manifest.name, { folder, manifest }];
    }),
  );
  const needed = new Set();
  const visit = (manifest) => {
    for (const name of Object.keys(manifest.dependencies ?? {})) {
      const found = manifests.get(name);
      if (!found || needed.has(found.folder) || !found.manifest.scripts?.build) continue;
      needed.add(found.folder);
      visit(found.manifest);
    }
  };
  for (const app of ["api", "worker"]) visit(JSON.parse(read(`apps/${app}/package.json`)));
  assert.ok(needed.has("sanitizer"), "o worker depende de @repo/sanitizer");
  for (const folder of needed) {
    assert.match(dockerfiles.api, new RegExp(`^COPY .*--from=builder /app/packages/${folder}/dist \\./packages/${folder}/dist$`, "m"), folder);
  }
});

test("a imagem do box ja nao leva os papeis, a config dos MCPs nem as skills (moram no worker), nem o runtime e o banco dos agentes", () => {
  const dockerfile = dockerfiles["agent-box"];
  for (const folder of ["roles", "config", "skills"]) assert.doesNotMatch(dockerfile, new RegExp(`apps/agent-box/${folder}`), folder);
  assert.doesNotMatch(dockerfile, /packages\/agents/, "o box nao carrega @repo/agents");
  // O token por execucao vem de @repo/runtime: o dist do pacote tem de ir para o runner.
  assert.match(dockerfile, /^COPY .*--from=builder \/app\/packages\/runtime\/dist \.\/packages\/runtime\/dist$/m);
  // O box de cada usuario nao carrega o 1Password (ADR 0057): o dono e o segredo dele vem do Secret que o controlador cria.
  assert.doesNotMatch(dockerfile, /ONEPASSWORD_SCOPE/);
  assert.doesNotMatch(dockerfile, /scripts\/onepassword/);
  assert.match(dockerfile, /^CMD \["node", "\/app\/apps\/agent-box\/dist\/main\.js"\]$/m);
});

test("a imagem do controlador dos boxes leva o dist de @repo/runtime e nao tem segredo proprio", () => {
  const dockerfile = dockerfiles["box-controller"];
  assert.match(dockerfile, /^COPY .*--from=builder \/app\/packages\/runtime\/dist \.\/packages\/runtime\/dist$/m);
  assert.doesNotMatch(dockerfile, /ONEPASSWORD_SCOPE|scripts\/onepassword/);
  assert.match(dockerfile, /^CMD \["node", "apps\/box-controller\/dist\/main\.js"\]$/m);
});

test("a imagem do MCP leva o dist de @repo/runtime e nao tem segredo proprio", () => {
  assert.match(dockerfiles.mcp, /^COPY .*--from=builder \/app\/packages\/runtime\/dist \.\/packages\/runtime\/dist$/m);
  assert.doesNotMatch(dockerfiles.mcp, /ONEPASSWORD_SCOPE|scripts\/onepassword/);
  assert.match(dockerfiles.mcp, /^CMD \["node", "apps\/mcp\/dist\/main\.js"\]$/m);
});

test("a imagem do auth leva o dist de @repo/runtime, do token por execucao", () => {
  assert.match(dockerfiles.auth, /^COPY .*--from=builder \/app\/packages\/runtime\/dist \.\/packages\/runtime\/dist$/m);
});

// #461: nenhuma imagem leva o carregador do 1Password, o SDK ou o arquivo de contrato das variaveis (`.env.example`). O que o
// servico le chega pelo Secret e pelo manifesto; o carregador so existe no computador de quem desenvolve e de quem opera.
test("nenhuma das imagens leva o carregador, o SDK do 1Password nem o contrato das variaveis", () => {
  for (const name of SERVICES) {
    assert.doesNotMatch(dockerfiles[name], /scripts\/onepassword|ONEPASSWORD_SCOPE|\.env\.example|@1password|exec\.mjs/, name);
    assert.doesNotMatch(dockerfiles[name], /^CMD \["node", "scripts\//m, `${name}: o CMD sobe o app direto, sem carregador`);
  }
  assert.match(dockerfiles.api, /^CMD \["node", "apps\/api\/dist\/main\.js"\]$/m);
  assert.match(dockerfiles.auth, /^CMD \["node", "apps\/auth\/dist\/main\.js"\]$/m);
});

test("o SDK do 1Password fica fora das dependencias de producao de todo workspace", () => {
  const manifests = [read("package.json"), ...["apps", "packages"].flatMap((dir) =>
    readdirSync(join(ROOT, dir)).flatMap((folder) => {
      try {
        return [read(`${dir}/${folder}/package.json`)];
      } catch {
        return [];
      }
    }))].map((text) => JSON.parse(text));
  for (const manifest of manifests) {
    for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
      assert.equal(manifest[field]?.["@1password/sdk"], undefined, `${manifest.name ?? "raiz"}: ${field}`);
    }
  }
  assert.ok(JSON.parse(read("package.json")).devDependencies["@1password/sdk"], "o carregador do desenvolvimento ainda usa o SDK");
});
