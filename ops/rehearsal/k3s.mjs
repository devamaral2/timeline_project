// Um k3s descartavel em Docker, para ensaiar manifestos de verdade antes de publicar (#543; o #551 reusa). Nao toca cluster
// nenhum: todo `kubectl` roda dentro do conteiner que o proprio ensaio cria. Precisa so de Docker, com conteiner privilegiado.
// No fim saem os conteineres (com os volumes anonimos), as redes e as imagens que o ensaio criou; o cache de build do Docker fica.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A versao do canal `stable` do k3s quando o ensaio foi escrito. */
export const K3S_IMAGE = "rancher/k3s:v1.37.4-k3s1";

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const docker = (args, options = {}) => execFileSync("docker", args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...options });
const imageExists = (image) => spawnSync("docker", ["image", "inspect", image], { stdio: "ignore" }).status === 0;

/** O que o ensaio criou, para sair no fim, passe o que passar. */
export function createRehearsal(name) {
  const id = `${name}-${process.pid}`;
  const undo = [];
  const folder = mkdtempSync(join(tmpdir(), `${id}-`));
  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    for (const step of undo.reverse()) {
      try {
        step();
      } catch (error) {
        console.error(`nao deu para limpar: ${error.message}`);
      }
    }
    rmSync(folder, { recursive: true, force: true });
  };
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.on(signal, () => {
      cleanup();
      process.exit(130);
    });
  }
  return {
    id,
    folder,
    cleanup,
    defer: (step) => undo.push(step),
    /** `docker build` com a tag deste ensaio; o contexto e o checkout atual, se nao vier outro. */
    build(repository, args, context = ".") {
      const tag = `${repository}:${id}`;
      this.defer(() => docker(["rmi", "-f", tag], { stdio: "ignore" }));
      docker(["build", "-q", ...args, "-t", tag, context], { stdio: ["ignore", "ignore", "inherit"] });
      return tag;
    },
    container(suffix, args) {
      const container = `${id}-${suffix}`;
      this.defer(() => docker(["rm", "-f", "-v", container], { stdio: "ignore" }));
      docker(["run", "-d", "--name", container, ...args], { stdio: ["ignore", "ignore", "inherit"] });
      return container;
    },
    network(suffix, args) {
      const network = `${id}-${suffix}`;
      this.defer(() => docker(["network", "rm", network], { stdio: "ignore" }));
      docker(["network", "create", ...args, network], { stdio: ["ignore", "ignore", "inherit"] });
      return network;
    },
  };
}

/** Sobe o k3s (sem balanceador e, sem `traefik`, sem o Traefik) e espera o no, o DNS e o armazenamento. */
export async function startCluster(rehearsal, { traefik = false } = {}) {
  if (!imageExists(K3S_IMAGE)) rehearsal.defer(() => docker(["rmi", K3S_IMAGE], { stdio: "ignore" }));
  // Os pods herdam os servidores de nomes da ponte padrao do Docker, gravados a parte: ligar o conteiner a outra rede troca o
  // `/etc/resolv.conf` dele pelo DNS embutido (127.0.0.11), e com ele o CoreDNS entra em laco e morre.
  const bridge = docker(["run", "--rm", "--entrypoint", "cat", K3S_IMAGE, "/etc/resolv.conf"]);
  const servers = [...bridge.matchAll(/^nameserver\s+(\S+)$/gm)].map(([, address]) => address).filter((address) => !address.startsWith("127."));
  const resolvConf = join(rehearsal.folder, "resolv.conf");
  writeFileSync(resolvConf, (servers.length > 0 ? servers : ["1.1.1.1"]).map((address) => `nameserver ${address}\n`).join(""));
  const name = rehearsal.container("k3s", [
    "--privileged",
    "--tmpfs",
    "/run",
    "--tmpfs",
    "/var/run",
    "-v",
    `${resolvConf}:/etc/ensaio-resolv.conf:ro`,
    K3S_IMAGE,
    "server",
    `--disable=${traefik ? "" : "traefik,"}servicelb,metrics-server`,
    "--kubelet-arg=fail-swap-on=false",
    "--resolv-conf=/etc/ensaio-resolv.conf",
  ]);

  const run = (args, { input } = {}) => spawnSync("docker", ["exec", ...(input === undefined ? [] : ["-i"]), name, "kubectl", ...args], { encoding: "utf8", input, maxBuffer: 64 * 1024 * 1024 });
  const kubectl = (args, options) => {
    const result = run(args, options);
    if (result.status !== 0) throw new Error(`kubectl ${args.join(" ")}: ${result.stderr || result.stdout}`);
    return result.stdout.trim();
  };
  const until = async (what, check, timeoutMs = 300_000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (check()) return;
      await sleep(3000);
    }
    throw new Error(`tempo esgotado esperando ${what}`);
  };

  const cluster = {
    name,
    run,
    kubectl,
    until,
    apply: (manifest) => kubectl(["apply", "-f", "-"], { input: manifest }),
    /** Poe o no tambem noutra rede do Docker, criada depois dele; sai dela antes de ela ser apagada. */
    connect(network) {
      docker(["network", "connect", network, name]);
      rehearsal.defer(() => docker(["network", "disconnect", "-f", network, name], { stdio: "ignore" }));
    },
    /** `kubectl exec` num Deployment; devolve o resultado cru, sem lancar. */
    exec: (namespace, deployment, command, options) => run(["-n", namespace, "exec", `deploy/${deployment}`, "--", ...command], options),
    rollout: (namespace, deployment, seconds = 300) => kubectl(["-n", namespace, "rollout", "status", `deployment/${deployment}`, `--timeout=${seconds}s`]),
    /** Poe no containerd do k3s as imagens locais (os pods usam `imagePullPolicy: Never`). */
    importImages: (tags) =>
      new Promise((resolve, reject) => {
        const save = spawn("docker", ["save", ...tags], { stdio: ["ignore", "pipe", "inherit"] });
        const load = spawn("docker", ["exec", "-i", name, "ctr", "-n", "k8s.io", "images", "import", "-"], { stdio: ["pipe", "ignore", "inherit"] });
        save.stdout.pipe(load.stdin);
        load.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`a importacao das imagens saiu com ${code}`))));
      }),
    nodeAddresses: () => kubectl(["get", "nodes", "-o", 'jsonpath={.items[*].status.addresses[?(@.type=="InternalIP")].address}']).split(/\s+/).filter(Boolean),
    /** Uma pasta com um `kubectl` que fala com este cluster, para rodar os scripts de `ops/production` como estao. */
    kubectlShim() {
      const shim = join(rehearsal.folder, "kubectl");
      writeFileSync(shim, `#!/bin/sh\nexec docker exec -i ${name} kubectl "$@"\n`);
      chmodSync(shim, 0o755);
      return rehearsal.folder;
    },
  };

  await until("o no ficar pronto", () => run(["get", "nodes", "-o", 'jsonpath={.items[*].status.conditions[?(@.type=="Ready")].status}']).stdout === "True");
  // O Traefik e instalado por um job do Helm, depois de o no ficar pronto.
  for (const deployment of ["coredns", "local-path-provisioner", ...(traefik ? ["traefik"] : [])]) {
    await until(`o ${deployment} existir`, () => run(["-n", "kube-system", "get", `deployment/${deployment}`]).status === 0);
    cluster.rollout("kube-system", deployment);
  }
  return cluster;
}

/** Abre uma conexao TCP de dentro de um pod com Node: `ABERTA` ou `FECHADA`. */
export function probe(cluster, namespace, deployment, host, port) {
  const script = `const s=require("node:net").connect({host:process.argv[1],port:Number(process.argv[2])});const d=(v)=>{console.log(v);process.exit(0)};s.setTimeout(3000,()=>d("FECHADA"));s.once("connect",()=>d("ABERTA"));s.once("error",()=>d("FECHADA"));`;
  const result = cluster.exec(namespace, deployment, ["node", "-e", script, host, String(port)]);
  return result.status === 0 ? result.stdout.trim() : `ERRO ${result.stderr.trim()}`;
}

/** A sonda ate o estado esperado: a regra leva alguns segundos para valer. */
export async function probeUntil(expected, ...args) {
  let state;
  for (let attempt = 0; attempt < 10; attempt++) {
    state = probe(...args);
    if (state === expected) break;
    await sleep(2000);
  }
  return state;
}

/** Um pod de Node que roda `script`, com rotulo `app: <nome>` e, com porta, um Service do mesmo nome. */
export function nodeWorkload(namespace, name, image, script, { port, env = {} } = {}) {
  const vars = Object.entries(env).map(([key, value]) => `            - {name: ${key}, value: ${JSON.stringify(value)}}`);
  const deployment = `apiVersion: apps/v1
kind: Deployment
metadata: {name: ${name}, namespace: ${namespace}}
spec:
  selector: {matchLabels: {app: ${name}}}
  template:
    metadata: {labels: {app: ${name}}}
    spec:
      automountServiceAccountToken: false
      terminationGracePeriodSeconds: 1
      containers:
        - name: ${name}
          image: ${image}
          imagePullPolicy: Never
          command: ["node", "-e", ${JSON.stringify(script)}]
${vars.length > 0 ? `          env:\n${vars.join("\n")}\n` : ""}`;
  if (!port) return deployment;
  return `${deployment}---
apiVersion: v1
kind: Service
metadata: {name: ${name}, namespace: ${namespace}}
spec:
  selector: {app: ${name}}
  ports: [{port: ${port}, targetPort: ${port}}]
`;
}

export const IDLE = "setInterval(() => {}, 1e9)";
export const listener = (port) => `require("node:net").createServer((s) => s.end()).listen(${port})`;

/** O controle negativo: antes de confiar num bloqueio, prova que o controlador de NetworkPolicy deste cluster bloqueia. */
export async function proveNetworkPolicyEnforced(cluster, image) {
  const namespace = "ensaio-controle";
  cluster.apply(`apiVersion: v1
kind: Namespace
metadata: {name: ${namespace}}
---
${nodeWorkload(namespace, "alvo", image, listener(8080), { port: 8080 })}---
${nodeWorkload(namespace, "origem", image, IDLE)}`);
  for (const deployment of ["alvo", "origem"]) cluster.rollout(namespace, deployment);
  const address = cluster.kubectl(["-n", namespace, "get", "svc", "alvo", "-o", "jsonpath={.spec.clusterIP}"]);
  const before = await probeUntil("ABERTA", cluster, namespace, "origem", address, 8080);
  cluster.apply(`apiVersion: networking.k8s.io/v1
kind: NetworkPolicy
metadata: {name: nega-tudo, namespace: ${namespace}}
spec:
  podSelector: {matchLabels: {app: alvo}}
  policyTypes: [Ingress]
`);
  const after = await probeUntil("FECHADA", cluster, namespace, "origem", address, 8080);
  cluster.kubectl(["delete", "namespace", namespace, "--wait=false"]);
  if (before !== "ABERTA" || after !== "FECHADA") throw new Error(`o controlador de NetworkPolicy nao bloqueou (antes ${before}, depois ${after}): nada aqui provaria um bloqueio`);
  return { before, after };
}
