import { HermesBot } from "@/components/ui/hermes-bot";
import { ProviderMark, providerNames } from "./provider-marks";

/**
 * A conversa com o Hermes: o Hermes roda pelo OpenRouter, então a marca é a dele, e o robô em contorno (o mesmo desenho
 * do botão do chat) fica ao lado, para se ver de longe que a conversa é com o Hermes. É o único lugar que desenha o par:
 * a linha da lista e as Informações do detalhe o usam, cada uma com o tamanho e a posição que as suas classes dão.
 *
 * `named`: a marca do OpenRouter tem nome acessível próprio ("OpenRouter") e o robô se chama "Hermes", como na linha da
 * lista, onde nada mais diz quem responde. Sem `named`, o nome do provedor já está escrito ao lado (o detalhe), a marca
 * fica só como desenho e o robô diz "Conversa com o Hermes".
 */
export function HermesChatMarks({ providerClassName, botClassName, named = false }: { providerClassName?: string; botClassName?: string; named?: boolean }) {
  return (
    <>
      {named ? (
        <span className={providerClassName} role="img" aria-label={providerNames.openrouter}>
          <ProviderMark provider="openrouter" />
        </span>
      ) : (
        <ProviderMark provider="openrouter" aria-hidden />
      )}
      <span className={botClassName} role="img" aria-label={named ? "Hermes" : "Conversa com o Hermes"}>
        <HermesBot plain />
      </span>
    </>
  );
}
