import type { ArtifactType } from "@repo/contracts";
import { TypeCapsule } from "@/components/ui/type-capsule";
import { artifactTypeHue, artifactTypeName, artifactVisualType } from "@/lib/artifacts/artifact-model";
import { TypeGlyph } from "./NoteSheet";

/**
 * A cápsula do tipo de artefato: o desenho do tipo dentro do quadrado de 20 na
 * cor do tipo.
 */
export function ArtifactTypeCapsule({ type }: { type: string }) {
  const visual = artifactVisualType(type as ArtifactType);
  return (
    <TypeCapsule hue={artifactTypeHue(type)} label={artifactTypeName(type)}>
      <TypeGlyph type={visual} />
    </TypeCapsule>
  );
}
