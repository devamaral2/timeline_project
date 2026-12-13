import { AudioLines, Bookmark, Bot, Clock, FileText, MessageSquare, Monitor, Pencil, Rocket, Utensils, type LucideIcon } from "lucide-react";
import { type RunKindIcon, runKindMeta } from "@/lib/agent-runs/run-kinds";

const ICONS: Record<RunKindIcon, LucideIcon> = {
  chat: MessageSquare,
  agent: Bot,
  deploy: Rocket,
  scheduled: Clock,
  audio: AudioLines,
  bookmark: Bookmark,
  desktop: Monitor,
  edit: Pencil,
  food: Utensils,
  file: FileText,
};

/** O ícone do tipo da execução (conversa, agente, deploy, agendada...). Decorativo: o nome do tipo vem escrito ao lado. */
export function RunKindMark({ kind, size = 14 }: { kind: string; size?: number }) {
  const Icon = ICONS[runKindMeta(kind).icon];
  return <Icon width={size} height={size} strokeWidth={1.9} aria-hidden />;
}
