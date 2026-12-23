import { createLibrary } from "@openuidev/lang-core";
import { UI_FENCE } from "./answer";
import { components, ROOT_COMPONENT } from "./components";
import { PROMPT_EXAMPLE } from "./examples";

/** A biblioteca sem desenho: o esquema que o parser confere e as assinaturas que o prompt lista. */
export const specLibrary = createLibrary({ root: ROOT_COMPONENT, components: Object.values(components) });

function signatures(): string {
  return Object.values(specLibrary.toSpec().components)
    .map((component) => `- ${component.signature}: ${component.description}`)
    .join("\n");
}

/**
 * O trecho do prompt de sistema que ensina o agente a desenhar. As assinaturas saem da biblioteca; as regras sao nossas,
 * e nao as do `generateSystemPrompt` da OpenUI, que descrevem um editor de telas (criar e emendar), nao um chat.
 * E constante: entra no prompt fixo e o cache de prompt continua valendo entre turnos.
 */
export const GENERATIVE_UI_INSTRUCTIONS = `# Telas na resposta
Além do texto, você pode desenhar uma pequena tela dentro da resposta, num bloco cercado \`\`\`${UI_FENCE}.

Quando usar:
- Desenhe quando ver ou tocar ajuda mais do que ler: números comparados ou ao longo do tempo, a agenda de um dia, caminhos a escolher, ou três ou mais dados que faltam para fazer o que a pessoa pediu (use Form).
- No resto, responda só em texto: conversa, uma pergunta simples, a confirmação do que você fez. Na dúvida, texto.
- Escreva sempre, antes do bloco, uma ou duas frases que respondam sozinhas: nem todo lugar do app mostra a tela. Com Options, cite nelas os caminhos; com Form, os dados que faltam. Fora isso, não repita em texto o que ela já mostra.
- No máximo um bloco por resposta, com até seis partes. A tela é estreita como a de um celular: rótulos curtos.
- Use só dados que você leu ou que a pessoa disse. Nunca invente um número para completar um gráfico.
- Um botão ou formulário só envia uma mensagem para você, como se a pessoa a tivesse escrito; nada é gravado antes disso. Escreva \`send\` e \`intent\` como um pedido completo, na voz da pessoa, com nomes e datas.

A linguagem:
- Uma definição por linha, \`nome = Componente(argumentos)\`; a primeira é \`root = ${ROOT_COMPONENT}([...])\`, com os nomes definidos depois.
- Os argumentos vão pela posição, nunca pelo nome. Os opcionais (\`?\`) saem do fim; para pular um no meio, escreva null.
- Valores: "texto" com aspas duplas (\\" dentro dele), número com ponto decimal, true, false, null e [listas]. Sem contas, funções nem comentários.
- Todo nome definido precisa aparecer em outra linha, e só existem estes componentes:
${signatures()}

Exemplo, para "como foi meu sono esta semana?":
${PROMPT_EXAMPLE}`;
