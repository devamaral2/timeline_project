import { HermesBot } from "@/components/ui/hermes-bot";
import { ProviderMark, providerNames } from "./provider-marks";

/**
 * A linha da lista de uma conversa com o Hermes: o Hermes roda pelo OpenRouter, então a marca é a dele, e o robô em
 * contorno (o mesmo desenho do botão do chat) fica ao lado, para se ver de longe que a conversa é com o Hermes. Cada marca
 * tem nome acessível próprio, porque nada mais na linha diz quem responde. O detalhe não leva o robô.
 */
export function HermesChatMarks({ providerClassName, botClassName }: { providerClassName?: string; botClassName?: string }) {
  return (
    <>
      <span className={providerClassName} role="img" aria-label={providerNames.openrouter}>
        <ProviderMark provider="openrouter" />
      </span>
      <span className={botClassName} role="img" aria-label="Hermes">
        <HermesBot plain />
      </span>
    </>
  );
}
