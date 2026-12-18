/**
 * Os parametros da roteadora (o JEV de entrada, ADR 0020) e as perguntas que ela responde. Uma pergunta de sim ou nao
 * por destino; um unico `yes` certo escolhe o destino, e tudo o mais vai ao agente geral (o destino de fallback, ADR 0018).
 * O texto das perguntas foi medido no pipeline antigo da API (apagado na S28);
 * as perguntas de agendamento e da propria conversa (`schedule`, `conversation_project`, `conversation_review`)
 * nao sao perguntadas aqui: esses pedidos caem no destino `agent`, sem `yes` certo em nenhuma das tres.
 */

/** As perguntas que escolhem o destino: um unico `yes` certo escolhe `query`, `write` ou `config`. */
export const QUESTION_NAMES = ["query", "write", "config"] as const;
export type QuestionName = (typeof QUESTION_NAMES)[number];

/**
 * As perguntas do papel do agente geral (ADR 0051). Valem so quando o destino e `agent` e nunca escolhem destino: por isso
 * nao estao em `QUESTION_NAMES`, que e o que `decideRoute` olha para achar o `yes` de um destino.
 */
export const ROLE_QUESTION_NAMES = ["web", "code"] as const;
export type RoleQuestionName = (typeof ROLE_QUESTION_NAMES)[number];

/** Toda pergunta que a roteadora pode fazer. */
export type AskedQuestionName = QuestionName | RoleQuestionName;

/**
 * Onde vao as perguntas de papel. `false` (o padrao): na mesma chamada das tres de destino, sem latencia a mais. `true`: numa
 * segunda chamada, feita so quando o destino e `agent`. A ADR 0051 manda trocar para `true` se, indo de 3 para 5 perguntas, a
 * taxa de fallback de `query`, `write` e `config` subir mais de 5 pontos (a ADR 0020 viu 7 perguntas derrubarem a certeza das
 * outras). A medicao precisa do JEV de verdade (`JEV_API_KEY`) e esta registrada na PR da fase 4.
 */
export const ROLE_QUESTIONS_SEPARATE_CALL = false;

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
        "O usuário quer APENAS criar ou atualizar entidades do banco de dados do app (tarefas e eventos da agenda, refeições, treinos, sono, séries recorrentes e anotações, cada um dentro de um projeto)? Um evento ou um compromisso é uma tarefa da agenda do próprio app: pedir para criar, marcar, mudar ou cancelar um evento é o mesmo que fazer isso com uma tarefa. Dizer em que projeto o registro fica não muda a resposta, seja o registro novo ou já existente. Responda 'yes' para relatos de atividades feitas, em andamento ou planejadas ('almocei', 'comi 200g de macarrão', 'vou caminhar agora', 'dormi às 23h', 'vou no mercado depois do trabalho'), compromissos e horários que a pessoa conta ('amanhã tenho dentista às 9h', 'reunião com a Ana amanhã às 15h', 'tenho prova na sexta'), intenções e coisas a fazer ('quero estudar hoje', 'preciso pagar o aluguel', 'me lembra de tomar água às 15h'), pedidos de criar tarefa, evento, lembrete, rotina ou anotação ('crie uma tarefa de corrida', 'marca um evento de ensaio', 'anota: ideia de app', 'corrida toda segunda às 7h'), com ou sem projeto, em qualquer ordem das palavras ('reunião de pais no projeto Escola', 'vou estudar agora, põe no projeto Faculdade', 'cria um evento de faxina no projeto Casa') e alterações no que já está registrado: mudar horário ou nome, concluir, cancelar, trocar o projeto de uma tarefa ou de um evento ('passa o ensaio para o projeto Banda'), acrescentar um item ou uma subtarefa ('mude o jantar para as 21h', 'já paguei o aluguel', 'terminei a reunião', 'cancela o treino de hoje', 'adiciona reservar o hotel na viagem', 'acrescenta ovos na lista de compras'). Responda 'no' quando o pedido só consulta, mistura consulta com registro, pede para excluir ou apagar registros, pede para criar ou mudar algo em outro serviço (calendário externo, e-mail, convite para alguém), pede para pôr ou mudar esta conversa de projeto ('coloque esta conversa no projeto Casa'), pede para mandar esta conversa para revisão ('manda esta conversa para revisão'), exige pesquisa, planejamento ou várias etapas ('pesquise o preço e crie uma tarefa para comprar', 'monte minha semana de estudos'), pede que o assistente faça ou envie algo por conta própria, agora, num dia e hora ou numa rotina, como resumir, fazer relatório, pesquisar ou conferir, porque aí o horário é de quando o assistente age e não de um registro da pessoa ('todo dia me mande um resumo das notícias', 'dia 10 de cada mês confira minhas contas', 'toda quinta faz um relatório dos meus treinos', 'anota na sua agenda: amanhã às 8h você revisa minhas metas'), é conversa, desabafo ou pergunta geral ('hoje foi puxado', 'estou cansado'), ou trata da configuração do app. Já um lembrete ou compromisso do que a própria pessoa vai fazer, com dia e hora ou repetido, é sempre registro e a resposta é 'yes' ('me lembra de buscar o bolo sábado às 10h', 'sexta às 8h levo o carro na oficina').",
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
    web: {
      instructions:
        "O pedido precisa de informação da internet, atual ou de fora do app? Responda 'yes' para pesquisar ou conferir algo na internet ('qual o preço do dólar hoje?', 'compara dois notebooks', 'o que saiu de novo no Next.js?', 'procura a documentação dessa biblioteca', 'quais são os melhores restaurantes de Lisboa?'), ler ou resumir uma página, um artigo ou um PDF pelo endereço, e verificar notícias, preços, versões, horários ou qualquer dado que muda com o tempo e não está no app. Responda 'no' para o que se resolve só com o que o app já tem ou com o que a pessoa disse: criar, mudar ou consultar tarefas, anotações, rotinas e projetos, planejar com o que ela contou, reescrever um texto dela, conversa e desabafo.",
      criteria: {
        yes: "Precisa de informação da internet, atual ou de fora do app.",
        no: "Resolve-se com o que o app já tem ou com o que a pessoa disse.",
      },
    },
    code: {
      instructions:
        "O pedido é sobre código, arquivos ou um repositório, ou precisa operar um navegador? Responda 'yes' para ler, escrever, corrigir, revisar, testar ou explicar código, mexer em arquivos de um projeto de software, rodar comandos de terminal, trabalhar com um repositório, um pull request ou uma issue do GitHub ('corrige esse bug no repositório', 'adiciona um teste para essa função', 'roda os testes e me diz o que quebrou', 'cria um script que renomeia os arquivos', 'revisa o PR 120'), e para usar um navegador: abrir um site e interagir com ele, clicar, preencher um formulário, entrar numa conta, navegar por várias telas ou tirar um print da tela ('abre o site da loja no navegador e tira um print', 'entra no site e preenche o formulário de contato', 'testa o login do meu site'). Responda 'no' para tarefas, anotações, agenda e rotinas do app, pesquisa na internet que só lê o conteúdo de páginas, sem mexer em arquivos, em código nem operar o navegador ('lê esse artigo e me resume'), perguntas gerais sobre programação sem arquivo nem repositório ('o que é um closure?') e conversa.",
      criteria: {
        yes: "Mexe em código, em arquivos ou num repositório, ou opera um navegador.",
        no: "Não mexe em código, em arquivos nem num repositório, nem opera um navegador.",
      },
    },
  } satisfies Record<AskedQuestionName, ChoiceQuestion>,
} as const;
