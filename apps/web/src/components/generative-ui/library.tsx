"use client";

import "./devtools-off";
import { type ComponentRenderer, createLibrary, defineComponent, useIsStreaming, useTriggerAction } from "@openuidev/react-lang";
import type { ViewBlock } from "@repo/contracts";
import { type ComponentName, components, type PropsOf, ROOT_COMPONENT } from "@repo/generative-ui";
import { ArrowUpRight } from "lucide-react";
import { createContext, useContext } from "react";
import type { z } from "zod/v4";
import artifactStyles from "@/components/artifact-view/artifact-view.module.css";
import { ViewBlocks, ViewSection } from "@/components/artifact-view/ArtifactViewBlocks";
import { GeneratedForm } from "./form";
import { fieldsOf } from "./form-model";
import styles from "./generative-ui.module.css";
import { childrenProps, listOf, textOf, toneOf, webUrl } from "./values";
import { meterBlock, partsBlock, plotBlock, statsBlock, tableBlock } from "./view-blocks";

/** Se a tela ainda pode mandar mensagem: uma resposta antiga, ou lida fora da conversa, fica so para ver. */
export const CanSendContext = createContext(false);

/** Manda uma mensagem como se a pessoa a tivesse escrito; `undefined` quando a tela esta parada. */
function useSend(): ((text: string) => void) | undefined {
  const trigger = useTriggerAction();
  const streaming = useIsStreaming();
  return useContext(CanSendContext) && !streaming ? (text) => void trigger(text) : undefined;
}

const Nothing: ComponentRenderer<unknown> = () => null;

/** Um componente que e um bloco de artefato; o que ainda nao da para desenhar fica de fora. */
const asBlock = <P,>(toBlock: (props: P) => ViewBlock | null): ComponentRenderer<P> => ({ props }) => {
  const block = toBlock(props);
  return block ? <ViewBlocks blocks={[block]} /> : null;
};

const Schedule: ComponentRenderer<PropsOf<"Schedule">> = ({ props }) => (
  <ol className={styles.schedule}>
    {childrenProps<PropsOf<"ScheduleItem">>(props.items).map((item, index) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade de um horario gerado.
      <li key={index} data-kind={textOf(item.kind) || undefined}>
        <time>{textOf(item.time)}</time>
        <span className={styles.scheduleText}>
          <span>{textOf(item.title)}</span>
          {textOf(item.detail) ? <small>{textOf(item.detail)}</small> : null}
        </span>
      </li>
    ))}
  </ol>
);

const Options: ComponentRenderer<PropsOf<"Options">> = ({ props }) => {
  const send = useSend();
  return (
    <ul className={styles.options}>
      {childrenProps<PropsOf<"Option">>(props.options).map((option, index) => {
        const title = textOf(option.title);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade de um caminho gerado.
          <li key={index}>
            <div className={styles.optionText}>
              <strong>{title}</strong>
              <p>{textOf(option.detail)}</p>
              {listOf(option.points).length > 0 ? (
                // biome-ignore lint/suspicious/noArrayIndexKey: idem.
                <ul>{listOf(option.points).map((point, pointIndex) => <li key={pointIndex}>{textOf(point)}</li>)}</ul>
              ) : null}
            </div>
            <button type="button" className={styles.secondary} disabled={!send} aria-label={`Escolher ${title}`} onClick={() => send?.(textOf(option.send) || title)}>Escolher</button>
          </li>
        );
      })}
    </ul>
  );
};

const Buttons: ComponentRenderer<PropsOf<"Buttons">> = ({ props }) => {
  const send = useSend();
  return (
    <div className={styles.buttons}>
      {childrenProps<PropsOf<"Button">>(props.buttons).map((button, index) => {
        const label = textOf(button.label);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: a posicao e a identidade de um botao gerado.
          <button key={index} type="button" className={button.variant === "primary" ? styles.primary : styles.secondary} disabled={!send} onClick={() => send?.(textOf(button.send) || label)}>
            {label}
          </button>
        );
      })}
    </div>
  );
};

const Link: ComponentRenderer<PropsOf<"Link">> = ({ props }) => {
  const href = webUrl(props.url);
  if (!href) return <p>{textOf(props.label)}</p>;
  return (
    <a className={styles.link} href={href} target="_blank" rel="noopener noreferrer">
      {textOf(props.label) || href}
      <ArrowUpRight aria-hidden />
    </a>
  );
};

const Form: ComponentRenderer<PropsOf<"Form">> = ({ props }) => (
  <GeneratedForm intent={textOf(props.intent)} fields={fieldsOf(props.fields)} submit={textOf(props.submit) || "Enviar"} onSend={useSend()} />
);

/**
 * O desenho de cada nome do vocabulario. O tipo exige todos: um componente novo em `@repo/generative-ui` nao compila aqui
 * ate ganhar o desenho dele. Os que so existem dentro de outro (`Stat`, `Slice`, os campos) sao desenhados pelo pai.
 */
const renderers: { [N in ComponentName]: ComponentRenderer<PropsOf<N>> } = {
  Panel: ({ props, renderNode }) => <div className={`${artifactStyles.scope} ${styles.panel}`}>{renderNode(props.children)}</div>,
  Section: ({ props, renderNode }) => <ViewSection style="rule" title={textOf(props.title)}>{renderNode(props.children)}</ViewSection>,
  Text: ({ props }) => <p>{textOf(props.text)}</p>,
  Note: ({ props }) => <p className={styles.note} data-tone={toneOf(props.tone)}>{textOf(props.text)}</p>,
  Stats: asBlock(statsBlock),
  Stat: Nothing,
  BarChart: asBlock((props) => plotBlock("bars", props)),
  LineChart: asBlock((props) => plotBlock("line", props)),
  Breakdown: asBlock(partsBlock),
  Slice: Nothing,
  Meter: asBlock(meterBlock),
  Schedule,
  ScheduleItem: Nothing,
  Table: asBlock(tableBlock),
  Options,
  Option: Nothing,
  Buttons,
  Button: Nothing,
  Link,
  Form,
  TextField: Nothing,
  NumberField: Nothing,
  ChoiceField: Nothing,
  DateField: Nothing,
};

export const library = createLibrary({
  root: ROOT_COMPONENT,
  components: (Object.keys(components) as ComponentName[]).map((name) =>
    // Aqui o nome e um qualquer: o par nome e desenho ja foi conferido pelo tipo de `renderers`.
    defineComponent({ name, description: components[name].description, props: components[name].props as z.ZodObject, component: renderers[name] as ComponentRenderer<unknown> }),
  ),
});
