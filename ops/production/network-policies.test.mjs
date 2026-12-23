// A rede do cluster (ADR 0086): o mapa de quem fala com quem esta em docs/rede-do-cluster.md, e este arquivo confere que as
// NetworkPolicy dizem o mesmo que ele. Um servico novo em `ops/production` sem regra ou sem linha no mapa falha aqui. O que as
// regras fazem num cluster de verdade esta em `ops/rehearsal/network.mjs`.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import { helperPods, parseManifests } from "./manifest.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const MAP = join(HERE, "..", "..", "docs", "rede-do-cluster.md");
const POLICIES = "network-policies.template.yaml";
const HELPER_SCRIPTS = ["backup.sh", "restore-data.sh", "rollback-data.sh"];
const HELPER_LIB = "backup-lib.sh";

const read = (file) => readFileSync(join(HERE, file), "utf8");
const objects = readdirSync(HERE).filter((file) => file.endsWith(".yaml")).flatMap((file) => parseManifests(read(file)));
const policies = objects.filter((object) => object.kind === "NetworkPolicy");

// O box de cada pessoa nao esta num YAML: quem o monta e o controlador (apps/box-controller/src/manifests.ts).
const BOX = { name: "box", namespace: "braid-boxes", labels: { app: "agent-box" } };
const workloads = [
  ...objects
    .filter((object) => object.kind === "Deployment")
    .map((object) => ({ name: object.metadata.name, namespace: object.metadata.namespace, labels: object.spec.template.metadata.labels })),
  BOX,
];
// Os auxiliares do backup e da restauracao saem de um molde so (`helper_pod_yaml`, em backup-lib.sh): cada chamada diz o rotulo, e
// o namespace vem de quem chama (`braid` para a API e o auth, `ai-memory` para o ai-memory). A politica que cobre o do
// `ai-memory` e aplicada pelo proprio script (`isolate_memory_helpers`), nao esta num YAML de `ops/production`.
const LIB = read(HELPER_LIB);
const HELPER_TEMPLATE = LIB.match(/^helper_pod_yaml\(\) \{[\s\S]*?<<YAML\n([\s\S]*?)\nYAML\n/m)[1];
const MEMORY_POLICY = parseManifests(LIB.match(/^isolate_memory_helpers\(\) \{[\s\S]*?<<YAML\n([\s\S]*?)\nYAML\n/m)[1])[0];
const renderHelper = (namespace, label) =>
  parseManifests(
    HELPER_TEMPLATE.replace("$pod", "auxiliar").replace("$namespace", namespace).replace("$label", label).replace("$container", "c").replace("$image", "imagem").replace("$pull", "Never").replace("$claim", "volume").replace("$env", ""),
  )[0];
const templateLabels = [...new Set(["backup.sh", "restore-data.sh"].flatMap((script) => [...read(script).matchAll(/helper_pod_yaml "[^"]+" "[^"]+" (\S+) /g)].map((match) => match[1])))];
const helpers = HELPER_SCRIPTS.flatMap((script) => helperPods(read(script)));

/** Se o seletor de uma politica ou de um par pega um pod com esses rotulos. */
function selects(selector, labels) {
  const equal = Object.entries(selector.matchLabels ?? {}).every(([key, value]) => labels[key] === value);
  const expressions = (selector.matchExpressions ?? []).every(({ key, operator, values }) => {
    assert.equal(operator, "In", "so o operador In e entendido aqui");
    return values.includes(labels[key]);
  });
  return equal && expressions;
}

/** Quem e o par de uma regra, com o nome que o mapa usa. Um par que abre mais do que um nome do mapa e erro. */
function peersOf(peer, namespace) {
  if (peer.ipBlock) {
    if (peer.ipBlock.cidr === "0.0.0.0/0") return ["internet"];
    if (peer.ipBlock.cidr === "REPLACE_API_SERVER") return ["kubernetes"];
    throw new Error(`faixa de enderecos fora do mapa: ${peer.ipBlock.cidr}`);
  }
  assert.ok(peer.podSelector, "um par so com namespaceSelector abre o namespace inteiro");
  const target = peer.namespaceSelector?.matchLabels["kubernetes.io/metadata.name"] ?? namespace;
  const labels = peer.podSelector.matchLabels ?? {};
  if (target === "kube-system" && labels["k8s-app"] === "kube-dns") return ["dns"];
  if (target === "kube-system" && labels["app.kubernetes.io/name"] === "traefik") return ["traefik"];
  const names = workloads.filter((workload) => workload.namespace === target && selects(peer.podSelector, workload.labels));
  assert.ok(names.length > 0, `par que nao e de nenhum servico: ${JSON.stringify(peer)}`);
  return names.map((workload) => workload.name);
}

/** As arestas `origem -> destino : porta` que as politicas liberam, do lado de `direction` (`Ingress` ou `Egress`). */
function allowedBy(direction) {
  const edges = new Set();
  for (const policy of policies) {
    const { namespace } = policy.metadata;
    const rules = policy.spec[direction.toLowerCase()] ?? [];
    if (rules.length === 0) continue;
    assert.ok(policy.spec.policyTypes.includes(direction), `${policy.metadata.name}: regra sem o policyTypes ${direction}`);
    const subjects = workloads.filter((workload) => workload.namespace === namespace && selects(policy.spec.podSelector, workload.labels));
    assert.ok(subjects.length > 0, `${policy.metadata.name}: nao pega servico nenhum`);
    for (const rule of rules) {
      const peers = direction === "Ingress" ? rule.from : rule.to;
      assert.ok(peers?.length > 0 && rule.ports?.length > 0, `${policy.metadata.name}: regra sem par ou sem porta abre para qualquer um`);
      for (const other of peers.flatMap((peer) => peersOf(peer, namespace))) {
        for (const subject of subjects) {
          for (const { port } of rule.ports) {
            edges.add(direction === "Ingress" ? `${other} -> ${subject.name} : ${port}` : `${subject.name} -> ${other} : ${port}`);
          }
        }
      }
    }
  }
  return edges;
}

/** As linhas `| origem | destino | porta | ... |` do mapa e os pods listados como sem rede. */
function documentedMap() {
  const text = readFileSync(MAP, "utf8");
  const edges = [...text.matchAll(/^\| `([\w.-]+)` \| `([\w.-]+)` \| (\d+) \|/gm)].map(([, from, to, port]) => ({ from, to, port: Number(port) }));
  const isolated = text.split(/^## Sem rede$/m)[1]?.split(/^## /m)[0] ?? "";
  return { edges, isolated: [...isolated.matchAll(/^- `([\w.-]+)`/gm)].map((match) => match[1]) };
}

const isWorkload = (name, namespaces) => workloads.some((workload) => workload.name === name && namespaces.includes(workload.namespace));

describe("o mapa de quem fala com quem", () => {
  test("todo servico tem uma NetworkPolicy no proprio namespace e uma linha no mapa", () => {
    const { edges } = documentedMap();
    for (const workload of workloads) {
      const covered = policies.some(
        (policy) =>
          policy.metadata.namespace === workload.namespace &&
          (policy.spec.ingress || policy.spec.egress) &&
          selects(policy.spec.podSelector, workload.labels),
      );
      assert.ok(covered, `${workload.namespace}/${workload.name} sem NetworkPolicy propria`);
      assert.ok(edges.some((edge) => edge.from === workload.name || edge.to === workload.name), `${workload.name} sem linha em docs/rede-do-cluster.md`);
    }
  });

  test("a entrada liberada e a do mapa, nem mais nem menos", () => {
    const expected = documentedMap().edges.filter((edge) => isWorkload(edge.to, ["braid", "braid-boxes", "ai-memory"]));
    assert.deepEqual([...allowedBy("Ingress")].sort(), expected.map(({ from, to, port }) => `${from} -> ${to} : ${port}`).sort());
  });

  test("a saida liberada e a do mapa, nem mais nem menos", () => {
    // O ai-memory, em namespace proprio e aplicado a mao, so restringe quem entra: a saida dele nao esta no mapa.
    const expected = documentedMap().edges.filter((edge) => isWorkload(edge.from, ["braid", "braid-boxes"]));
    assert.deepEqual([...allowedBy("Egress")].sort(), expected.map(({ from, to, port }) => `${from} -> ${to} : ${port}`).sort());
  });

  test("so Traefik, web, api, worker, mcp e box-controller alcancam o auth na 3002 (ADR 0083)", () => {
    // O auth acredita no endereco de quem chamou quando o pedido vem da rede dos pods: quem chega nele importa.
    const callers = [...allowedBy("Ingress")].filter((edge) => edge.endsWith("-> auth : 3002")).map((edge) => edge.split(" ")[0]);
    assert.deepEqual(callers.sort(), ["api", "box-controller", "mcp", "traefik", "web", "worker"]);
  });
});

describe("negado por padrao no namespace do app", () => {
  const documents = parseManifests(read(POLICIES));
  const last = documents.at(-1);

  test("a negacao vale para todos os pods, nos dois sentidos, e e o ultimo documento aplicado", () => {
    assert.equal(last.metadata.name, "rede-nega-tudo");
    assert.equal(last.metadata.namespace, "braid");
    assert.deepEqual(last.spec, { podSelector: {}, policyTypes: ["Ingress", "Egress"] });
  });

  test("cada pod do app tem a entrada e a saida numa politica so: nenhum fica meio liberado enquanto o arquivo e aplicado", () => {
    for (const workload of workloads.filter(({ namespace }) => namespace === "braid")) {
      const own = documents.slice(0, -1).filter((policy) => selects(policy.spec.podSelector, workload.labels));
      assert.deepEqual(own.map((policy) => policy.metadata.name), [`rede-${workload.name}`]);
      assert.deepEqual(own[0].spec.policyTypes, ["Ingress", "Egress"], workload.name);
    }
  });

  test("todas as politicas do app sao deste arquivo, com o rotulo que a volta de versao usa para as apagar", () => {
    assert.deepEqual(policies.filter((policy) => policy.metadata.namespace === "braid"), documents);
    for (const policy of documents) assert.equal(policy.metadata.labels?.["braid.dev/rede"], "mapa", policy.metadata.name);
  });

  test("os auxiliares de backup, restauracao e volta de versao ficam sem rede", () => {
    const labels = [...new Set([...helpers.map((pod) => pod.metadata.labels.app), ...templateLabels])].sort();
    assert.deepEqual(labels, ["braid-backup", "braid-restore", "braid-rollback"]);
    assert.deepEqual(documentedMap().isolated.sort(), labels);
    for (const pod of helpers) {
      const rules = policies.filter((policy) => policy.metadata.namespace === "braid" && selects(policy.spec.podSelector, pod.metadata.labels));
      assert.deepEqual(rules.map((policy) => policy.metadata.name), ["rede-nega-tudo"], pod.metadata.labels.app);
    }
    for (const label of templateLabels) {
      const inApp = policies.filter((policy) => policy.metadata.namespace === "braid" && selects(policy.spec.podSelector, renderHelper("braid", label).metadata.labels));
      assert.deepEqual(inApp.map((policy) => policy.metadata.name), ["rede-nega-tudo"], label);
    }
  });

  test("os auxiliares que montam o volume do ai-memory ficam sem rede por uma politica que os dois scripts aplicam antes do pod (D4)", () => {
    assert.deepEqual(templateLabels.sort(), ["braid-backup", "braid-restore"]);
    assert.equal(MEMORY_POLICY.metadata.namespace, "ai-memory");
    assert.deepEqual(MEMORY_POLICY.spec.policyTypes, ["Ingress", "Egress"]);
    assert.equal(MEMORY_POLICY.spec.ingress, undefined);
    assert.equal(MEMORY_POLICY.spec.egress, undefined);
    for (const label of templateLabels) {
      const pod = renderHelper("ai-memory", label);
      assert.equal(pod.metadata.namespace, "ai-memory");
      assert.ok(selects(MEMORY_POLICY.spec.podSelector, pod.metadata.labels), label);
    }
    // O ai-memory em si nao pode cair na politica: ele precisa de rede.
    const memory = objects.find((object) => object.kind === "Deployment" && object.metadata.name === "ai-memory");
    assert.ok(!selects(MEMORY_POLICY.spec.podSelector, memory.spec.template.metadata.labels));
    for (const script of ["backup.sh", "restore-data.sh"]) {
      const text = read(script);
      assert.ok(text.includes("isolate_memory_helpers"), `${script} nao isola o auxiliar do ai-memory`);
      assert.ok(text.indexOf("isolate_memory_helpers ||") < text.search(/start_helper (ai-memory|aimemory) /), `${script}: a politica vem antes do pod`);
    }
  });

  test("o DNS e perguntado por UDP e por TCP; o resto do mapa e TCP", () => {
    for (const policy of policies) {
      for (const rule of [...(policy.spec.ingress ?? []), ...(policy.spec.egress ?? [])]) {
        const ports = rule.ports.map(({ protocol, port }) => `${protocol}/${port}`);
        if (ports.includes("UDP/53")) assert.deepEqual(ports, ["UDP/53", "TCP/53"], policy.metadata.name);
        else for (const port of ports) assert.match(port, /^TCP\//, policy.metadata.name);
      }
    }
  });

  test("a saida para a internet e so a 443 de endereco publico, sem as faixas internas", () => {
    const open = policies.flatMap((policy) =>
      (policy.spec.egress ?? []).filter((rule) => rule.to.some((peer) => peer.ipBlock?.cidr === "0.0.0.0/0")).map((rule) => ({ policy: policy.metadata.name, rule })),
    );
    assert.deepEqual(open.map(({ policy }) => policy).sort(), ["egress-proxy-egress", "rede-api", "rede-auth", "rede-worker"]);
    for (const { policy, rule } of open) {
      assert.deepEqual(rule.ports, [{ protocol: "TCP", port: 443 }], policy);
      assert.equal(rule.to.length, 1, policy);
      for (const range of ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "100.64.0.0/10", "169.254.0.0/16", "127.0.0.0/8"]) {
        assert.ok(rule.to[0].ipBlock.except.includes(range), `${policy}: ${range}`);
      }
    }
  });
});

describe("network-policies.sh", () => {
  const folder = mkdtempSync(join(tmpdir(), "network-policies-"));
  after(() => rmSync(folder, { recursive: true, force: true }));

  // `kubectl` de mentira: os enderecos dos nos e o da API do Kubernetes; `""` e o que o cluster nao respondeu.
  function render({ nodes = "203.0.113.7 10.0.0.5", server = "10.0.0.5", port = "6443" } = {}) {
    const stub = join(folder, "kubectl");
    writeFileSync(
      stub,
      `#!/bin/sh
case "$*" in
  *"get nodes"*) echo "${nodes}" ;;
  *endpointslices*addresses*) echo "${server}" ;;
  *endpointslices*ports*) echo "${port}" ;;
  *) echo "kubectl inesperado: $*" >&2; exit 1 ;;
esac
`,
    );
    chmodSync(stub, 0o755);
    return spawnSync("bash", [join(HERE, "network-policies.sh")], { encoding: "utf8", env: { ...process.env, PATH: `${folder}:${process.env.PATH}` } });
  }

  test("troca os enderecos: os dos nos saem da 443 publica, e o da API do Kubernetes entra onde ela e liberada", () => {
    const result = render();
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /REPLACE_/);
    const rules = parseManifests(result.stdout).flatMap((policy) => (policy.spec.egress ?? []).map((rule) => ({ policy: policy.metadata.name, rule })));
    const blocks = rules.flatMap(({ policy, rule }) => rule.to.filter((peer) => peer.ipBlock).map((peer) => ({ policy, ...peer.ipBlock, ports: rule.ports })));
    for (const block of blocks.filter(({ cidr }) => cidr === "0.0.0.0/0")) {
      assert.deepEqual(block.except.slice(0, 3), ["10.0.0.5/32", "203.0.113.7/32", "10.0.0.0/8"], block.policy);
    }
    const api = blocks.filter(({ cidr }) => cidr !== "0.0.0.0/0");
    assert.deepEqual(api.map(({ policy, cidr, ports }) => `${policy} ${cidr} ${ports[0].port}`).sort(), [
      "rede-auth 10.0.0.5/32 6443",
      "rede-box-controller 10.0.0.5/32 6443",
    ]);
  });

  test("com mais de um servidor da API, cada um vira um par", () => {
    const result = render({ server: "10.0.0.5 10.0.0.6" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /- ipBlock: \{cidr: 10\.0\.0\.5\/32\}\n\s+- ipBlock: \{cidr: 10\.0\.0\.6\/32\}/);
  });

  test("sem o endereco dos nos ou o da API do Kubernetes nao sai manifesto nenhum", () => {
    for (const [answer, message] of [
      [{ nodes: "" }, /IPv4 dos nos/],
      [{ server: "" }, /API do Kubernetes/],
      [{ port: "" }, /API do Kubernetes/],
    ]) {
      const result = render(answer);
      assert.notEqual(result.status, 0);
      assert.equal(result.stdout, "");
      assert.match(result.stderr, message);
    }
  });

  test("o bash aceita o script", () => {
    execFileSync("bash", ["-n", join(HERE, "network-policies.sh")]);
  });
});
