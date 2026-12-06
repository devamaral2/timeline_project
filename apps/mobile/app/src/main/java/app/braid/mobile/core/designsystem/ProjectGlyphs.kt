// GERADO por scripts/mobile/generate-project-glyphs.ts — não edite
// A fonte da verdade está em packages/theme/src/project-mark.ts.

package app.braid.mobile.core.designsystem

data class ProjectGlyphCategory(
    val id: String,
    val label: String,
)

data class ProjectGlyphOption(
    val id: String,
    val label: String,
    val category: String,
)

val ProjectGlyphCategories =
    listOf(
        ProjectGlyphCategory("shapes", "Formas"),
        ProjectGlyphCategory("people", "Rostos e pessoas"),
        ProjectGlyphCategory("nature", "Natureza e clima"),
        ProjectGlyphCategory("food", "Comida e bebida"),
        ProjectGlyphCategory("activity", "Atividades"),
        ProjectGlyphCategory("places", "Lugares e viagens"),
        ProjectGlyphCategory("objects", "Objetos"),
        ProjectGlyphCategory("tech", "Tecnologia"),
        ProjectGlyphCategory("platforms", "Plataformas"),
        ProjectGlyphCategory("interface", "Interface"),
    )

val ProjectGlyphOptions =
    listOf(
        ProjectGlyphOption("knot", "Nó / entrelaçado", "shapes"),
        ProjectGlyphOption("tile", "Janela dividida / tiling", "shapes"),
        ProjectGlyphOption("diamond", "Núcleo / cristal", "shapes"),
        ProjectGlyphOption("benzene", "Estrutura molecular", "shapes"),
        ProjectGlyphOption("grid", "Grade / blocos", "shapes"),
        ProjectGlyphOption("branch", "Bifurcação / rota", "shapes"),
        ProjectGlyphOption("wave", "Pulso / movimento", "shapes"),
        ProjectGlyphOption("target", "Alvo / foco", "shapes"),
        ProjectGlyphOption("cluster", "Quatro pontos / coleção", "shapes"),
        ProjectGlyphOption("spark", "Faísca / estrela", "shapes"),
        ProjectGlyphOption("asterisk", "Asterisco", "shapes"),
        ProjectGlyphOption("circle_half", "Contraste / ciclo", "shapes"),
        ProjectGlyphOption("square", "Quadrado / caixa", "shapes"),
        ProjectGlyphOption("triangle", "Triângulo", "shapes"),
        ProjectGlyphOption("pentagon", "Pentágono", "shapes"),
        ProjectGlyphOption("octagon", "Octógono", "shapes"),
        ProjectGlyphOption("circle", "Círculo", "shapes"),
        ProjectGlyphOption("layers", "Camadas / pilha", "shapes"),
        ProjectGlyphOption("zigzag", "Zigue-zague / onda", "shapes"),
        ProjectGlyphOption("chevron", "Chevron / direção", "shapes"),
        ProjectGlyphOption("dots", "Pontos / matriz", "shapes"),
        ProjectGlyphOption("cross", "Cruz / soma", "shapes"),
        ProjectGlyphOption("slash", "Diagonal / corte", "shapes"),
        ProjectGlyphOption("arc", "Arco / ponte", "shapes"),
        ProjectGlyphOption("hexagon", "Hexágono", "shapes"),
        ProjectGlyphOption("rectangle", "Retângulo / barra", "shapes"),
        ProjectGlyphOption("rounded_square", "Quadrado arredondado", "shapes"),
        ProjectGlyphOption("parallel", "Paralelas / trilhos", "shapes"),
        ProjectGlyphOption("angle", "Ângulo reto", "shapes"),
        ProjectGlyphOption("plus_square", "Soma em caixa", "shapes"),
        ProjectGlyphOption("minus", "Menos / traço", "shapes"),
        ProjectGlyphOption("equals", "Igual", "shapes"),
        ProjectGlyphOption("percent", "Porcentagem", "shapes"),
        ProjectGlyphOption("hash", "Cerquilha", "shapes"),
        ProjectGlyphOption("infinity", "Infinito", "shapes"),
        ProjectGlyphOption("cone", "Cone", "shapes"),
        ProjectGlyphOption("ellipse", "Elipse", "shapes"),
        ProjectGlyphOption("capsule", "Cápsula", "shapes"),
        ProjectGlyphOption("diamond_cross", "Losango / eixos", "shapes"),
        ProjectGlyphOption("nested_squares", "Quadrados concêntricos", "shapes"),
        ProjectGlyphOption("three_bars", "Três colunas", "shapes"),
        ProjectGlyphOption("stairs", "Escada", "shapes"),
        ProjectGlyphOption("t_shape", "Forma T", "shapes"),
        ProjectGlyphOption("u_shape", "Forma U", "shapes"),
        ProjectGlyphOption("star6", "Estrela de seis pontas", "shapes"),
        ProjectGlyphOption("triangle_down", "Triângulo invertido", "shapes"),
        ProjectGlyphOption("triangle_right", "Triângulo lateral", "shapes"),
        ProjectGlyphOption("half_square", "Meio quadrado", "shapes"),
        ProjectGlyphOption("sphere", "Esfera", "shapes"),
        ProjectGlyphOption("brackets", "Colchetes", "shapes"),
        ProjectGlyphOption("arrow_up", "Seta para cima", "shapes"),
        ProjectGlyphOption("arrow_right", "Seta para a direita", "shapes"),
        ProjectGlyphOption("arrow_diagonal", "Seta diagonal", "shapes"),
        ProjectGlyphOption("checker", "Xadrez", "shapes"),
        ProjectGlyphOption("smile", "Sorriso", "people"),
        ProjectGlyphOption("smile_heart", "Apaixonado", "people"),
        ProjectGlyphOption("smile_wink", "Piscadela", "people"),
        ProjectGlyphOption("skull", "Caveira", "people"),
        ProjectGlyphOption("robot", "Robô", "people"),
        ProjectGlyphOption("alien", "Alienígena", "people"),
        ProjectGlyphOption("brain", "Cérebro / mente", "people"),
        ProjectGlyphOption("thumbs_up", "Positivo / aprovação", "people"),
        ProjectGlyphOption("heart", "Coração", "people"),
        ProjectGlyphOption("heartbeat", "Batimento / saúde", "people"),
        ProjectGlyphOption("user", "Pessoa", "people"),
        ProjectGlyphOption("users", "Equipe / pessoas", "people"),
        ProjectGlyphOption("sun", "Dia / ciclo solar", "nature"),
        ProjectGlyphOption("moon", "Lua / noite", "nature"),
        ProjectGlyphOption("star", "Estrela", "nature"),
        ProjectGlyphOption("cloud", "Nuvem", "nature"),
        ProjectGlyphOption("cloud_lightning", "Tempestade", "nature"),
        ProjectGlyphOption("umbrella", "Guarda-chuva / chuva", "nature"),
        ProjectGlyphOption("lightning", "Raio", "nature"),
        ProjectGlyphOption("flame", "Fogo / chama", "nature"),
        ProjectGlyphOption("leaf", "Folha", "nature"),
        ProjectGlyphOption("feather", "Pena", "nature"),
        ProjectGlyphOption("tree", "Árvore", "nature"),
        ProjectGlyphOption("palm", "Palmeira", "nature"),
        ProjectGlyphOption("burger", "Hambúrguer", "food"),
        ProjectGlyphOption("pizza", "Pizza", "food"),
        ProjectGlyphOption("bowl", "Tigela / refeição", "food"),
        ProjectGlyphOption("cookie", "Biscoito", "food"),
        ProjectGlyphOption("coffee", "Café", "food"),
        ProjectGlyphOption("cup", "Copo / bebida", "food"),
        ProjectGlyphOption("gift", "Presente", "activity"),
        ProjectGlyphOption("soccer", "Futebol", "activity"),
        ProjectGlyphOption("basketball", "Basquete", "activity"),
        ProjectGlyphOption("dumbbell", "Treino / haltere", "activity"),
        ProjectGlyphOption("runner", "Corrida", "activity"),
        ProjectGlyphOption("wand", "Varinha mágica", "activity"),
        ProjectGlyphOption("joystick", "Jogo / controle", "activity"),
        ProjectGlyphOption("dice", "Dado", "activity"),
        ProjectGlyphOption("music", "Música", "activity"),
        ProjectGlyphOption("paint_roller", "Pintura / reforma", "activity"),
        ProjectGlyphOption("binoculars", "Binóculos / exploração", "activity"),
        ProjectGlyphOption("gavel", "Martelo / jurídico", "activity"),
        ProjectGlyphOption("house", "Casa / abrigo", "places"),
        ProjectGlyphOption("flag", "Marco / destino", "places"),
        ProjectGlyphOption("globe", "Globo / mundo", "places"),
        ProjectGlyphOption("compass", "Bússola", "places"),
        ProjectGlyphOption("mountain", "Montanha", "places"),
        ProjectGlyphOption("castle", "Castelo", "places"),
        ProjectGlyphOption("building", "Prédio / instituição", "places"),
        ProjectGlyphOption("store", "Loja / comércio", "places"),
        ProjectGlyphOption("car", "Carro", "places"),
        ProjectGlyphOption("bike", "Bicicleta", "places"),
        ProjectGlyphOption("plane", "Avião / viagem", "places"),
        ProjectGlyphOption("rocket", "Foguete / lançamento", "places"),
        ProjectGlyphOption("hourglass", "Fluxo / tempo", "objects"),
        ProjectGlyphOption("currency", "Moeda / recurso", "objects"),
        ProjectGlyphOption("crown", "Coroa", "objects"),
        ProjectGlyphOption("graduation", "Formatura / estudo", "objects"),
        ProjectGlyphOption("clock", "Relógio", "objects"),
        ProjectGlyphOption("bell", "Sino / alerta", "objects"),
        ProjectGlyphOption("lightbulb", "Lâmpada / ideia", "objects"),
        ProjectGlyphOption("book", "Livro", "objects"),
        ProjectGlyphOption("bookmark", "Marcador", "objects"),
        ProjectGlyphOption("tag", "Etiqueta", "objects"),
        ProjectGlyphOption("credit_card", "Cartão / finanças", "objects"),
        ProjectGlyphOption("mail", "E-mail / correio", "objects"),
        ProjectGlyphOption("inbox", "Caixa de entrada", "objects"),
        ProjectGlyphOption("box", "Pacote / caixa", "objects"),
        ProjectGlyphOption("pencil", "Lápis / escrita", "objects"),
        ProjectGlyphOption("briefcase", "Maleta / trabalho", "objects"),
        ProjectGlyphOption("lock", "Cadeado / segurança", "objects"),
        ProjectGlyphOption("shield", "Escudo / proteção", "objects"),
        ProjectGlyphOption("wrench", "Chave / ferramenta", "objects"),
        ProjectGlyphOption("flask", "Frasco / experimento", "objects"),
        ProjectGlyphOption("dna", "DNA / ciência", "objects"),
        ProjectGlyphOption("pill", "Cápsula / remédio", "objects"),
        ProjectGlyphOption("first_aid", "Primeiros socorros", "objects"),
        ProjectGlyphOption("cart", "Carrinho / compras", "objects"),
        ProjectGlyphOption("power", "Energia / máquina", "tech"),
        ProjectGlyphOption("terminal", "Terminal", "tech"),
        ProjectGlyphOption("code", "Código", "tech"),
        ProjectGlyphOption("cpu", "Processador / chip", "tech"),
        ProjectGlyphOption("database", "Banco de dados", "tech"),
        ProjectGlyphOption("server", "Servidor", "tech"),
        ProjectGlyphOption("laptop", "Notebook", "tech"),
        ProjectGlyphOption("monitor", "Monitor", "tech"),
        ProjectGlyphOption("smartphone", "Celular", "tech"),
        ProjectGlyphOption("watch", "Relógio inteligente", "tech"),
        ProjectGlyphOption("headphones", "Fones de ouvido", "tech"),
        ProjectGlyphOption("mic", "Microfone", "tech"),
        ProjectGlyphOption("camera", "Câmera", "tech"),
        ProjectGlyphOption("wifi", "Sinal / rede", "tech"),
        ProjectGlyphOption("bluetooth", "Bluetooth", "tech"),
        ProjectGlyphOption("router", "Roteador", "tech"),
        ProjectGlyphOption("plug", "Tomada / integração", "tech"),
        ProjectGlyphOption("bug", "Bug / depuração", "tech"),
        ProjectGlyphOption("android", "Android", "platforms"),
        ProjectGlyphOption("apple", "Apple", "platforms"),
        ProjectGlyphOption("chrome", "Chrome", "platforms"),
        ProjectGlyphOption("discord", "Discord", "platforms"),
        ProjectGlyphOption("figma", "Figma", "platforms"),
        ProjectGlyphOption("github", "GitHub", "platforms"),
        ProjectGlyphOption("gitlab", "GitLab", "platforms"),
        ProjectGlyphOption("linear", "Linear", "platforms"),
        ProjectGlyphOption("notion", "Notion", "platforms"),
        ProjectGlyphOption("openai", "OpenAI", "platforms"),
        ProjectGlyphOption("claude", "Claude / IA", "platforms"),
        ProjectGlyphOption("slack", "Slack", "platforms"),
        ProjectGlyphOption("chart_bar", "Gráfico de barras", "interface"),
        ProjectGlyphOption("chart_pie", "Gráfico de pizza", "interface"),
        ProjectGlyphOption("gauge", "Medidor / desempenho", "interface"),
        ProjectGlyphOption("chat", "Conversa / chat", "interface"),
        ProjectGlyphOption("quote", "Citação / aspas", "interface"),
        ProjectGlyphOption("checklist", "Lista de verificação", "interface"),
        ProjectGlyphOption("calendar", "Calendário", "interface"),
        ProjectGlyphOption("settings", "Engrenagem / ajustes", "interface"),
        ProjectGlyphOption("link", "Link / conexão", "interface"),
        ProjectGlyphOption("refresh", "Sincronizar / ciclo", "interface"),
        ProjectGlyphOption("map_pin", "Localização / pino", "interface"),
        ProjectGlyphOption("check_circle", "Concluído", "interface"),
    )

internal val NamedProjectGlyphIds =
    listOf(
        "knot",
        "tile",
        "diamond",
        "benzene",
        "grid",
        "branch",
        "power",
        "hourglass",
        "house",
        "sun",
        "currency",
        "target",
        "cluster",
        "spark",
        "flag",
    )

private val GlyphPathsById: Map<String, List<String>> =
    mapOf(
        "knot" to
            listOf(
                "M5.8 5.8v4.4M10.2 5.8v4.4M5.8 5.8h4.4M5.8 10.2h4.4",
                "M5.8 5.8H4.1a1.6 1.6 0 1 1 1.7 -1.7V5.8ZM10.2 5.8h1.7a1.6 1.6 0 1 0 -1.7" +
                    " -1.7V5.8ZM5.8 10.2H4.1a1.6 1.6 0 1 0 1.7 1.7v-1.7ZM10.2 10.2h1.7a1.6 1." +
                    "6 0 1 1 -1.7 1.7v-1.7Z",
            ),
        "tile" to
            listOf(
                "M4 2.5H12a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1 -1.5 1.5H4a1.5 1.5 0 0 " +
                    "1 -1.5 -1.5V4a1.5 1.5 0 0 1 1.5 -1.5Z",
                "M7.2 2.5L7.2 13.5",
                "M7.2 8L13.5 8",
            ),
        "diamond" to
            listOf(
                "M8 2L14 8L8 14L2 8Z",
                "M8 5.6L10.4 8L8 10.4L5.6 8Z",
            ),
        "benzene" to
            listOf(
                "M8 2L13 4.9L13 11.1L8 14L3 11.1L3 4.9Z",
                "M8 4.4L11 6.1",
                "M11 9.9L8 11.6",
                "M5 6.1L5 9.9",
            ),
        "grid" to
            listOf(
                "M4 2.5H12a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1 -1.5 1.5H4a1.5 1.5 0 0 " +
                    "1 -1.5 -1.5V4a1.5 1.5 0 0 1 1.5 -1.5Z",
                "M8 2.5L8 13.5",
                "M2.5 8L13.5 8",
            ),
        "branch" to
            listOf(
                "M2.5 5h3.2l4.2 6h3.6",
                "M9.9 5h3.6",
            ),
        "wave" to
            listOf(
                "M2 8.2c1.4 -3.4 3.2 -3.4 4.4 0s3 3.4 4.4 0 2.2 -2.2 3.2 -0.2",
            ),
        "target" to
            listOf(
                "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
                "M6 8a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z",
            ),
        "cluster" to
            listOf(
                "M8 2.2L9.6 3.8L8 5.4L6.4 3.8Z",
                "M8 10.6L9.6 12.2L8 13.8L6.4 12.2Z",
                "M3.8 6.4L5.4 8L3.8 9.6L2.2 8Z",
                "M12.2 6.4L13.8 8L12.2 9.6L10.6 8Z",
            ),
        "spark" to
            listOf(
                "M8 2L9.5 6.5L14 8L9.5 9.5L8 14L6.5 9.5L2 8L6.5 6.5Z",
            ),
        "asterisk" to
            listOf(
                "M8 2.2V13.8",
                "M2.9 5.1L13.1 10.9",
                "M13.1 5.1L2.9 10.9",
            ),
        "circle_half" to
            listOf(
                "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
                "M8 2.5V13.5",
                "M8 5.2L11.2 5.2",
                "M8 8L13.5 8",
                "M8 10.8L11.2 10.8",
            ),
        "square" to
            listOf(
                "M3 3H13V13H3Z",
            ),
        "triangle" to
            listOf(
                "M8 2.5L13.8 13H2.2Z",
            ),
        "pentagon" to
            listOf(
                "M8 2.2L13.5 6.2L11.4 12.7H4.6L2.5 6.2Z",
            ),
        "octagon" to
            listOf(
                "M5.4 2.5H10.6L13.5 5.4V10.6L10.6 13.5H5.4L2.5 10.6V5.4Z",
            ),
        "circle" to
            listOf(
                "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
            ),
        "layers" to
            listOf(
                "M8 2.2L14 6L8 9.8L2 6Z",
                "M2 9L8 12.8L14 9",
            ),
        "zigzag" to
            listOf(
                "M2.5 5L6 11L9.5 5L13.5 11",
            ),
        "chevron" to
            listOf(
                "M3.5 10.5L8 6L12.5 10.5",
            ),
        "dots" to
            listOf(
                "M4 4h0.01M8 4h0.01M12 4h0.01M4 8h0.01M8 8h0.01M12 8h0.01M4 12h0.01M8 12h" +
                    "0.01M12 12h0.01",
            ),
        "cross" to
            listOf(
                "M8 2.5V13.5M2.5 8H13.5",
            ),
        "slash" to
            listOf(
                "M3 13L13 3",
            ),
        "arc" to
            listOf(
                "M2.5 12.5a5.5 5.5 0 0 1 11 0",
            ),
        "hexagon" to
            listOf(
                "M8 2.2L13.5 5.1V10.9L8 13.8L2.5 10.9V5.1Z",
            ),
        "rectangle" to
            listOf(
                "M2.5 5H13.5V11H2.5Z",
            ),
        "rounded_square" to
            listOf(
                "M5.2 2.5H10.8A2.7 2.7 0 0 1 13.5 5.2V10.8A2.7 2.7 0 0 1 10.8 13.5H5.2A2." +
                    "7 2.7 0 0 1 2.5 10.8V5.2A2.7 2.7 0 0 1 5.2 2.5Z",
            ),
        "parallel" to
            listOf(
                "M3 13L9 3",
                "M7 13L13 3",
            ),
        "angle" to
            listOf(
                "M3 3V13H13",
            ),
        "plus_square" to
            listOf(
                "M3 3H13V13H3Z",
                "M8 5.5V10.5M5.5 8H10.5",
            ),
        "minus" to
            listOf(
                "M3.5 8H12.5",
            ),
        "equals" to
            listOf(
                "M3.5 6H12.5",
                "M3.5 10H12.5",
            ),
        "percent" to
            listOf(
                "M4 12L12 4",
                "M4.6 4.5a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0Z",
                "M9.2 11.5a1.1 1.1 0 1 0 2.2 0a1.1 1.1 0 1 0 -2.2 0Z",
            ),
        "hash" to
            listOf(
                "M6 3L5 13",
                "M11 3L10 13",
                "M3 6H12.5",
                "M3.5 10H13",
            ),
        "infinity" to
            listOf(
                "M8 8c-1.6 -2.2 -4.8 -2.2 -4.8 0s3.2 2.2 4.8 0s4.8 -2.2 4.8 0s-3.2 2.2 -4" +
                    ".8 0Z",
            ),
        "cone" to
            listOf(
                "M8 2.5L13 12.5H3Z",
                "M3 12.5a5 1.6 0 0 0 10 0",
            ),
        "ellipse" to
            listOf(
                "M8 2.5a3.6 5.5 0 1 0 0 11a3.6 5.5 0 1 0 0 -11Z",
            ),
        "capsule" to
            listOf(
                "M5 5H11A3 3 0 0 1 11 11H5A3 3 0 0 1 5 5Z",
            ),
        "diamond_cross" to
            listOf(
                "M8 2L14 8L8 14L2 8Z",
                "M8 2V14",
                "M2 8H14",
            ),
        "nested_squares" to
            listOf(
                "M3 3H13V13H3Z",
                "M5.5 5.5H10.5V10.5H5.5Z",
            ),
        "three_bars" to
            listOf(
                "M4 4V12",
                "M8 4V12",
                "M12 4V12",
            ),
        "stairs" to
            listOf(
                "M3 12H6V9H9V6H12V3",
            ),
        "t_shape" to
            listOf(
                "M3 4H13",
                "M8 4V13",
            ),
        "u_shape" to
            listOf(
                "M4 3V9.5a4 4 0 0 0 8 0V3",
            ),
        "star6" to
            listOf(
                "M8 2.5L13 11.5H3Z",
                "M8 13.5L13 4.5H3Z",
            ),
        "triangle_down" to
            listOf(
                "M2.2 3H13.8L8 13.5Z",
            ),
        "triangle_right" to
            listOf(
                "M3 3V13L13 8Z",
            ),
        "half_square" to
            listOf(
                "M3 3H8V13H3Z",
            ),
        "sphere" to
            listOf(
                "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
                "M2.8 6.5c1.2 1 3.2 1.6 5.2 1.6s4 -0.6 5.2 -1.6",
                "M2.8 9.5c1.2 -1 3.2 -1.6 5.2 -1.6s4 0.6 5.2 1.6",
            ),
        "brackets" to
            listOf(
                "M6 3H4V13H6",
                "M10 3H12V13H10",
            ),
        "arrow_up" to
            listOf(
                "M8 13V3",
                "M4 7L8 3L12 7",
            ),
        "arrow_right" to
            listOf(
                "M3 8H13",
                "M9 4L13 8L9 12",
            ),
        "arrow_diagonal" to
            listOf(
                "M3 13L13 3",
                "M7 3H13V9",
            ),
        "checker" to
            listOf(
                "M3 3H8V8H3Z",
                "M8 8H13V13H8Z",
            ),
        "smile" to
            listOf(
                "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
                "M5.9 6.3V6.6",
                "M10.1 6.3V6.6",
                "M5.4 9.5a3 3 0 0 0 5.2 0",
            ),
        "smile_heart" to
            listOf(
                "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
                "M5.9 7.2L4.9 6.2a0.6 0.6 0 0 1 1 -0.4a0.6 0.6 0 0 1 1 0.4Z",
                "M10.1 7.2L9.1 6.2a0.6 0.6 0 0 1 1 -0.4a0.6 0.6 0 0 1 1 0.4Z",
                "M5.6 9.8a2.8 2.8 0 0 0 4.8 0",
            ),
        "smile_wink" to
            listOf(
                "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
                "M5.8 6.3V6.6",
                "M9.2 6.5H11",
                "M5.4 9.4a3 3 0 0 0 5.2 0",
                "M7.2 10.7v1.1a0.8 0.8 0 0 0 1.6 0v-1.1",
            ),
        "skull" to
            listOf(
                "M4 10.2V7.2a4 4 0 1 1 8 0v3h-1.6v2.3H5.6V10.2Z",
                "M5.5 7.4a0.7 0.7 0 1 0 1.4 0a0.7 0.7 0 1 0 -1.4 0Z",
                "M9.1 7.4a0.7 0.7 0 1 0 1.4 0a0.7 0.7 0 1 0 -1.4 0Z",
                "M7.2 10.7v1.8",
                "M8.8 10.7v1.8",
            ),
        "robot" to
            listOf(
                "M8 2.2V4.2",
                "M4.2 4.2H11.8a1.2 1.2 0 0 1 1.2 1.2V11.2a1.2 1.2 0 0 1 -1.2 1.2H4.2a1.2 " +
                    "1.2 0 0 1 -1.2 -1.2V5.4a1.2 1.2 0 0 1 1.2 -1.2Z",
                "M2 7.2V9.4",
                "M14 7.2V9.4",
                "M6 7.3V7.6",
                "M10 7.3V7.6",
                "M6.2 10.1H9.8",
            ),
        "alien" to
            listOf(
                "M5.2 2.8L6.2 4.5",
                "M10.8 2.8L9.8 4.5",
                "M3.5 6.5V5.2H5.2V4.5H10.8V5.2H12.5V6.5H13.8V10.5H12.2V8.8H10.5V11H5.5V8." +
                    "8H3.8V10.5H2.2V6.5Z",
                "M6 6.8V7.6",
                "M10 6.8V7.6",
                "M5.5 12.8H7",
                "M9 12.8H10.5",
            ),
        "brain" to
            listOf(
                "M8 3.2C5.2 2.8 3 4.6 3.4 7C2.5 8.2 3 10.4 4.5 11.2C5 12.8 7 13.2 8 12V3." +
                    "2Z",
                "M8 3.2C10.8 2.8 13 4.6 12.6 7C13.5 8.2 13 10.4 11.5 11.2C11 12.8 9 13.2 " +
                    "8 12",
                "M5.4 6.2c0.8 0 1.2 0.6 1.2 1.2",
                "M10.6 6.2c-0.8 0 -1.2 0.6 -1.2 1.2",
            ),
        "thumbs_up" to
            listOf(
                "M2.5 7.2H5.2V13.2H2.5Z",
                "M5.2 7.2L7.5 2.8a1.2 1.2 0 0 1 2.2 0.7V6.2h2.8a1.2 1.2 0 0 1 1.2 1.4l-0." +
                    "8 4.5a1.3 1.3 0 0 1 -1.3 1.1H5.2",
            ),
        "heart" to
            listOf(
                "M8 13.2L3.2 8.4a3 3 0 0 1 4.8 -3.6a3 3 0 0 1 4.8 3.6Z",
            ),
        "heartbeat" to
            listOf(
                "M8 13.2L3.2 8.4a3 3 0 0 1 4.8 -3.6a3 3 0 0 1 4.8 3.6Z",
                "M3.8 8H6.1L7.2 6.2L8.7 9.8L9.8 8H12.2",
            ),
        "user" to
            listOf(
                "M5.6 5.2a2.4 2.4 0 1 0 4.8 0a2.4 2.4 0 1 0 -4.8 0Z",
                "M3.2 13.5a4.8 4 0 0 1 9.6 0",
            ),
        "users" to
            listOf(
                "M4.2 5.4a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z",
                "M2.2 13.2a4 3.4 0 0 1 8 0",
                "M10.2 4.6a1.8 1.8 0 0 1 0 3.6",
                "M11.4 9.8a3.2 3 0 0 1 2.4 3.4",
            ),
        "sun" to
            listOf(
                "M5.4 8a2.6 2.6 0 1 0 5.2 0a2.6 2.6 0 1 0 -5.2 0Z",
                "M8 2L8 3.4",
                "M8 12.6L8 14",
                "M2 8L3.4 8",
                "M12.6 8L14 8",
                "M3.8 3.8L4.8 4.8",
                "M11.2 11.2L12.2 12.2",
                "M12.2 3.8L11.2 4.8",
                "M4.8 11.2L3.8 12.2",
            ),
        "moon" to
            listOf(
                "M11.6 10.6a4.8 4.8 0 0 1 -6.2 -6.2a5.2 5.2 0 1 0 6.2 6.2Z",
                "M11.8 3.2V5.4",
                "M10.7 4.3H12.9",
            ),
        "star" to
            listOf(
                "M8 2.2L9.8 5.9L13.8 6.5L10.9 9.3L11.6 13.3L8 11.4L4.4 13.3L5.1 9.3L2.2 6" +
                    ".5L6.2 5.9Z",
            ),
        "cloud" to
            listOf(
                "M4.8 12.2h6.8a2.5 2.5 0 0 0 0.4 -5a3.5 3.5 0 0 0 -6.7 -0.8a2.7 2.7 0 0 0" +
                    " -0.5 5.8Z",
            ),
        "cloud_lightning" to
            listOf(
                "M4.5 10.4a2.4 2.4 0 0 1 0.3 -4.8a3.4 3.4 0 0 1 6.5 -0.7a2.3 2.3 0 0 1 0." +
                    "4 4.5",
                "M8.6 8.2L6.6 11H8.8L7.4 13.8",
            ),
        "umbrella" to
            listOf(
                "M2.5 8.5a5.5 5.5 0 0 1 11 0Z",
                "M8 8.5v3.8a1.4 1.4 0 0 1 -2.8 0",
                "M8 2.2V3",
            ),
        "lightning" to
            listOf(
                "M9 2L4 9h4l-1 5l5 -7H8Z",
            ),
        "flame" to
            listOf(
                "M8.3 2.2c1.8 2 3.8 4.1 3.8 6.7a4.1 4.1 0 0 1 -8.2 0c0 -1.6 0.8 -3 1.7 -4" +
                    "c0 1.2 0.7 1.9 1.5 1.9c-0.3 -1.6 0.2 -3.3 1.2 -4.6Z",
            ),
        "leaf" to
            listOf(
                "M13 3c-5.5 0 -9.5 3 -9.5 8c0 0.7 0.1 1.4 0.4 2c5 0 9.1 -4 9.1 -10Z",
                "M3 13l5.5 -5.5",
            ),
        "feather" to
            listOf(
                "M13.2 2.8c-2.8 0 -6.5 1.8 -8.2 5.4l-1.5 3.6l3.6 -1.5c3.6 -1.7 5.4 -5.4 6" +
                    ".1 -7.5Z",
                "M2.5 13.5L10.5 5.5",
            ),
        "tree" to
            listOf(
                "M5.5 9.8a2.5 2.5 0 0 1 -0.6 -4.8a3.2 3.2 0 0 1 6.2 0a2.5 2.5 0 0 1 -0.6 " +
                    "4.8Z",
                "M8 9.8V13.8",
                "M6.2 13.8H9.8",
            ),
        "palm" to
            listOf(
                "M8.2 13.8c0 -2.8 0.4 -5.2 1 -7.5",
                "M9.2 6.3c-1.8 -1.6 -4.2 -1.6 -5.8 -0.2",
                "M9.2 6.3c-1.5 -2.2 -3.4 -3.2 -5.2 -2.8",
                "M9.2 6.3c1.6 -1.8 3.6 -1.8 4.8 -0.4",
                "M9.2 6.3c1.8 -0.5 3.2 0.6 3.6 2.2",
            ),
        "burger" to
            listOf(
                "M3 7a5 4 0 0 1 10 0Z",
                "M2.5 9.2H13.5",
                "M3.4 11.4H12.6a1.4 1.4 0 0 1 -1.4 1.4H4.8a1.4 1.4 0 0 1 -1.4 -1.4Z",
            ),
        "pizza" to
            listOf(
                "M8 2.5L13.2 12.8a9 9 0 0 1 -10.4 0Z",
                "M4.2 10.4a8 8 0 0 0 7.6 0",
                "M7.2 7.2a0.6 0.6 0 1 0 1.2 0a0.6 0.6 0 1 0 -1.2 0Z",
                "M8.6 9.5a0.6 0.6 0 1 0 1.2 0a0.6 0.6 0 1 0 -1.2 0Z",
            ),
        "bowl" to
            listOf(
                "M2.6 8.2H13.4a5.4 5.2 0 0 1 -10.8 0Z",
                "M9.2 3L7.2 8.2",
                "M11.6 3.5L8.6 8.2",
            ),
        "cookie" to
            listOf(
                "M13.3 8.6a5.4 5.4 0 1 1 -4.7 -6a2 2 0 0 0 2.3 2.5a2 2 0 0 0 2.4 3.5Z",
                "M6.2 6.5V6.7",
                "M5.8 10V10.2",
                "M9.4 9.5V9.7",
            ),
        "coffee" to
            listOf(
                "M3.2 6.5H10.8V10.4a3.4 3.4 0 0 1 -3.4 3.4H6.6a3.4 3.4 0 0 1 -3.4 -3.4Z",
                "M10.8 7.4h1.3a1.4 1.4 0 0 1 0 2.8h-1.3",
                "M5.6 2.6v1.8",
                "M8.4 2.6v1.8",
            ),
        "cup" to
            listOf(
                "M4 4.8H12",
                "M5.2 4.8L5.7 3H10.3L10.8 4.8",
                "M4.7 4.8L5.6 13.2H10.4L11.3 4.8",
                "M5 7.8H11",
            ),
        "gift" to
            listOf(
                "M2.5 5.4H13.5V7.6H2.5Z",
                "M3.5 7.6H12.5V13.4H3.5Z",
                "M8 5.4V13.4",
                "M8 5.4C6.5 5.4 5.2 4.5 5.2 3.6a1.3 1.3 0 0 1 2.4 -0.4L8 5.4L8.4 3.2a1.3 " +
                    "1.3 0 0 1 2.4 0.4C10.8 4.5 9.5 5.4 8 5.4Z",
            ),
        "soccer" to
            listOf(
                "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
                "M8 5.8L10.1 7.3L9.3 9.7H6.7L5.9 7.3Z",
                "M8 2.5V5.8",
                "M10.1 7.3L13.1 6.3",
                "M5.9 7.3L2.9 6.3",
                "M9.3 9.7L11.2 12.4",
                "M6.7 9.7L4.8 12.4",
            ),
        "basketball" to
            listOf(
                "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
                "M8 2.5V13.5",
                "M2.5 8H13.5",
                "M4.4 3.9a5.2 5.2 0 0 1 0 8.2",
                "M11.6 3.9a5.2 5.2 0 0 0 0 8.2",
            ),
        "dumbbell" to
            listOf(
                "M5.2 8H10.8",
                "M4 4.8V11.2",
                "M12 4.8V11.2",
                "M2.4 5.8V10.2",
                "M13.6 5.8V10.2",
            ),
        "runner" to
            listOf(
                "M9.2 3.2a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0 -2.4 0Z",
                "M4.5 7.2L7 5.8L9.6 6.6L11.8 5.6",
                "M8.8 6.4L7.4 9.5L4.4 11.4",
                "M7.4 9.5L10.4 10.6L11.2 13.5",
            ),
        "wand" to
            listOf(
                "M3 13L12 4",
                "M5 3.5V5.5",
                "M4 4.5H6",
                "M12 10.5V12.5",
                "M11 11.5H13",
            ),
        "joystick" to
            listOf(
                "M3 10.5H13V13.2H3Z",
                "M8 5.5V10.5",
                "M6.3 3.8a1.7 1.7 0 1 0 3.4 0a1.7 1.7 0 1 0 -3.4 0Z",
                "M10.8 9.2H12.2",
            ),
        "dice" to
            listOf(
                "M4 2.5H12a1.5 1.5 0 0 1 1.5 1.5V12a1.5 1.5 0 0 1 -1.5 1.5H4a1.5 1.5 0 0 " +
                    "1 -1.5 -1.5V4a1.5 1.5 0 0 1 1.5 -1.5Z",
                "M5.6 5.6V5.8",
                "M10.4 5.6V5.8",
                "M8 7.9V8.1",
                "M5.6 10.2V10.4",
                "M10.4 10.2V10.4",
            ),
        "music" to
            listOf(
                "M6.2 11.5V4.2L12.6 3V10.2",
                "M3.8 11.5a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0 -2.4 0Z",
                "M10.2 10.2a1.2 1.2 0 1 0 2.4 0a1.2 1.2 0 1 0 -2.4 0Z",
            ),
        "paint_roller" to
            listOf(
                "M3.5 3H11.5V6.2H3.5Z",
                "M11.5 4.6H13V8.2L8 9.2V10.6",
                "M7.2 10.6H8.8V13.6H7.2Z",
            ),
        "binoculars" to
            listOf(
                "M3 10.2a2.1 2.1 0 1 0 4.2 0a2.1 2.1 0 1 0 -4.2 0Z",
                "M8.8 10.2a2.1 2.1 0 1 0 4.2 0a2.1 2.1 0 1 0 -4.2 0Z",
                "M3.3 9.2L4.6 4H6.8V8.2",
                "M12.7 9.2L11.4 4H9.2V8.2",
                "M6.8 6.2H9.2",
            ),
        "gavel" to
            listOf(
                "M7.5 3L11.2 6.7L9.3 8.6L5.6 4.9Z",
                "M7.4 6.8L3.2 11",
                "M9 13H13.5",
            ),
        "house" to
            listOf(
                "M2.5 7.5L8 2.8l5.5 4.7",
                "M4.2 6.3v6.9h7.6V6.3",
                "M6.8 13.2V9.7h2.4v3.5",
            ),
        "flag" to
            listOf(
                "M4 2.5L4 13.8",
                "M4 3h8.4l-2 3l2 3H4",
            ),
        "globe" to
            listOf(
                "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
                "M2.5 8H13.5",
                "M8 2.5a2.8 5.5 0 0 0 0 11a2.8 5.5 0 0 0 0 -11Z",
            ),
        "compass" to
            listOf(
                "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
                "M10.4 5.6L8.8 8.8L5.6 10.4L7.2 7.2Z",
            ),
        "mountain" to
            listOf(
                "M2.2 13L7 4.2L10.4 10.6L11.8 8.2L13.8 13Z",
                "M5.4 7.2L7 8.4L8.6 7.2",
            ),
        "castle" to
            listOf(
                "M3 13.2V4.5H5V6.2H7V4.5H9V6.2H11V4.5H13V13.2Z",
                "M6.8 13.2V10.4a1.2 1.2 0 0 1 2.4 0v2.8",
            ),
        "building" to
            listOf(
                "M2.5 6.2L8 2.8L13.5 6.2Z",
                "M2.8 13.2H13.2",
                "M4.5 6.2V13.2",
                "M8 6.2V13.2",
                "M11.5 6.2V13.2",
            ),
        "store" to
            listOf(
                "M2.5 6.5L3.6 3.2H12.4L13.5 6.5",
                "M2.5 6.5a1.8 1.8 0 0 0 3.6 0a1.8 1.8 0 0 0 3.8 0a1.8 1.8 0 0 0 3.6 0",
                "M3.8 8.2V13.2H12.2V8.2",
            ),
        "car" to
            listOf(
                "M2.6 10.8V8.2L4.2 5H11.8L13.4 8.2V10.8H2.6Z",
                "M4 10.8V12.6",
                "M12 10.8V12.6",
                "M4.6 8.2H5.8",
                "M10.2 8.2H11.4",
            ),
        "bike" to
            listOf(
                "M2.2 11a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0Z",
                "M9.4 11a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0Z",
                "M4.4 11L7.4 6.5H10.5L11.6 11",
                "M7.4 6.5L8 11H4.4",
                "M6 5.2H7.6",
                "M9.8 5.2H11.4",
            ),
        "plane" to
            listOf(
                "M13.2 2.8L9.5 6.5L11.6 12.2L10.2 13.4L7.4 8.6L5 11L5.4 12.8L4.2 13.6L3.4" +
                    " 11.6L1.8 10.8L2.6 9.6L4.4 10L6.8 7.6L2.4 4.8L3.6 3.4L9.2 5.5Z",
            ),
        "rocket" to
            listOf(
                "M8 2.2c2.2 1.8 3 4.6 2.6 7.8H5.4c-0.4 -3.2 0.4 -6 2.6 -7.8Z",
                "M5.4 8.2L3.2 10.4V11.8L5.6 10.6",
                "M10.6 8.2L12.8 10.4V11.8L10.4 10.6",
                "M7 6.5a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z",
                "M6.6 12.2L8 13.8L9.4 12.2",
            ),
        "hourglass" to
            listOf(
                "M4 2.5L12 2.5",
                "M4 13.5L12 13.5",
                "M4.8 2.5v2.2L8 8l3.2 -3.3V2.5M4.8 13.5v-2.2L8 8l3.2 3.3v2.2",
            ),
        "currency" to
            listOf(
                "M4.9 8a3.1 3.1 0 1 0 6.2 0a3.1 3.1 0 1 0 -6.2 0Z",
                "M3.4 3.4L5.6 5.6",
                "M12.6 3.4L10.4 5.6",
                "M3.4 12.6L5.6 10.4",
                "M12.6 12.6L10.4 10.4",
            ),
        "crown" to
            listOf(
                "M2.5 12L3.5 5.2L6.2 8L8 4.2L9.8 8L12.5 5.2L13.5 12Z",
            ),
        "graduation" to
            listOf(
                "M2 6.8L8 4L14 6.8L8 9.6Z",
                "M4.8 8.2V11.4c0 0.9 1.4 1.6 3.2 1.6s3.2 -0.7 3.2 -1.6V8.2",
                "M13 7.3V11",
            ),
        "clock" to
            listOf(
                "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
                "M8 4.8V8L10.4 9.4",
            ),
        "bell" to
            listOf(
                "M4.2 10.6V7.2a3.8 3.8 0 0 1 7.6 0v3.4l1.2 1.4H3Z",
                "M6.8 12a1.2 1.2 0 0 0 2.4 0",
            ),
        "lightbulb" to
            listOf(
                "M6 10.4V9.4c-1.1 -0.8 -1.8 -2 -1.8 -3.4a3.8 3.8 0 1 1 7.6 0c0 1.4 -0.7 2" +
                    ".6 -1.8 3.4v1Z",
                "M6.3 12.1H9.7",
                "M6.8 13.6H9.2",
            ),
        "book" to
            listOf(
                "M8 4.4c-1.4 -0.9 -3.4 -1 -5 -0.6v8.4c1.6 -0.4 3.6 -0.3 5 0.6c1.4 -0.9 3." +
                    "4 -1 5 -0.6V3.8c-1.6 -0.4 -3.6 -0.3 -5 0.6Z",
                "M8 4.4V12.8",
            ),
        "bookmark" to
            listOf(
                "M4.5 2.5H11.5V13.5L8 10.8L4.5 13.5Z",
            ),
        "tag" to
            listOf(
                "M3 3H7.8L13.2 8.4L8.4 13.2L3 7.8Z",
                "M5.4 6a0.6 0.6 0 1 0 1.2 0a0.6 0.6 0 1 0 -1.2 0Z",
            ),
        "credit_card" to
            listOf(
                "M3.2 4.2H12.8a1.2 1.2 0 0 1 1.2 1.2V10.6a1.2 1.2 0 0 1 -1.2 1.2H3.2a1.2 " +
                    "1.2 0 0 1 -1.2 -1.2V5.4a1.2 1.2 0 0 1 1.2 -1.2Z",
                "M2 7H14",
            ),
        "mail" to
            listOf(
                "M3.2 3.8H12.8a1.2 1.2 0 0 1 1.2 1.2V11a1.2 1.2 0 0 1 -1.2 1.2H3.2a1.2 1." +
                    "2 0 0 1 -1.2 -1.2V5a1.2 1.2 0 0 1 1.2 -1.2Z",
                "M2.4 5L8 8.8L13.6 5",
            ),
        "inbox" to
            listOf(
                "M2.5 9.2L4.2 3.4H11.8L13.5 9.2V12.6H2.5Z",
                "M2.5 9.2H5.8L6.6 10.6H9.4L10.2 9.2H13.5",
            ),
        "box" to
            listOf(
                "M8 2.2L13.2 5V11L8 13.8L2.8 11V5Z",
                "M2.8 5L8 7.8L13.2 5",
                "M8 7.8V13.8",
            ),
        "pencil" to
            listOf(
                "M11.2 2.8L13.2 4.8L5.4 12.6L2.8 13.2L3.4 10.6Z",
                "M9.6 4.4L11.6 6.4",
            ),
        "briefcase" to
            listOf(
                "M3.2 5.4H12.8a1.2 1.2 0 0 1 1.2 1.2V12a1.2 1.2 0 0 1 -1.2 1.2H3.2a1.2 1." +
                    "2 0 0 1 -1.2 -1.2V6.6a1.2 1.2 0 0 1 1.2 -1.2Z",
                "M6 5.4V3.8a1 1 0 0 1 1 -1H9a1 1 0 0 1 1 1V5.4",
            ),
        "lock" to
            listOf(
                "M4 7.4H12a1 1 0 0 1 1 1V12.4a1 1 0 0 1 -1 1H4a1 1 0 0 1 -1 -1V8.4a1 1 0 " +
                    "0 1 1 -1Z",
                "M5.4 7.4V5.2a2.6 2.6 0 0 1 5.2 0V7.4",
            ),
        "shield" to
            listOf(
                "M8 2.4L13 4.4V7.8c0 3.2 -2.1 5 -5 5.8c-2.9 -0.8 -5 -2.6 -5 -5.8V4.4Z",
            ),
        "wrench" to
            listOf(
                "M10.4 3a3.2 3.2 0 0 0 -3.2 4.3L3 11.5a1.2 1.2 0 0 0 1.7 1.7L8.9 9a3.2 3." +
                    "2 0 0 0 4.3 -3.2l-1.9 1.9l-1.6 -1.6l1.9 -1.9A3.2 3.2 0 0 0 10.4 3Z",
            ),
        "flask" to
            listOf(
                "M6.2 2.6H9.8",
                "M7 2.6V6.2L3.4 12.2a1 1 0 0 0 0.8 1.5H11.8a1 1 0 0 0 0.8 -1.5L9 6.2V2.6",
                "M5.2 10.2H10.8",
            ),
        "dna" to
            listOf(
                "M4.5 2.4c0 3.4 7 3.4 7 5.6s-7 2.2 -7 5.6",
                "M11.5 2.4c0 3.4 -7 3.4 -7 5.6s7 2.2 7 5.6",
                "M5.4 4.2H10.6",
                "M5.4 11.8H10.6",
            ),
        "pill" to
            listOf(
                "M6.6 12.8l6.2 -6.2a2.4 2.4 0 0 0 -3.4 -3.4L3.2 9.4a2.4 2.4 0 0 0 3.4 3.4" +
                    "Z",
                "M6.3 6.3L9.7 9.7",
            ),
        "first_aid" to
            listOf(
                "M3.2 5.4H12.8a1.2 1.2 0 0 1 1.2 1.2V12a1.2 1.2 0 0 1 -1.2 1.2H3.2a1.2 1." +
                    "2 0 0 1 -1.2 -1.2V6.6a1.2 1.2 0 0 1 1.2 -1.2Z",
                "M6 5.4V3.8H10V5.4",
                "M8 7.5V11.1",
                "M6.2 9.3H9.8",
            ),
        "cart" to
            listOf(
                "M2 3H3.8L5.4 10.2H12.2L13.6 5.2H4.3",
                "M5.4 12.6a0.8 0.8 0 1 0 1.6 0a0.8 0.8 0 1 0 -1.6 0Z",
                "M10.4 12.6a0.8 0.8 0 1 0 1.6 0a0.8 0.8 0 1 0 -1.6 0Z",
            ),
        "power" to
            listOf(
                "M8 2.2L8 7.5",
                "M4.6 4.4a5.2 5.2 0 1 0 6.8 0",
            ),
        "terminal" to
            listOf(
                "M3.2 3H12.8a1.2 1.2 0 0 1 1.2 1.2V11.8a1.2 1.2 0 0 1 -1.2 1.2H3.2a1.2 1." +
                    "2 0 0 1 -1.2 -1.2V4.2a1.2 1.2 0 0 1 1.2 -1.2Z",
                "M4.8 6.4L6.8 8.2L4.8 10",
                "M8.2 10H11.2",
            ),
        "code" to
            listOf(
                "M5.4 5.2L2.4 8L5.4 10.8",
                "M10.6 5.2L13.6 8L10.6 10.8",
                "M9.1 4L6.9 12",
            ),
        "cpu" to
            listOf(
                "M4.8 4.8H11.2V11.2H4.8Z",
                "M6.8 6.8H9.2V9.2H6.8Z",
                "M6.5 2.5V4.8",
                "M9.5 2.5V4.8",
                "M6.5 11.2V13.5",
                "M9.5 11.2V13.5",
                "M2.5 6.5H4.8",
                "M2.5 9.5H4.8",
                "M11.2 6.5H13.5",
                "M11.2 9.5H13.5",
            ),
        "database" to
            listOf(
                "M3.5 4.8a4.5 1.8 0 1 0 9 0a4.5 1.8 0 1 0 -9 0Z",
                "M3.5 4.8V11.2a4.5 1.8 0 0 0 9 0V4.8",
                "M3.5 8a4.5 1.8 0 0 0 9 0",
            ),
        "server" to
            listOf(
                "M2.5 3.2H13.5V7H2.5Z",
                "M2.5 9H13.5V12.8H2.5Z",
                "M4.6 5.1H5.2",
                "M4.6 10.9H5.2",
            ),
        "laptop" to
            listOf(
                "M3.6 3.5H12.4V10H3.6Z",
                "M2 12.2H14",
            ),
        "monitor" to
            listOf(
                "M2.5 3H13.5V10H2.5Z",
                "M8 10V13",
                "M5.5 13H10.5",
            ),
        "smartphone" to
            listOf(
                "M5.2 2.4H10.8a1 1 0 0 1 1 1V12.6a1 1 0 0 1 -1 1H5.2a1 1 0 0 1 -1 -1V3.4a" +
                    "1 1 0 0 1 1 -1Z",
                "M7.2 11.4H8.8",
            ),
        "watch" to
            listOf(
                "M4.8 4.8H11.2a1 1 0 0 1 1 1V10.2a1 1 0 0 1 -1 1H4.8a1 1 0 0 1 -1 -1V5.8a" +
                    "1 1 0 0 1 1 -1Z",
                "M6 4.8L6.4 2.4H9.6L10 4.8",
                "M6 11.2L6.4 13.6H9.6L10 11.2",
            ),
        "headphones" to
            listOf(
                "M3 10.5V8a5 5 0 0 1 10 0v2.5",
                "M3 8.8h1.5a1 1 0 0 1 1 1V12a1 1 0 0 1 -1 1H4a1 1 0 0 1 -1 -1Z",
                "M13 8.8h-1.5a1 1 0 0 0 -1 1V12a1 1 0 0 0 1 1h0.5a1 1 0 0 0 1 -1Z",
            ),
        "mic" to
            listOf(
                "M6.2 4.3a1.8 1.8 0 0 1 3.6 0v3.4a1.8 1.8 0 0 1 -3.6 0Z",
                "M4.2 7.5a3.8 3.8 0 0 0 7.6 0",
                "M8 11.3V13.6",
                "M6 13.6H10",
            ),
        "camera" to
            listOf(
                "M2.5 5.2H5L6 3.5H10L11 5.2H13.5V12.4H2.5Z",
                "M6 8.8a2 2 0 1 0 4 0a2 2 0 1 0 -4 0Z",
            ),
        "wifi" to
            listOf(
                "M2.6 6a7.8 7.8 0 0 1 10.8 0",
                "M4.6 8.6a4.9 4.9 0 0 1 6.8 0",
                "M6.6 11.1a2 2 0 0 1 2.8 0",
                "M7.6 13.2H8.4",
            ),
        "bluetooth" to
            listOf(
                "M5 5.2L11 10.4L8 13V3L11 5.6L5 10.8",
            ),
        "router" to
            listOf(
                "M2.5 9.2H13.5V13H2.5Z",
                "M5 9.2V5.2",
                "M11 9.2V5.2",
                "M3.8 4.4a1.8 1.8 0 0 1 2.4 0",
                "M9.8 4.4a1.8 1.8 0 0 1 2.4 0",
            ),
        "plug" to
            listOf(
                "M6 2.5V5.4",
                "M10 2.5V5.4",
                "M4.5 5.4H11.5V8a3.5 3.5 0 0 1 -7 0Z",
                "M8 11.5V13.8",
            ),
        "bug" to
            listOf(
                "M5.2 6.8a2.8 2.8 0 0 1 5.6 0v2.8a2.8 2.8 0 0 1 -5.6 0Z",
                "M6.2 4.3L5 2.8",
                "M9.8 4.3L11 2.8",
                "M2.6 6.8H5.2",
                "M2.6 9.4H5.2",
                "M10.8 6.8H13.4",
                "M10.8 9.4H13.4",
            ),
        "android" to
            listOf(
                "M4 9.5a4 4 0 0 1 8 0Z",
                "M5.6 4.8L6.6 6.2",
                "M10.4 4.8L9.4 6.2",
                "M6.2 8V8.3",
                "M9.8 8V8.3",
                "M4 11.5H12",
            ),
        "apple" to
            listOf(
                "M11.8 6.6c-0.8 -0.6 -1.8 -0.5 -2.6 0c-0.7 0.4 -1.6 0.4 -2.4 0c-1.2 -0.6 " +
                    "-2.6 0.1 -3.1 1.5c-0.7 2 0.2 5.2 1.8 5.2c0.6 0 1 -0.4 1.8 -0.4s1.2 0.4 1" +
                    ".8 0.4c1.3 0 2.2 -1.9 2.6 -3.3a2 2 0 0 1 -1.1 -1.8c0 -0.7 0.4 -1.3 1.2 -" +
                    "1.6Z",
                "M8.2 4.4c0.1 -1 0.8 -1.8 1.8 -2c0 1 -0.7 1.9 -1.8 2Z",
            ),
        "chrome" to
            listOf(
                "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
                "M5.8 8a2.2 2.2 0 1 0 4.4 0a2.2 2.2 0 1 0 -4.4 0Z",
                "M8 5.8H13",
                "M6.1 9.1L3.6 4.8",
                "M9.9 9.1L7.4 13.4",
            ),
        "discord" to
            listOf(
                "M4.2 4.8c1.1 -0.5 2.4 -0.7 3.8 -0.7s2.7 0.2 3.8 0.7l1.2 5.8c-1.1 0.8 -2." +
                    "3 1.3 -3.5 1.5l-0.7 -1.2M7.2 10.9l-0.7 1.2c-1.2 -0.2 -2.4 -0.7 -3.5 -1.5" +
                    "Z",
                "M6.1 8.2V8.5",
                "M9.9 8.2V8.5",
            ),
        "figma" to
            listOf(
                "M6.2 2.6H9.8a1.8 1.8 0 0 1 0 3.6H6.2a1.8 1.8 0 0 1 0 -3.6Z",
                "M8 2.6V9.8",
                "M8 6.2H6.2a1.8 1.8 0 0 0 0 3.6H8",
                "M8 9.8H6.2a1.8 1.8 0 1 0 1.8 1.8Z",
                "M8 8a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0 -3.6 0Z",
            ),
        "github" to
            listOf(
                "M6 13.2v-1.6c-1.8 0.4 -2.2 -0.8 -2.2 -0.8c-0.3 -0.7 -0.8 -0.9 -0.8 -0.9c" +
                    "-0.6 -0.4 0.1 -0.4 0.1 -0.4c0.7 0.1 1.1 0.7 1.1 0.7c0.6 1 1.5 0.7 1.9 0." +
                    "5c0.1 -0.4 0.3 -0.7 0.4 -0.9c-1.6 -0.2 -3.2 -0.8 -3.2 -3.4c0 -0.7 0.3 -1" +
                    ".4 0.7 -1.8c-0.1 -0.2 -0.3 -0.9 0.1 -1.8c0 0 0.6 -0.2 1.9 0.7a6.6 6.6 0 " +
                    "0 1 3.8 0c1.3 -0.9 1.9 -0.7 1.9 -0.7c0.4 0.9 0.2 1.6 0.1 1.8c0.4 0.4 0.7" +
                    " 1.1 0.7 1.8c0 2.6 -1.6 3.2 -3.2 3.4c0.3 0.2 0.5 0.7 0.5 1.4v2",
            ),
        "gitlab" to
            listOf(
                "M8 13.2L2.5 9.2L4.2 3.4L6.2 7.2H9.8L11.8 3.4L13.5 9.2Z",
            ),
        "linear" to
            listOf(
                "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
                "M3.4 5.8L10.2 12.6",
                "M2.8 8.4L7.6 13.2",
                "M5.6 3.4L12.6 10.4",
            ),
        "notion" to
            listOf(
                "M3.2 2.8H12.8V13.2H3.2Z",
                "M5.5 10.6V5.4L10.5 10.6V5.4",
            ),
        "openai" to
            listOf(
                "M8 2.4a2.3 2.3 0 0 1 2.2 1.6l2.4 1.4a2.3 2.3 0 0 1 0.2 3.8l-0.2 2.6a2.3 " +
                    "2.3 0 0 1 -3.3 1.4l-2.6 0.4a2.3 2.3 0 0 1 -3.1 -2.2l-0.8 -2.5a2.3 2.3 0 " +
                    "0 1 1.4 -3.5l1.5 -2.2A2.3 2.3 0 0 1 8 2.4Z",
                "M8 5.8L9.9 6.9V9.1L8 10.2L6.1 9.1V6.9Z",
            ),
        "claude" to
            listOf(
                "M8 2.2V13.8",
                "M2.2 8H13.8",
                "M3.9 3.9L12.1 12.1",
                "M12.1 3.9L3.9 12.1",
            ),
        "slack" to
            listOf(
                "M6.4 2.6V6.4H2.6",
                "M9.6 2.6V6.4H13.4",
                "M6.4 13.4V9.6H2.6",
                "M9.6 13.4V9.6H13.4",
            ),
        "chart_bar" to
            listOf(
                "M3.8 13V9.5",
                "M8 13V3.2",
                "M12.2 13V6.5",
            ),
        "chart_pie" to
            listOf(
                "M13.3 9.2a5.4 5.4 0 1 1 -5.9 -6.6V8Z",
                "M10.2 2.6a4.8 4.8 0 0 1 3.2 3.2H10.2Z",
            ),
        "gauge" to
            listOf(
                "M2.8 11.4a5.5 5.5 0 1 1 10.4 0",
                "M8 10.4L10.6 6.8",
                "M7 10.4a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z",
            ),
        "chat" to
            listOf(
                "M3.5 3.4H12.5a1.2 1.2 0 0 1 1.2 1.2V10.2a1.2 1.2 0 0 1 -1.2 1.2H6.4L3.2 " +
                    "13.6V11.4a1.2 1.2 0 0 1 -0.9 -1.2V4.6a1.2 1.2 0 0 1 1.2 -1.2Z",
            ),
        "quote" to
            listOf(
                "M3.2 7.5H6.5V11H3.5V7.5c0 -2 1.2 -3.4 2.8 -3.8",
                "M9.5 7.5H12.8V11H9.8V7.5c0 -2 1.2 -3.4 2.8 -3.8",
            ),
        "checklist" to
            listOf(
                "M2.8 4.5L3.8 5.5L5.8 3.5",
                "M7.6 4.5H13.2",
                "M2.8 8L3.8 9L5.8 7",
                "M7.6 8H13.2",
                "M2.8 11.5L3.8 12.5L5.8 10.5",
                "M7.6 11.5H13.2",
            ),
        "calendar" to
            listOf(
                "M3.2 4H12.8a1 1 0 0 1 1 1V12.5a1 1 0 0 1 -1 1H3.2a1 1 0 0 1 -1 -1V5a1 1 " +
                    "0 0 1 1 -1Z",
                "M5.6 2.5V4",
                "M10.4 2.5V4",
                "M2.2 7H13.8",
            ),
        "settings" to
            listOf(
                "M6.8 2.4H9.2L9.7 3.9L11.1 4.5L12.5 3.8L13.7 5.8L12.4 6.9V9.1L13.7 10.2L1" +
                    "2.5 12.2L11.1 11.5L9.7 12.1L9.2 13.6H6.8L6.3 12.1L4.9 11.5L3.5 12.2L2.3 " +
                    "10.2L3.6 9.1V6.9L2.3 5.8L3.5 3.8L4.9 4.5L6.3 3.9Z",
                "M6.2 8a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0 -3.6 0Z",
            ),
        "link" to
            listOf(
                "M6.6 9.4l2.8 -2.8",
                "M9.5 10.1l-1.4 1.4a2.4 2.4 0 0 1 -3.4 -3.4l1.4 -1.4",
                "M6.5 5.9l1.4 -1.4a2.4 2.4 0 0 1 3.4 3.4l-1.4 1.4",
            ),
        "refresh" to
            listOf(
                "M12.5 6.4a4.8 4.8 0 0 0 -8.4 -1.4",
                "M10.4 6.4H13V3.8",
                "M3.5 9.6a4.8 4.8 0 0 0 8.4 1.4",
                "M5.6 9.6H3V12.2",
            ),
        "map_pin" to
            listOf(
                "M12 6.8c0 3 -4 6.7 -4 6.7s-4 -3.7 -4 -6.7a4 4 0 1 1 8 0Z",
                "M6.6 6.8a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0Z",
            ),
        "check_circle" to
            listOf(
                "M2.5 8a5.5 5.5 0 1 0 11 0a5.5 5.5 0 1 0 -11 0Z",
                "M5.5 8.1L7.2 9.8L10.6 6.4",
            ),
    )

/** Os traços de cada glifo de projeto na grade de 16×16, iguais aos de `packages/theme/src/project-mark.ts`. */
internal fun projectGlyphParts(glyphId: String): List<SvgPart> {
    val paths = GlyphPathsById[glyphId] ?: error("Glifo desconhecido: $glyphId")
    return paths.map { SvgPart(it) }
}
