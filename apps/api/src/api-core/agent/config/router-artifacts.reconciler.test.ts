import { describe, expect, it } from "vitest";
import { Artifact } from "@repo/domain";
import { routerArtifacts } from "@repo/routing";
import { RouterArtifactsReconciler } from "./router-artifacts.reconciler";

function setup(owner: string | null = "owner", specs = routerArtifacts) {
  const stored: Artifact[] = [];
  const artifacts = {
    async save(artifact: Artifact) { stored.push(artifact); return artifact; },
    async update(artifact: Artifact) { stored.splice(stored.findIndex((item) => item.id === artifact.id), 1, artifact); },
    async listByUserId(userId: string) { return stored.filter((artifact) => artifact.userId === userId); },
  };
  return { stored, reconciler: new RouterArtifactsReconciler(artifacts, () => (owner ? [owner] : []), specs) };
}

describe("routerArtifacts", () => {
  it("writes the one router artifact with its labels and system text", () => {
    const specs = routerArtifacts();
    expect(specs.map((spec) => spec.name)).toEqual(["Roteador · Despacho"]);
    expect(specs[0]?.body).toContain("sensitive_data");
    for (const destination of ["query", "write", "config"]) expect(specs[0]?.body).toContain(`destino \`${destination}\``);
    expect(specs[0]?.body).toContain("- **internet+codigo**:");
  });
});

describe("RouterArtifactsReconciler", () => {
  it("creates router artifacts owned by the owner, once", async () => {
    const { reconciler, stored } = setup();
    await reconciler.sync();
    await reconciler.sync();
    expect(stored.map((artifact) => [artifact.type, artifact.userId])).toEqual([["router", "owner"]]);
    expect(stored[0]?.tags).toEqual(["router", "roteador", "despacho"]);
  });

  it("rewrites the text when the config changed", async () => {
    let body = "um";
    const spec = () => [{ name: "JEV · X", body, tags: ["jev"] }];
    const { reconciler, stored } = setup("owner", spec);
    await reconciler.sync();
    body = "dois";
    await reconciler.sync();
    expect(stored).toHaveLength(1);
    expect(stored[0]?.data).toEqual({ body: "dois" });
  });

  it("rewrites the artifact the owner already has under the earlier name, without deleting or duplicating it", async () => {
    const earlier = Artifact.create({ userId: "owner", type: "router", name: "Bonsai · Despacho", data: { body: "o Bonsai" }, tags: ["router", "bonsai", "despacho"] });
    const jev = Artifact.create({ userId: "owner", type: "router", name: "JEV · Despacho", data: { body: "o JEV" }, tags: ["router", "jev"] });
    const { reconciler, stored } = setup();
    stored.push(earlier, jev);

    await reconciler.sync();
    await reconciler.sync();

    expect(stored.map((artifact) => [artifact.id, artifact.name])).toEqual([
      [earlier.id, "Roteador · Despacho"],
      [jev.id, "JEV · Despacho"],
    ]);
    expect(stored[0]?.data).toEqual({ body: routerArtifacts()[0]?.body });
    expect(stored[0]?.tags).toEqual(["router", "roteador", "despacho"]);
    expect(stored[1]?.data).toEqual({ body: "o JEV" });
  });

  it("does nothing while no admin is known", async () => {
    const { reconciler, stored } = setup(null);
    await reconciler.sync();
    expect(stored).toHaveLength(0);
  });
});
