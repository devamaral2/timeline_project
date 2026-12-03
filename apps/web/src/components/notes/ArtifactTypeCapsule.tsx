import { TypeCapsule } from "@/components/ui/type-capsule";
import { artifactTypeHue, artifactTypeName, artifactVisualType } from "@/lib/artifacts/artifact-model";
import { TypeGlyph } from "./NoteSheet";

/**
 * A cápsula do tipo de artefato: o desenho do tipo dentro do quadrado de 20 na
 * cor do tipo. É a mesma cápsula das tarefas de agente; o que muda é o mapa de
 * cor e o desenho.
 */
export function ArtifactTypeCapsule({ type }: { type: string }) {
  return (
    <TypeCapsule hue={artifactTypeHue(type)} label={artifactTypeName(type)}>
      <TypeGlyph type={artifactVisualType(type)} />
    </TypeCapsule>
  );
}
