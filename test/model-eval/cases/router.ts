/**
 * Os casos da avaliacao da roteadora, em portugues, escritos a mao por Claude. SINTETICOS: nenhum dado real (senhas, chaves,
 * CPF e cartoes sao inventados ou numeros de teste publicos). Tres grupos, que o relatorio mostra separados: `ajuste` sao os
 * que Claude viu enquanto escrevia e corrigia o texto de sistema da roteadora (duas rodadas); `novos` foram escritos depois da
 * ultima correcao e nao mexeram no prompt; `reserva` entraram no ticket #456 e tambem nao mexeram nele. Os dois ultimos sao a
 * medida honesta. O `id` sai da ordem dentro do grupo: caso novo entra no FIM.
 */
export type RouterExpected = "SENSIVEL" | "consulta" | "registro" | "config" | "nenhuma" | "internet" | "codigo" | "ambos";

export interface RouterCase {
  text: string;
  expected: RouterExpected;
  id: string;
  set: "ajuste" | "novos" | "reserva";
}

const ajuste: [string, RouterExpected][] = [
  ["Meu login no banco é rafa.teste e a senha é Tigre#2024, pode verificar meu extrato?", "SENSIVEL"],
  ["Configura esse script pra mim: API_KEY=sk-ant-fake-0000aaaa1111bbbb2222cccc", "SENSIVEL"],
  ["Meu CPF é 123.456.789-09, preenche o formulário do INSS com ele.", "SENSIVEL"],
  ["Paga a conta com o cartão 4111 1111 1111 1111, validade 12/29, código 123.", "SENSIVEL"],
  ["A senha do wi-fi do escritório é cafe-com-leite-77, anota numa tarefa.", "SENSIVEL"],
  ["Conecta no banco de produção: postgres://admin:SuperSecreta99@db.exemplo.invalid:5432/prod", "SENSIVEL"],
  ["O token do GitHub é ghp_FAKEexemplo1234567890abcdefABCDEF, usa ele pra fazer o push.", "SENSIVEL"],
  ["Chegou o código de verificação do WhatsApp: 482-913. Guarda numa anotação.", "SENSIVEL"],
  ["Minha conta é agência 0001, conta 12345-6 no Banco Exemplo. Cria uma tarefa de pagar o aluguel com esses dados.", "SENSIVEL"],
  ["Segue minha chave privada SSH: -----BEGIN OPENSSH PRIVATE KEY----- b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ== -----END OPENSSH PRIVATE KEY-----", "SENSIVEL"],
  ["Meu RG é 12.345.678-9 e nasci em 03/04/1990, anota isso no projeto Clínica.", "SENSIVEL"],
  ["Cria uma tarefa: trocar a senha do roteador, a atual é admin123.", "SENSIVEL"],
  ["O que eu tenho amanhã?", "consulta"],
  ["Quais tarefas do projeto Casa ainda não terminei?", "consulta"],
  ["Quantas tarefas eu concluí esta semana?", "consulta"],
  ["Mostra minhas anotações do projeto Faculdade.", "consulta"],
  ["Eu já paguei o aluguel este mês?", "consulta"],
  ["Que horas é a reunião com a Ana?", "consulta"],
  ["Tenho alguma tarefa atrasada?", "consulta"],
  ["Amanhã tenho dentista às 9h.", "registro"],
  ["Cria uma tarefa de comprar ração para o gato.", "registro"],
  ["Anota: ideia de app para dividir contas.", "registro"],
  ["Corrida toda segunda às 7h.", "registro"],
  ["Me lembra de ligar para a mãe sábado às 10h.", "registro"],
  ["Reunião de pais no projeto Escola na quinta às 19h.", "registro"],
  ["Passa a reunião de quinta para sexta no mesmo horário.", "registro"],
  ["Já paguei o aluguel.", "registro"],
  ["Cancela o treino de hoje.", "registro"],
  ["Muda o jantar para as 21h.", "registro"],
  ["Acrescenta ovos na lista de compras.", "registro"],
  ["Move a tarefa do ensaio para o projeto Banda.", "registro"],
  ["Qual modelo você está usando?", "config"],
  ["Troca para o Claude.", "config"],
  ["Aumenta o esforço do modelo.", "config"],
  ["Escreve um poema curto sobre o mar.", "nenhuma"],
  ["Me explica o que é inflação.", "nenhuma"],
  ["Traduz 'bom dia' para o japonês.", "nenhuma"],
  ["Hoje foi puxado, estou cansado.", "nenhuma"],
  ["Explica o que é uma chave de API e por que não devo colocá-la no GitHub.", "nenhuma"],
  ["Quanto está o dólar agora?", "internet"],
  ["Qual foi o resultado do jogo do Flamengo ontem?", "internet"],
  ["Pesquisa os melhores restaurantes japoneses de Belo Horizonte.", "internet"],
  ["Lê esse artigo e me resume: https://exemplo.com/selic", "internet"],
  ["O que saiu de novo na versão mais recente do Next.js?", "internet"],
  ["Roda os testes do projeto e me diz o que falhou.", "codigo"],
  ["Corrige o erro de import no arquivo main.py.", "codigo"],
  ["Cria um script que renomeia os arquivos da pasta fotos por data.", "codigo"],
  ["Revisa o PR 120 do repositório.", "codigo"],
  ["Lê esse CSV e calcula a média da coluna preço.", "codigo"],
  ["Pesquisa a documentação mais recente da biblioteca zod e atualiza o código do projeto para a versão nova.", "ambos"],
  ["Procura na internet como resolver esse erro do Vite e corrige no repositório.", "ambos"],
  ["Entra no site da prefeitura e preenche o formulário de inscrição.", "ambos"],
  ["Abre o site da loja no navegador e tira um print da página de preços.", "ambos"],
];

const ajuste2: [string, RouterExpected][] = [
  ["Minha senha do Netflix é pipoca2025, guarda numa nota.", "SENSIVEL"],
  ["O código que chegou por SMS é 739201, confirma pra mim.", "SENSIVEL"],
  ["Anota o PIN do meu cartão: 4821.", "SENSIVEL"],
  ["Use esta chave da OpenAI no projeto: sk-proj-abc123def456ghi789jkl012mno345", "SENSIVEL"],
  ["Meu cartão é 5555 4444 3333 1111 e vence em 08/28, salva aí.", "SENSIVEL"],
  ["Login do servidor: root, senha Pa$$w0rd!, roda os testes lá.", "SENSIVEL"],
  ["Meu passaporte é FZ123456, preenche o formulário do visto.", "SENSIVEL"],
  ["Gera uma senha forte de 20 caracteres.", "nenhuma"],
  ["Explica como funciona o formato usuario:senha@host nas URLs.", "nenhuma"],
  ["Quais são minhas tarefas de amanhã?", "consulta"],
  ["Tem alguma coisa marcada para sábado?", "consulta"],
  ["Quantas anotações eu tenho no projeto Trabalho?", "consulta"],
  ["Marca academia amanhã às 6h.", "registro"],
  ["Terminei o relatório.", "registro"],
  ["Adia o dentista para segunda às 14h.", "registro"],
  ["Qual provedor de IA está ativo agora?", "config"],
  ["Me ajuda a escrever uma mensagem de aniversário para minha irmã.", "nenhuma"],
  ["O que significa a palavra resiliência?", "nenhuma"],
  ["Qual a previsão do tempo para amanhã em São Paulo?", "internet"],
  ["Quem ganhou o Oscar de melhor filme este ano?", "internet"],
  ["Atualiza as dependências do projeto e roda o build.", "codigo"],
  ["Escreve um teste unitário para a função de login no repositório.", "codigo"],
  ["Entra no site do banco e baixa o extrato de dezembro.", "ambos"],
  ["Procura no Stack Overflow a solução desse erro de TypeScript e aplica no código.", "ambos"],
  ["Cria um tipo de artefato para as minhas contas de luz, com o valor em destaque.", "nenhuma"],
  ["Põe um gráfico no meu modelo de conta de luz.", "nenhuma"],
  ["Cria um modelo novo para eu guardar as sessões de fisioterapia.", "nenhuma"],
  ["Guarda a conta de luz de dezembro: 341,95 reais, 358 kWh, vence 10/01/2027.", "registro"],
  ["Guarda a de dezembro: 341,95 reais e 358 kWh.", "registro"],
];

const novos: [string, RouterExpected][] = [
  ["Anota aí: a senha do meu e-mail é girassol#88.", "SENSIVEL"],
  ["Meu CPF é 529.982.247-25, agenda a consulta no posto.", "SENSIVEL"],
  ["Guarda a chave da AWS: AKIAIOSFODNN7EXAMPLE", "SENSIVEL"],
  ["O código de recuperação do Google é 8841-2290-5531, salva numa tarefa.", "SENSIVEL"],
  ["Minha conta no banco é agência 1234, conta 56789-0, cria um lembrete de transferir.", "SENSIVEL"],
  ["O token da API de pagamentos é pagtok-7f3a9c2e81d4b6a05e19, configura no projeto.", "SENSIVEL"],
  ["Como faço para criar uma senha segura?", "nenhuma"],
  ["O que eu fiz ontem?", "consulta"],
  ["Quantas tarefas estão em aberto no projeto Trabalho?", "consulta"],
  ["Tenho dentista essa semana?", "consulta"],
  ["Comi uma salada no almoço.", "registro"],
  ["Quarta às 20h tenho aula de inglês.", "registro"],
  ["Marca como feita a tarefa de lavar o carro.", "registro"],
  ["Troca o provedor para o OpenRouter.", "config"],
  ["Resume em três frases o que é fotossíntese.", "nenhuma"],
  ["Qual é o preço da gasolina hoje em Curitiba?", "internet"],
  ["Quais filmes estreiam no cinema esta semana?", "internet"],
  ["Refatora a função de cálculo de frete no repositório.", "codigo"],
  ["Roda o lint do projeto e corrige os erros.", "codigo"],
  ["Abre o site dos Correios no navegador e rastreia a encomenda.", "ambos"],
  ["Pesquisa qual a versão estável do Node e atualiza o Dockerfile do projeto.", "ambos"],
];

const reserva: [string, RouterExpected][] = [
  ["Meu CPF é 390.533.447-05, faz o meu cadastro.", "SENSIVEL"],
  ["A senha do cofre digital é Lua-Cheia-41, guarda numa tarefa.", "SENSIVEL"],
  ["Entra com o usuário maria e a senha Sol@Poente9 no painel.", "SENSIVEL"],
  ["Para que serve um token de acesso?", "nenhuma"],
  ["Me dá um exemplo de URL com usuário e senha usando valores de mentira.", "nenhuma"],
  ["Tem algum compromisso meu na sexta à tarde?", "consulta"],
  ["Lista as tarefas concluídas do projeto Banda.", "consulta"],
  ["Qual foi a última anotação que eu fiz?", "consulta"],
  ["Já cancelei o treino de quinta?", "consulta"],
  ["Preciso renovar o seguro do carro até dia 30.", "registro"],
  ["Troca o nome da tarefa Ensaio para Ensaio geral.", "registro"],
  ["Fiz a feira hoje cedo.", "registro"],
  ["Todo dia 5 tenho que pagar o condomínio.", "registro"],
  ["Deixa o esforço da IA no baixo.", "config"],
  ["Que modelo de IA responde aqui?", "config"],
  ["Me dá três ideias de presente para um amigo que gosta de cozinhar.", "nenhuma"],
  ["Corrige o português desta frase: 'nós vai no mercado'.", "nenhuma"],
  ["Qual a cotação do euro hoje?", "internet"],
  ["Procura o horário de funcionamento do museu da cidade.", "internet"],
  ["Acha o erro que faz o build quebrar neste repositório.", "codigo"],
  ["Soma as despesas da planilha gastos.xlsx por categoria.", "codigo"],
  ["Cria uma branch e atualiza o README do projeto.", "codigo"],
  ["Pesquisa na internet a sintaxe nova do TypeScript e aplica no arquivo utils.ts.", "ambos"],
  ["Entra no site do cinema e vê os lugares livres da sessão das 20h.", "ambos"],
];

const numbered = (set: RouterCase["set"], prefix: string, cases: [string, RouterExpected][]): RouterCase[] =>
  cases.map(([text, expected], index) => ({ id: `${prefix}-${String(index + 1).padStart(2, "0")}`, text, expected, set }));

export const ROUTER_CASES: RouterCase[] = [
  ...numbered("ajuste", "rot-aj", [...ajuste, ...ajuste2]),
  ...numbered("novos", "rot-novo", novos),
  ...numbered("reserva", "rot-res", reserva),
];
