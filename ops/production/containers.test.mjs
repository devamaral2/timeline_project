// As restricoes de todo container de `ops/production` (ADR 0086): os pods do app, o ai-memory e os auxiliares de backup,
// restauracao e volta de versao. O box de cada pessoa, montado pelo controlador, tem as dele em
// apps/box-controller/src/manifests.test.ts. Que as imagens sobem assim e conferido em `ops/rehearsal/network.mjs`.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { helperPods, parseManifests } from "./manifest.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (file) => readFileSync(join(HERE, file), "utf8");
const YAML_FILES = readdirSync(HERE).filter((file) => file.endsWith(".yaml"));
const HELPER_SCRIPTS = ["backup.sh", "restore-data.sh", "rollback-data.sh"];

const pods = [
  ...YAML_FILES.flatMap((file) => parseManifests(read(file)))
    .filter((object) => object.kind === "Deployment")
    .map((object) => ({ name: object.metadata.name, spec: object.spec.template.spec })),
  ...HELPER_SCRIPTS.flatMap((script) => helperPods(read(script)).map((pod) => ({ name: script, spec: pod.spec }))),
];
const containers = pods.flatMap((pod) =>
  [...(pod.spec.initContainers ?? []), ...pod.spec.containers].map((container) => ({ id: `${pod.name}/${container.name}`, pod, container })),
);

/** `64Mi`, `1Gi` em bytes. */
function bytes(quantity) {
  const [, amount, unit] = String(quantity).match(/^(\d+)(Ki|Mi|Gi)$/) ?? [];
  assert.ok(unit, `quantidade que o teste nao entende: ${quantity}`);
  return Number(amount) * 1024 ** ["Ki", "Mi", "Gi"].indexOf(unit) * 1024;
}

describe("todo container de ops/production", () => {
  test("sao os dos servicos e os tres auxiliares", () => {
    assert.deepEqual(containers.map(({ id }) => id).sort(), [
      "ai-memory/ai-memory",
      "api/api",
      "api/migrate",
      "auth/auth",
      "backup.sh/backup",
      "box-controller/box-controller",
      "egress-proxy/egress-proxy",
      "mcp/mcp",
      "restore-data.sh/restore",
      "rollback-data.sh/rollback",
      "web/web",
      "worker/worker",
    ]);
  });

  test("roda sem root, sem escalar privilegio, sem capacidades e com o seccomp do runtime", () => {
    for (const { id, pod, container } of containers) {
      const effective = { ...pod.spec.securityContext, ...container.securityContext };
      assert.equal(effective.runAsNonRoot, true, id);
      assert.ok(effective.runAsUser >= 1000, `${id}: runAsUser`);
      assert.equal(effective.allowPrivilegeEscalation, false, id);
      assert.deepEqual(effective.capabilities, { drop: ["ALL"] }, id);
      assert.deepEqual(effective.seccompProfile, { type: "RuntimeDefault" }, id);
      assert.equal(effective.privileged, undefined, id);
    }
  });

  test("tem a raiz so de leitura, ou o motivo escrito na linha de cima", () => {
    for (const { id, container } of containers) assert.equal(typeof container.securityContext?.readOnlyRootFilesystem, "boolean", id);
    for (const file of [...YAML_FILES, ...HELPER_SCRIPTS, "backup-lib.sh"]) {
      const lines = read(file).split("\n");
      for (const [index, line] of lines.entries()) {
        if (!/readOnlyRootFilesystem: false/.test(line)) continue;
        assert.match(lines[index - 1], /^\s*# Raiz gravavel: \S+/, `${file}:${index + 1}: raiz gravavel sem motivo`);
      }
    }
  });

  test("pede e limita o disco temporario, e cada pasta temporaria tem teto e cabe no limite de quem a monta", () => {
    for (const { id, pod, container } of containers) {
      const { requests, limits } = container.resources ?? {};
      assert.ok(requests?.["ephemeral-storage"], `${id}: sem o pedido de ephemeral-storage (sem ele o pedido vira o limite)`);
      assert.ok(limits?.["ephemeral-storage"], `${id}: sem o limite de ephemeral-storage`);
      assert.ok(bytes(requests["ephemeral-storage"]) <= bytes(limits["ephemeral-storage"]), id);
      for (const mount of container.volumeMounts ?? []) {
        const volume = pod.spec.volumes.find(({ name }) => name === mount.name);
        assert.ok(volume, `${id}: volume ${mount.name}`);
        if (!("emptyDir" in volume)) continue;
        assert.ok(volume.emptyDir?.sizeLimit, `${id}: emptyDir ${mount.name} sem sizeLimit`);
        assert.ok(bytes(volume.emptyDir.sizeLimit) <= bytes(limits["ephemeral-storage"]), `${id}: ${mount.name} maior que o limite do container`);
      }
    }
  });

  test("quem abre um banco SQLite tem um /tmp gravavel: e la que ele ordena e compacta quando o banco cresce", () => {
    for (const id of ["api/migrate", "api/api", "worker/worker", "auth/auth", "backup.sh/backup", "restore-data.sh/restore", "rollback-data.sh/rollback"]) {
      const { pod, container } = containers.find((entry) => entry.id === id);
      const mount = container.volumeMounts.find(({ mountPath }) => mountPath === "/tmp");
      assert.ok(mount, `${id}: sem /tmp`);
      assert.ok("emptyDir" in pod.spec.volumes.find(({ name }) => name === mount.name), `${id}: /tmp que nao e emptyDir`);
    }
  });

  test("so o controlador dos computadores monta o token do cluster sozinho", () => {
    for (const pod of pods) assert.equal(pod.spec.automountServiceAccountToken, pod.name === "box-controller" ? undefined : false, pod.name);
  });

  test("imagem de fora e fixada pelo conteudo (digest), e nao so pela tag", () => {
    for (const { id, container } of containers) {
      if (/^(braid-[a-z-]+:|\$)/.test(container.image)) continue;
      assert.match(container.image, /:[\w.-]+@sha256:[0-9a-f]{64}$/, id);
    }
  });
});
