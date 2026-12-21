import { deriveScreenRootSecret, deriveUserScreenSecret } from "@repo/runtime/screen-token";
import { deriveUserBoxSecret, userBoxId } from "@repo/runtime/user-box";
import { describe, expect, it } from "vitest";
import type { BoxSpec } from "./config";
import { BOX_ID_LABEL, BOX_OWNER_ANNOTATION, type KubeObject, userBoxManifests } from "./manifests";

const MASTER = "m".repeat(40);
const spec: BoxSpec = { namespace: "braid-boxes", image: "braid-agent-box:abc", imagePullPolicy: "Never", storage: "5Gi", memoryLimit: "3Gi", cpuLimit: "2" };
const of = (objects: KubeObject[], kind: string) => objects.find((object) => object.kind === kind) as KubeObject & Record<string, any>;

describe("os objetos do box de um usuario (ADR 0057)", () => {
  it("Secret, volume, Deployment e Service, todos com o nome do box do usuario, no namespace dos boxes", () => {
    const objects = userBoxManifests({ userId: "user-a", masterSecret: MASTER, spec, power: "on" });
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

  it("o Secret leva o dono, o segredo DESTE box e o da tela dele, nunca o segredo mestre nem a raiz da tela", () => {
    const secret = of(userBoxManifests({ userId: "user-a", masterSecret: MASTER, spec, power: "on" }), "Secret");

    const screenRoot = deriveScreenRootSecret(MASTER);
    expect(secret.stringData).toEqual({
      AGENT_BOX_OWNER_USER_ID: "user-a",
      AGENT_BOX_TOKEN_SECRET: deriveUserBoxSecret(MASTER, "user-a"),
      AGENT_BOX_SCREEN_SECRET: deriveUserScreenSecret(screenRoot, "user-a"),
    });
    const all = JSON.stringify(userBoxManifests({ userId: "user-a", masterSecret: MASTER, spec, power: "on" }));
    expect(all).not.toContain(MASTER);
    expect(all).not.toContain(screenRoot);
  });

  it("dois usuarios nao dividem nada: nome, volume, Secret, seletor do Service e segredo sao de cada um", () => {
    const a = userBoxManifests({ userId: "user-a", masterSecret: MASTER, spec, power: "on" });
    const b = userBoxManifests({ userId: "user-b", masterSecret: MASTER, spec, power: "on" });

    const names = (objects: KubeObject[]) => objects.map((object) => object.metadata.name);
    expect(names(a).filter((name) => names(b).includes(name))).toEqual([]);
    expect(of(a, "Service").spec.selector).toEqual({ [BOX_ID_LABEL]: userBoxId("user-a") });
    expect(of(b, "Service").spec.selector).toEqual({ [BOX_ID_LABEL]: userBoxId("user-b") });
    expect(of(a, "Deployment").spec.selector.matchLabels).toEqual({ [BOX_ID_LABEL]: userBoxId("user-a") });
    const claim = (objects: KubeObject[]) => of(objects, "Deployment").spec.template.spec.volumes.find((volume: any) => volume.persistentVolumeClaim).persistentVolumeClaim.claimName;
    expect(claim(a)).toBe(`${userBoxId("user-a")}-workspace`);
    expect(claim(b)).toBe(`${userBoxId("user-b")}-workspace`);
    expect(of(a, "Deployment").spec.template.spec.containers[0].envFrom).toEqual([{ secretRef: { name: userBoxId("user-a") } }]);
    expect(of(a, "Secret").stringData.AGENT_BOX_TOKEN_SECRET).not.toBe(of(b, "Secret").stringData.AGENT_BOX_TOKEN_SECRET);
  });

  it("o pod do box nao fala com o Kubernetes, nao ve os outros servicos, nao e root e so grava nos volumes dele", () => {
    const pod = of(userBoxManifests({ userId: "user-a", masterSecret: MASTER, spec, power: "on" }), "Deployment").spec.template.spec;
    const container = pod.containers[0];

    expect(pod.automountServiceAccountToken).toBe(false);
    expect(pod.enableServiceLinks).toBe(false);
    expect(pod.securityContext.runAsNonRoot).toBe(true);
    expect(container.securityContext).toMatchObject({ runAsNonRoot: true, allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ["ALL"] } });
    expect(container.env).toEqual([{ name: "AGENT_BOX_MODE", value: "container" }]);
    expect(container.image).toBe("braid-agent-box:abc");
    expect(pod.volumes.some((volume: any) => volume.hostPath)).toBe(false);
  });

  it("a pasta pessoal fica no volume da pessoa: nada montado por cima dela, e so /tmp e /dev/shm sao passageiros (ADR 0065)", () => {
    const pod = of(userBoxManifests({ userId: "user-a", masterSecret: MASTER, spec, power: "on" }), "Deployment").spec.template.spec;

    expect(pod.containers[0].volumeMounts.map((mount: any) => mount.mountPath).sort()).toEqual(["/dev/shm", "/tmp", "/workspace"]);
    expect(pod.volumes.map((volume: any) => volume.name).sort()).toEqual(["shm", "tmp", "workspace"]);
  });

  it("pede a memoria que cobre a tela parada, e o limite vem da configuracao", () => {
    const resources = of(userBoxManifests({ userId: "user-a", masterSecret: MASTER, spec: { ...spec, memoryLimit: "2Gi" }, power: "on" }), "Deployment").spec.template.spec.containers[0].resources;

    expect(resources.requests.memory).toBe("768Mi");
    expect(resources.limits.memory).toBe("2Gi");
  });

  it("a partida nao espera pela sonda: quem acorda o computador fica sabendo em segundos que ele ficou pronto (ADR 0064)", () => {
    const container = of(userBoxManifests({ userId: "user-a", masterSecret: MASTER, spec, power: "on" }), "Deployment").spec.template.spec.containers[0];

    expect(container.startupProbe).toMatchObject({ periodSeconds: 1, failureThreshold: 300 });
    expect(container.readinessProbe.periodSeconds).toBeLessThanOrEqual(2);
  });

  it("um id hostil nao vira outro nome, outro namespace nem outro caminho", () => {
    for (const hostile of ["../user-b", "user-a/other", "UPPER", "a".repeat(128)]) {
      for (const object of userBoxManifests({ userId: hostile, masterSecret: MASTER, spec, power: "on" })) {
        expect(object.metadata.namespace).toBe("braid-boxes");
        expect(object.metadata.name).toMatch(/^box-[0-9a-f]{24}(-workspace)?$/);
      }
    }
  });

  it("o box le as chaves publicas do auth pelo endereco configurado, e nada dele e segredo (ADR 0061)", () => {
    const url = "https://auth.example.com/.well-known/jwks.json";
    const objects = userBoxManifests({ userId: "user-a", masterSecret: MASTER, spec: { ...spec, authJwksUrl: url }, power: "on" });

    expect(of(objects, "Deployment").spec.template.spec.containers[0].env).toContainEqual({ name: "AGENT_BOX_AUTH_JWKS_URL", value: url });
    expect(Object.keys(of(objects, "Secret").stringData)).toEqual(["AGENT_BOX_OWNER_USER_ID", "AGENT_BOX_TOKEN_SECRET", "AGENT_BOX_SCREEN_SECRET"]);
  });

  it("o box pausado fica sem pod, mas com o mesmo volume e o mesmo Secret", () => {
    const running = userBoxManifests({ userId: "user-a", masterSecret: MASTER, spec, power: "on" });
    const paused = userBoxManifests({ userId: "user-a", masterSecret: MASTER, spec, power: "off" });

    expect(of(running, "Deployment").spec.replicas).toBe(1);
    expect(of(paused, "Deployment").spec.replicas).toBe(0);
    expect(of(paused, "PersistentVolumeClaim")).toEqual(of(running, "PersistentVolumeClaim"));
    expect(of(paused, "Secret")).toEqual(of(running, "Secret"));
  });
});
