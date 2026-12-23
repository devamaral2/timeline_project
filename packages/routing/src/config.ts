/**
 * Os parametros da roteadora (o JEV de entrada, ADR 0020) e as perguntas que ela responde. Uma pergunta de sim ou nao
 * por destino; um unico `yes` certo escolhe o destino, e tudo o mais vai ao agente geral (o destino de fallback, ADR 0018).
 * O texto das perguntas foi medido no pipeline antigo da API (apagado na S28);
 * as perguntas de agendamento e da propria conversa (`schedule`, `conversation_project`, `conversation_review`)
 * nao sao perguntadas aqui: esses pedidos caem no destino `agent`, sem `yes` certo em nenhuma das tres.
 */

export const QUESTION_NAMES = ["query", "write", "config"] as const;
export type QuestionName = (typeof QUESTION_NAMES)[number];

export interface ChoiceQuestion {
  instructions: string;
  criteria: { yes: string; no: string };
}

export const ROUTING_CONFIG = {
  /** O orcamento da chamada ao modelo, repetidas incluidas. */
  timeoutMs: 8000,
  /**
   * A certeza minima de um `yes`: a confianca (`2p - 1` numa pergunta de sim ou nao) e a probabilidade da escolha tem de
   * passar dela, estritamente. 0,7 pede probabilidade acima de 0,85.
   */
  minCertainty: 0.7,
  questions: {
    query: {
      instructions:
        "O usuário quer APENAS consultar dados que já estão registrados no banco de dados do app (tarefas, agenda, refeições, treinos, sono, séries, anotações e os projetos delas)? Responda 'yes' só quando o pedido é uma pergunta ou um pedido de ver, listar, contar ou resumir o que já está registrado ('o que tenho amanhã?', 'quanto treinei esta semana?', 'o que falta fazer?', 'quantas calorias comi hoje?', 'mostra minhas anotações', 'eu paguei o aluguel?', 'me mostre todas as tarefas do projeto Casa que não estão finalizadas'), inclusive perguntar o que está agendado, a que horas algo roda e se já rodou ('que horas roda o aviso de contas?'). Responda 'no' para afirmações e relatos, que registram algo ('amanhã tenho dentista às 9h', 'corri 5km'), para o que altera algo (inclusive pôr esta conversa num projeto ou mandá-la para revisão), para o que mistura consulta com registro ('o que comi ontem? registra igual hoje'), para o que o assistente deve fazer ou mandar depois, num dia e hora ou numa rotina, mesmo que seja ver ou resumir o que está registrado ('amanhã às 6h me passa a minha agenda', 'toda segunda me resume as tarefas atrasadas'), para análise com sugestões, conselho, pesquisa fora do app e conversa, e para a configuração do app.",
      criteria: {
        yes: "Só quer consultar ou resumir dados já registrados no app.",
        no: "Quer outra coisa, ou mais do que consultar.",
      },
    },
    write: {
      instructions:
        "O usuário quer APENAS criar ou atualizar entidades do banco de dados do app (tarefas e eventos da agenda, refeições, treinos, sono, séries recorrentes e anotações, cada um dentro de um projeto)? Um evento ou um compromisso é uma tarefa da agenda do próprio app: pedir para criar, marcar, mudar ou cancelar um evento é o mesmo que fazer isso com uma tarefa. Dizer em que projeto o registro fica não muda a resposta, seja o registro novo ou já existente. Responda 'yes' para relatos de atividades feitas, em andamento ou planejadas ('almocei', 'comi 200g de macarrão', 'vou caminhar agora', 'dormi às 23h', 'vou no mercado depois do trabalho'), compromissos e horários que a pessoa conta ('amanhã tenho dentista às 9h', 'reunião com a Ana amanhã às 15h', 'tenho prova na sexta'), intenções e coisas a fazer ('quero estudar hoje', 'preciso pagar o aluguel', 'me lembra de tomar água às 15h'), pedidos de criar tarefa, evento, lembrete, rotina ou anotação ('crie uma tarefa de corrida', 'marca um evento de ensaio', 'anota: ideia de app', 'corrida toda segunda às 7h'), com ou sem projeto, em qualquer ordem das palavras ('reunião de pais no projeto Escola', 'vou estudar agora, põe no projeto Faculdade', 'cria um evento de faxina no projeto Casa') e registros num tipo de artefato que a pessoa já criou ('registra minha escalada de hoje: 3 vias, a maior 7a') e alterações no que já está registrado: mudar horário ou nome, concluir, cancelar, trocar o projeto de uma tarefa ou de um evento ('passa o ensaio para o projeto Banda'), acrescentar um item ou uma subtarefa ('mude o jantar para as 21h', 'já paguei o aluguel', 'terminei a reunião', 'cancela o treino de hoje', 'adiciona reservar o hotel na viagem', 'acrescenta ovos na lista de compras'). Responda 'no' quando o pedido cria ou muda um TIPO de artefato, a forma como algo é guardado e mostrado ('cria um tipo de artefato para minhas escaladas', 'quero um jeito novo de registrar meus treinos de boxe', 'põe um gráfico no tipo Leitura'), só consulta, mistura consulta com registro, pede para excluir ou apagar registros, pede para criar ou mudar algo em outro serviço (calendário externo, e-mail, convite para alguém), pede para pôr ou mudar esta conversa de projeto ('coloque esta conversa no projeto Casa'), pede para mandar esta conversa para revisão ('manda esta conversa para revisão'), exige pesquisa, planejamento ou várias etapas ('pesquise o preço e crie uma tarefa para comprar', 'monte minha semana de estudos'), pede que o assistente faça ou envie algo por conta própria, agora, num dia e hora ou numa rotina, como resumir, fazer relatório, pesquisar ou conferir, porque aí o horário é de quando o assistente age e não de um registro da pessoa ('todo dia me mande um resumo das notícias', 'dia 10 de cada mês confira minhas contas', 'toda quinta faz um relatório dos meus treinos', 'anota na sua agenda: amanhã às 8h você revisa minhas metas'), é conversa, desabafo ou pergunta geral ('hoje foi puxado', 'estou cansado'), ou trata da configuração do app. Já um lembrete ou compromisso do que a própria pessoa vai fazer, com dia e hora ou repetido, é sempre registro e a resposta é 'yes' ('me lembra de buscar o bolo sábado às 10h', 'sexta às 8h levo o carro na oficina').",
      criteria: {
        yes: "Só quer registrar algo novo ou alterar algo já registrado no app.",
        no: "Quer outra coisa, ou mais do que criar e atualizar registros.",
      },
    },
    config: {
      instructions:
        "O usuário quer configurar o próprio aplicativo ou tratar de como a IA do app funciona por dentro? Responda 'yes' para: saber ou trocar o modelo, o provedor ou o esforço em uso ('qual modelo você está usando?', 'troca para o Claude', 'quero usar o GPT', 'usa o OpenRouter', 'aumenta o esforço'), preferências e ajustes do app ('como mudo o tema?', 'ativa as notificações'), informações sobre o próprio app ('qual a versão do app?') e dúvidas sobre o funcionamento interno do assistente ('que modelo responde quando crio uma tarefa?', 'como funciona o roteamento dos pedidos?'). Responda 'no' para registrar, alterar ou consultar dados da agenda, para pôr ou mudar esta conversa de projeto, para mandar esta conversa para revisão e para tarefas de agente: conversa, perguntas gerais, pesquisa, planejamento, automações e integrações com outros serviços ('quero me conectar ao gmail').",
      criteria: {
        yes: "Quer configurar o app ou tratar do modelo, do provedor ou do funcionamento interno.",
        no: "O pedido não é sobre a configuração nem sobre o funcionamento interno do app.",
      },
    },
  } satisfies Record<QuestionName, ChoiceQuestion>,
} as const;
