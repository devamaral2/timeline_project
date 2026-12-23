import { userBoxId } from "@repo/runtime/user-box";
import { describe, expect, it } from "vitest";
import type { BoxSpec } from "./config";
import { BOX_ID_LABEL, BOX_OWNER_ANNOTATION, type KubeObject, userBoxManifests } from "./manifests";

const spec: BoxSpec = { namespace: "braid-boxes", image: "braid-agent-box:abc", imagePullPolicy: "Never", storage: "5Gi", memoryLimit: "3Gi", cpuLimit: "2", egressProxy: "http://10.43.0.200:3128" };
const of = (objects: KubeObject[], kind: string) => objects.find((object) => object.kind === kind) as KubeObject & Record<string, any>;

describe("os objetos do box de um usuario (ADR 0057)", () => {
  it("Secret, volume, Deployment e Service, todos com o nome do box do usuario, no namespace dos boxes", () => {
    const objects = userBoxManifests({ userId: "user-a", spec, power: "on" });
    const name = userBoxId("user-a");

    expect(objects.map((object) => `${object.kind}/${object.metadata.name}`)).toEqual([
      `Secret/${name}`,
      `PersistentVolumeClaim/${name}-workspace`,
      `Deployment/${name}`,
      `Service/${name}`,
    ]);
    for (const object of objects) {
      expect(object.metadata.namespace).toBe("braid-boxes");
      expect(object.metadata.annotations?.[BOX_OWNER_ANNOTATION]).toBe("user-a");
    }
  });

  it("o Secret leva so o dono do box: nenhum segredo combinado para o token nem para a tela", () => {
    const secret = of(userBoxManifests({ userId: "user-a", spec, power: "on" }), "Secret");

    expect(secret.stringData).toEqual({ AGENT_BOX_OWNER_USER_ID: "user-a" });
    // O mesmo apply do controlador apaga dos Secrets antigos o que saiu do manifesto (server-side apply com o mesmo fieldManager).
    expect(JSON.stringify(secret.stringData)).not.toMatch(/SECRET/);
  });

  it("dois usuarios nao dividem nada: nome, volume, Secret, seletor do Service e segredo sao de cada um", () => {
    const a = userBoxManifests({ userId: "user-a", spec, power: "on" });
    const b = userBoxManifests({ userId: "user-b", spec, power: "on" });

    const names = (objects: KubeObject[]) => objects.map((object) => object.metadata.name);
    expect(names(a).filter((name) => names(b).includes(name))).toEqual([]);
    expect(of(a, "Service").spec.selector).toEqual({ [BOX_ID_LABEL]: userBoxId("user-a") });
    expect(of(b, "Service").spec.selector).toEqual({ [BOX_ID_LABEL]: userBoxId("user-b") });
    expect(of(a, "Deployment").spec.selector.matchLabels).toEqual({ [BOX_ID_LABEL]: userBoxId("user-a") });
    const claim = (objects: KubeObject[]) => of(objects, "Deployment").spec.template.spec.volumes.find((volume: any) => volume.persistentVolumeClaim).persistentVolumeClaim.claimName;
    expect(claim(a)).toBe(`${userBoxId("user-a")}-workspace`);
    expect(claim(b)).toBe(`${userBoxId("user-b")}-workspace`);
    expect(of(a, "Deployment").spec.template.spec.containers[0].envFrom).toEqual([{ secretRef: { name: userBoxId("user-a") } }]);
    expect(of(a, "Secret").metadata.name).not.toBe(of(b, "Secret").metadata.name);
  });

  it("o pod do box nao fala com o Kubernetes, nao ve os outros servicos, nao e root e so grava nos volumes dele", () => {
    const pod = of(userBoxManifests({ userId: "user-a", spec, power: "on" }), "Deployment").spec.template.spec;
    const container = pod.containers[0];

    expect(pod.automountServiceAccountToken).toBe(false);
    expect(pod.enableServiceLinks).toBe(false);
    expect(pod.securityContext.runAsNonRoot).toBe(true);
    expect(container.securityContext).toMatchObject({ runAsNonRoot: true, allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ["ALL"] } });
    expect(container.env.map((entry: any) => entry.name)).toEqual(["AGENT_BOX_MODE", "AGENT_BOX_EGRESS_PROXY", "HTTPS_PROXY", "NO_PROXY", "NODE_USE_ENV_PROXY"]);
    expect(container.image).toBe("braid-agent-box:abc");
    expect(pod.volumes.some((volume: any) => volume.hostPath)).toBe(false);
  });

  it("a pasta pessoal fica no volume da pessoa: nada montado por cima dela, e so /tmp e /dev/shm sao passageiros (ADR 0065)", () => {
    const pod = of(userBoxManifests({ userId: "user-a", spec, power: "on" }), "Deployment").spec.template.spec;

    expect(pod.containers[0].volumeMounts.map((mount: any) => mount.mountPath).sort()).toEqual(["/dev/shm", "/tmp", "/workspace"]);
    expect(pod.volumes.map((volume: any) => volume.name).sort()).toEqual(["shm", "tmp", "workspace"]);
  });

  it("pede a memoria que cobre a tela parada, e o limite vem da configuracao", () => {
    const resources = of(userBoxManifests({ userId: "user-a", spec: { ...spec, memoryLimit: "2Gi" }, power: "on" }), "Deployment").spec.template.spec.containers[0].resources;

    expect(resources.requests.memory).toBe("768Mi");
    expect(resources.limits.memory).toBe("2Gi");
  });

  it("tem teto de disco temporario, maior do que o /tmp dele: o uso do emptyDir conta no limite do pod (ADR 0086)", () => {
    const pod = of(userBoxManifests({ userId: "user-a", spec, power: "on" }), "Deployment").spec.template.spec;
    const resources = pod.containers[0].resources;
    const gibibytes = (quantity: string) => Number(quantity.match(/^(\d+)Gi$/)?.[1]);

    const tmp = pod.volumes.find((volume: { name: string }) => volume.name === "tmp");
    expect(gibibytes(resources.limits["ephemeral-storage"])).toBeGreaterThan(gibibytes(tmp.emptyDir.sizeLimit));
    // Explicito: sem o pedido, ele viraria o limite, e o no teria de reservar o disco inteiro de cada computador.
    expect(resources.requests["ephemeral-storage"]).toBe("256Mi");
  });

  it("a partida nao espera pela sonda: quem acorda o computador fica sabendo em segundos que ele ficou pronto (ADR 0064)", () => {
    const container = of(userBoxManifests({ userId: "user-a", spec, power: "on" }), "Deployment").spec.template.spec.containers[0];

    expect(container.startupProbe).toMatchObject({ periodSeconds: 1, failureThreshold: 300 });
    expect(container.readinessProbe.periodSeconds).toBeLessThanOrEqual(2);
  });

  it("o box sai so pelo proxy, por endereco, e nao consulta nome nenhum: um nome consultado tambem e uma saida (ADR 0084)", () => {
    const pod = of(userBoxManifests({ userId: "user-a", spec, power: "on" }), "Deployment").spec.template.spec;

    expect(pod.dnsPolicy).toBe("None");
    expect(pod.dnsConfig).toEqual({ nameservers: ["127.0.0.1"] });
    expect(pod.containers[0].env).toContainEqual({ name: "AGENT_BOX_EGRESS_PROXY", value: "http://10.43.0.200:3128" });
    // O proprio processo do box (o JWKS do auth) sai pelo mesmo proxy.
    expect(pod.containers[0].env).toContainEqual({ name: "HTTPS_PROXY", value: "http://10.43.0.200:3128" });
    expect(pod.containers[0].env).toContainEqual({ name: "NODE_USE_ENV_PROXY", value: "1" });
    expect(pod.containers[0].env).toContainEqual({ name: "NO_PROXY", value: "localhost,127.0.0.1,::1" });
  });

  it("um id hostil nao vira outro nome, outro namespace nem outro caminho", () => {
    for (const hostile of ["../user-b", "user-a/other", "UPPER", "a".repeat(128)]) {
      for (const object of userBoxManifests({ userId: hostile, spec, power: "on" })) {
        expect(object.metadata.namespace).toBe("braid-boxes");
        expect(object.metadata.name).toMatch(/^box-[0-9a-f]{24}(-workspace)?$/);
      }
    }
  });

  it("o box le as chaves publicas do auth pelo endereco configurado, e nada dele e segredo (ADR 0061)", () => {
    const url = "https://auth.example.com/.well-known/jwks.json";
    const objects = userBoxManifests({ userId: "user-a", spec: { ...spec, authJwksUrl: url }, power: "on" });

    expect(of(objects, "Deployment").spec.template.spec.containers[0].env).toContainEqual({ name: "AGENT_BOX_AUTH_JWKS_URL", value: url });
    expect(Object.keys(of(objects, "Secret").stringData)).toEqual(["AGENT_BOX_OWNER_USER_ID"]);
  });

  it("o box pausado fica sem pod, mas com o mesmo volume e o mesmo Secret", () => {
    const running = userBoxManifests({ userId: "user-a", spec, power: "on" });
    const paused = userBoxManifests({ userId: "user-a", spec, power: "off" });

    expect(of(running, "Deployment").spec.replicas).toBe(1);
    expect(of(paused, "Deployment").spec.replicas).toBe(0);
    expect(of(paused, "PersistentVolumeClaim")).toEqual(of(running, "PersistentVolumeClaim"));
    expect(of(paused, "Secret")).toEqual(of(running, "Secret"));
  });
});
