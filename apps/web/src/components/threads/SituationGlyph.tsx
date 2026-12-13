import { Circle, CircleCheck, Clock, Eye, type LucideIcon } from "lucide-react";
import type { SituationChoice } from "@/lib/threads/thread-groups";

const ICONS: Record<SituationChoice, LucideIcon> = { awaiting_review: Eye, reserved: Clock, finished: CircleCheck, none: Circle };

/** O glifo de cada escolha da situacao da thread (ADR 0045): o seletor do detalhe e o icone da linha da lista desenham o mesmo. */
export function SituationGlyph({ choice, size }: { choice: SituationChoice; size: number }) {
  const Icon = ICONS[choice];
  return <Icon size={size} aria-hidden />;
}
