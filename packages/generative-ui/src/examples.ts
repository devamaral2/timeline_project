import { UI_FENCE } from "./answer";

const answer = (text: string, program: string): string => `${text}\n\n\`\`\`${UI_FENCE}\n${program.trim()}\n\`\`\``;

/** O exemplo do prompt: a resposta inteira, com a frase antes do bloco. */
export const PROMPT_EXAMPLE = answer(
  "Você dormiu em média 7h06 por noite, 24 minutos abaixo da meta. A noite de quinta puxou a média para baixo.",
  `
root = Panel([numeros, noites, acoes])
numeros = Stats([Stat("Média", "7h06", "meta 7h30", "warn"), Stat("Melhor noite", "8h12", "sábado", "good")])
noites = BarChart(["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"], [7.2, 7, 7.4, 5.1, 6.9, 8.2, 7.9], "h", 7.5)
acoes = Buttons([Button("Criar rotina de sono", "Crie uma rotina de sono às 22h30 em dias úteis")])
`,
);

export interface UseCase {
  id: string;
  title: string;
  /** O que a pessoa escreve no chat. */
  ask: string;
  answer: string;
}

/** Os casos de uso do app, escritos como o agente os responderia. Os dados sao de exemplo. */
export const USE_CASES: readonly UseCase[] = [
  {
    id: "week",
    title: "Balanço da semana",
    ask: "Como foi minha semana?",
    answer: answer(
      "Você concluiu 23 de 28 tarefas, 5 a mais do que na semana passada. Quarta foi o dia mais cheio.",
      `
root = Panel([numeros, dias, areas, acoes])
numeros = Stats([Stat("Concluídas", "23", "5 a mais", "good"), Stat("Adiadas", "3", null, "warn"), Stat("Canceladas", "2")])
dias = Section("Concluídas por dia", [BarChart(["Seg", "Ter", "Qua", "Qui", "Sex", "Sáb", "Dom"], [4, 3, 7, 3, 4, 1, 1], null, 4)])
areas = Section("Onde foi o tempo", [Breakdown([Slice("Trabalho", 26), Slice("Treino", 5), Slice("Casa", 4), Slice("Estudo", 3)], "h")])
acoes = Buttons([Button("Reagendar as 3 adiadas", "Reagende as 3 tarefas adiadas desta semana para os horários livres da próxima", "primary"), Button("Guardar como nota", "Guarde este balanço da semana como uma nota")])
`,
    ),
  },
  {
    id: "day-plan",
    title: "Plano do dia para aprovar",
    ask: "Monta meu dia de amanhã",
    answer: answer(
      "Montei o dia em volta da reunião das 10h, com o treino antes do almoço. Nada foi gravado ainda.",
      `
root = Panel([dia, aviso, acoes])
dia = Schedule([ScheduleItem("07:00", "Café da manhã", "meal"), ScheduleItem("08:00", "Relatório trimestral", "routine", "2 h de foco"), ScheduleItem("10:00", "Reunião com a Ana", "routine", "já estava na agenda"), ScheduleItem("11:30", "Corrida leve", "training", "5 km"), ScheduleItem("13:00", "Almoço", "meal"), ScheduleItem("22:30", "Dormir", "sleep")])
aviso = Note("O dentista das 14h ficou fora: ele está marcado como cancelado.", "warn")
acoes = Buttons([Button("Criar tudo", "Crie na agenda de amanhã todas as tarefas do plano que ainda não existem", "primary"), Button("Treino à noite", "Refaça o plano de amanhã com a corrida às 19h")])
`,
    ),
  },
  {
    id: "form",
    title: "Formulário no lugar do interrogatório",
    ask: "Me ajuda a planejar uma viagem? Pergunta tudo o que você precisa saber de uma vez, num formulário",
    answer: answer(
      "Me diga o destino, as datas, o motivo e o que preparar, e eu crio a viagem com as tarefas de preparo.",
      `
root = Panel([dados])
dados = Form("Crie uma viagem na minha agenda, com as tarefas de preparo", [destino, ida, volta, motivo, preparo], "Criar viagem")
destino = TextField("Destino", null, true)
ida = DateField("Ida", "2027-01-15", null, true)
volta = DateField("Volta", "2027-01-18", null, true)
motivo = ChoiceField("Motivo", ["Lazer", "Trabalho", "Família"], "Lazer")
preparo = ChoiceField("Preparar", ["Passagem", "Hotel", "Mala", "Seguro"], null, true)
`,
    ),
  },
  {
    id: "training",
    title: "Tendência do treino",
    ask: "Estou melhorando na corrida?",
    answer: answer(
      "Está: seu ritmo caiu 38 segundos por quilômetro em seis semanas, com volume parecido.",
      `
root = Panel([numeros, ritmo, melhores, meta, acoes])
numeros = Stats([Stat("Ritmo atual", "5:42 /km", "era 6:20", "good"), Stat("Distância média", "6,1 km", "estável")])
ritmo = Section("Ritmo por semana (min/km)", [LineChart(["1", "2", "3", "4", "5", "6"], [6.33, 6.2, 6.12, 5.95, 5.8, 5.7], "min", 5.5)])
melhores = Table(["Treino", "Distância", "Ritmo"], [["12 dez", "8 km", 5.65], ["16 dez", "5 km", 5.7]])
meta = Meter("Volume da semana", 18, 24, "km")
acoes = Buttons([Button("Planejar a próxima semana", "Planeje os treinos de corrida da próxima semana para chegar a 5:30 por km")])
`,
    ),
  },
  {
    id: "meal",
    title: "Refeição por dentro",
    ask: "O que teve no meu almoço?",
    answer: answer(
      "O almoço teve 640 kcal, com boa proteína. Faltou fibra para bater a meta do dia.",
      `
root = Panel([macros, metas])
macros = Section("De onde vêm as calorias", [Breakdown([Slice("Carboidrato", 296), Slice("Proteína", 168), Slice("Gordura", 176)], "kcal")])
metas = Section("Metas do dia", [Meter("Proteína", 78, 120, "g"), Meter("Fibra", 11, 30, "g")])
`,
    ),
  },
  {
    id: "options",
    title: "Decisão com caminhos comparados",
    ask: "Onde encaixo o curso de inglês?",
    answer: answer(
      "Há dois encaixes que não mexem no que já está marcado: terça e quinta às 7h, ou segunda e quarta às 19h. Eu ficaria com o da manhã, que tem menos cancelamentos.",
      `
root = Panel([caminhos])
caminhos = Options([Option("Terça e quinta, 7h", "Antes do trabalho", ["Livre nas últimas 6 semanas", "Acordar 40 min mais cedo"], "Crie a série curso de inglês toda terça e quinta às 7h, com 1 hora"), Option("Segunda e quarta, 19h", "Depois do trabalho", ["Sem mudar o sono", "Você adiou 4 tarefas nesse horário"], "Crie a série curso de inglês toda segunda e quarta às 19h, com 1 hora")])
`,
    ),
  },
];
