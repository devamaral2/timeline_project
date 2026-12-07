import type { Metadata } from "next";
import { AgendaCardPrototype, type AgendaCardVariant } from "./prototype";
import { PrototypeSwitcher, type PrototypeVariant } from "./switcher";

export const metadata: Metadata = {
  title: "Card da agenda — opções · Mockup",
  description: "Estudo visual de opções para o card da agenda, com dados ilustrativos.",
  robots: { index: false, follow: false },
};

const VARIANTS: PrototypeVariant[] = [
  { key: "atual", label: "Atual — livro-razão" },
  { key: "espinha", label: "A · Espinha do tempo" },
  { key: "blocos", label: "B · Blocos do dia" },
  { key: "cartoes", label: "C · Cartões de status" },
  { key: "densa", label: "D · Densa" },
];

export default async function AgendaCardMockup({
  searchParams,
}: {
  searchParams: Promise<{ variant?: string }>;
}) {
  const { variant } = await searchParams;
  const current = VARIANTS.some((entry) => entry.key === variant) ? (variant as AgendaCardVariant) : "atual";

  return (
    <>
      <AgendaCardPrototype variant={current} />
      {process.env.NODE_ENV !== "production" ? (
        <PrototypeSwitcher variants={VARIANTS} current={current} />
      ) : null}
    </>
  );
}
