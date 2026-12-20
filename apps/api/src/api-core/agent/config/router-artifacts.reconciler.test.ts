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
  return { stored, reconciler: new RouterArtifactsReconciler(artifacts, () => owner ?? undefined, specs) };
}

describe("routerArtifacts", () => {
  it("writes the one Bonsai artifact with its labels and system text", () => {
    const specs = routerArtifacts();
    expect(specs.map((spec) => spec.name)).toEqual(["Bonsai · Despacho"]);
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
    expect(stored[0]?.tags).toEqual(["router", "bonsai", "despacho"]);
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

  it("does nothing without an owner", async () => {
    const { reconciler, stored } = setup(null);
    await reconciler.sync();
    expect(stored).toHaveLength(0);
  });
});
