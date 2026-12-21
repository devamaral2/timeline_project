"use client";

import { ArrowLeft, CalendarDays, Check, ChevronDown, FileText, Plus, Search, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { type CSSProperties, type KeyboardEvent as KeyDownArgs, type MouseEvent as ClickArgs, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { creatableItemTypes, ICON_STROKE_WIDTH, visualForItemType } from "@/components/tasks/task-visuals";
import { AgentChatPanel, agentEntityHref, useAgendaChat } from "@/components/hub/agent-chat-panel";
import { EXAMPLE_TODAY, exampleTasksOn, type ExampleStatus } from "@/components/agenda/agenda-examples";
import { CalendarPicker, type DateField, TaskScheduleFields } from "@/components/new-item/task-schedule-fields";
import { NotificationFeed, useNotificationFeed } from "./notification-bell";
import { type Box, boxOf, canFly, FLIGHT_BACK_MS, FLIGHT_OUT_MS, flightKeyframes, type HermesDockDetail, hermesDockEvent, hermesMarkIn } from "@/components/ui/hermes-flight";
import { HermesBot, useHermesBotState } from "@/components/ui/hermes-bot";
import { AgendaNavIcon, ArtifactsNavIcon, PanelNavIcon, TasksNavIcon } from "@/components/ui/nav-icons";
import { SettingsView } from "./settings-view";
import type { ThemeChoice } from "./theme-choice";
import { useReadOnly } from "@/lib/session/read-only-store";
import styles from "./shell.module.css";
import type { HubCommandId } from "@/components/hub/hub-commands";
import { type FreeWindow, type HubOpenDetail, hubOpenEvent } from "@/components/hub/hub-open";
import { dayKeyOf } from "@repo/timeline";
import { useViewMode } from "@/lib/tasks/view-mode";
import { type SectionId, useSectionMenu } from "@/lib/navigation/section-menu";
import { SectionMenu } from "./section-menu";
import { useKeyboardViewport } from "./use-keyboard-viewport";
import { TaskStatusIcon, statusView } from "@/components/agenda/task-controls";

/** O rosto de uma aba: o ícone (com o ponto de filtro ativo) em cima e o título embaixo, em todas as abas. */
function NavFace({ label, dot, children }: { label: string; dot?: boolean; children: ReactNode }) {
  return <><span className={styles.navGlyph}>{children}<i className={styles.navDot} data-on={dot ? "" : undefined} aria-hidden /></span><span className={styles.navLabel} aria-hidden>{label}</span></>;
}

type Kind = "Tarefa" | "Nota";
type Picker = "taskType" | "status" | "priority" | DateField;
const pickerTitles: Record<Picker, string> = { taskType: "Tipo de tarefa", status: "Status", priority: "Prioridade", startDate: "Início", endDate: "Término" };
type Category = "Rotina" | "Alimentação" | "Exercício";
type DraftPriority = "low" | "medium" | "high" | "urgent";
type TaskType = (typeof creatableItemTypes)[number];
type Entry = { id: string; title: string; kind: Kind; category?: Category; draft?: Record<string, string> };
const draftPriorities: Record<DraftPriority, string> = { low: "Baixa", medium: "Média", high: "Alta", urgent: "Urgente" };
const draftPriorityOrder: DraftPriority[] = ["urgent", "high", "medium", "low"];
const taskDetailCopy: Record<TaskType, { label: string; placeholder: string }> = {
  common: { label: "Detalhes", placeholder: "Acrescente o que for importante…" },
  meal: { label: "Alimentos e preparo", placeholder: "Ingredientes, quantidades ou modo de preparo…" },
  training: { label: "Treino e objetivo", placeholder: "Exercícios, séries ou objetivo do treino…" },
  sleep: { label: "Observações do sono", placeholder: "Acrescente algo importante sobre este período…" },
};
const initialEntries: Entry[] = [
  ...exampleTasksOn(EXAMPLE_TODAY).map((task, index) => ({ id: `task-${index}`, title: task.name, kind: "Tarefa" as const })),
  ...exampleTasksOn(EXAMPLE_TODAY).flatMap(task => task.tracking ? [{ id: task.tracking.id, title: task.name, kind: "Tarefa" as const }] : []),
  { id: "note-1", title: "Ideias para a proposta", kind: "Nota" },
];
const icons = { Tarefa: CalendarDays, Nota: FileText };

function DraftPriorityIcon({ priority }: { priority: DraftPriority }) {
  if (priority === "urgent") return <span className={styles.entityPriorityIcon} data-priority={priority} aria-hidden>
    <svg aria-hidden viewBox="0 0 16 16" fill="none"><rect x="3" y="2" width="10" height="12" rx="2" fill="currentColor" opacity=".18" /><path d="M8 5v4M8 11.5h.01" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
  </span>;
  const activeBars = priority === "high" ? 3 : priority === "medium" ? 2 : 1;
  return <span className={styles.entityPriorityIcon} data-priority={priority} aria-hidden>
    <svg aria-hidden viewBox="0 0 16 16" fill="none">
      <path d="M3 12V9" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M8 12V6" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" opacity={activeBars >= 2 ? 1 : .2} />
      <path d="M13 12V3" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" opacity={activeBars === 3 ? 1 : .2} />
    </svg>
  </span>;
}

/**
 * As transições que a barra conduz. `out`/`back` abrem e fecham o chat: a pílula vai para a aba Agente e volta, o robô
 * acorda e o painel sobe do chão ou se apaga (`shell.module.css`); nada voa. `dock`/`undock` acompanham a entrada e a
 * saída de um detalhe, onde a barra some e o robô da aba voa até o ícone de status do campo do registro (`late`: o
 * registro demorou a carregar e a barra já tinha saído; só o círculo voa).
 */
type Flight = { kind: "out" } | { kind: "back" } | { kind: "dock"; dock: HTMLElement; late: boolean } | { kind: "undock"; mark: Box };

/** As abas da barra, da esquerda para a direita. O Agente fecha a fila e não é rota: abre o painel do chat. */
type TabId = "panel" | "tasks" | "agenda" | "notes" | "agent";

/**
 * A barra inferior (cinco abas com nome: Painel, Tarefas, Agenda, Artefatos e Agente) e o
 * painel "Buscar e criar", que abre pela aba Agente ou por Ctrl/⌘ K.
 */
/** A tela "Notificações" do painel: a mesma lista do sino, sem entregar avisos (quem entrega é o sino montado). */
function NotificationsView({ userId }: { userId: string }) {
  const state = useNotificationFeed();
  return <section className={styles.notificationPanel} data-inline="true" aria-label="Notificações"><NotificationFeed userId={userId} state={state} /></section>;
}

/** O nome da seção no menu de opções; as Execuções usam a aba da Agenda. */
const SECTIONS: Record<SectionId, { title: string }> = {
  tasks: { title: "Tarefas" },
  agenda: { title: "Agenda" },
  threads: { title: "Execuções" },
  notes: { title: "Artefatos" },
};

export function MobileNavigation({ userId, onHubOpenChange, onMenuOpenChange, theme = "light", onThemeChange = () => {} }: { userId?: string; onHubOpenChange?: (open: boolean) => void; onMenuOpenChange?: (open: boolean) => void; theme?: ThemeChoice; onThemeChange?: (theme: ThemeChoice) => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pathname = usePathname();
  const router = useRouter();
  const notesHref = userId ? `/${userId}/notas` : null;
  const onNotes = notesHref !== null && (pathname === notesHref || pathname.startsWith(`${notesHref}/`));
  const tasksHref = userId ? `/${userId}/tarefas` : null;
  const onTasks = tasksHref !== null && (pathname === tasksHref || pathname.startsWith(`${tasksHref}/`));
  const readOnly = useReadOnly();
  // O Painel é de quem está logado: o visitante do link da agenda e a prévia sem conta não têm a aba.
  const panelHref = userId && !readOnly ? `/${userId}/painel` : null;
  const onPanel = panelHref !== null && (pathname === panelHref || pathname.startsWith(`${panelHref}/`));
  // A aba da Agenda fica marcada em qualquer rota que não seja Painel, Notas nem Tarefas, a lista de Execuções inclusive: ela
  // não tem aba própria (o chat leva a ela), mas usa o menu da aba Agenda para a busca e as fichas de projeto.
  const onAgenda = !onNotes && !onTasks && !onPanel;
  // Menu de opções: aberto por tocar na aba já selecionada; a aba que abriu recebe o foco ao fechar com Esc.
  const [menuOpen, setMenuOpen] = useState(false);
  const menuTabRef = useRef<HTMLElement | null>(null);
  // Com o menu aberto e o teclado na tela (a busca), a barra sobe para cima dele.
  const navRef = useRef<HTMLElement>(null);
  useKeyboardViewport(navRef, menuOpen);
  const menuId = useId();
  // A lista de Execuções (so ela, nao o detalhe da thread nem as agendadas) mostra a barra com a Agenda marcada e abre a gaveta
  // de filtros das threads: o mesmo gesto das abas, com a busca e as fichas que a tela publica.
  const threadsHref = userId ? `/${userId}/execucoes` : null;
  const onThreads = threadsHref !== null && pathname.replace(/\/$/, "") === threadsHref;
  const section: SectionId = onTasks ? "tasks" : onNotes ? "notes" : onThreads ? "threads" : "agenda";
  const { title: sectionTitle } = SECTIONS[section];
  const sectionMenu = useSectionMenu(section);
  // A barra divide a largura por igual entre as abas à vista (`shell.module.css`); a pílula fica atrás do ícone da atual
  // (`--nav-index`) e, com o chat aberto, vai para o Agente, que é sempre a última.
  const tabs: TabId[] = [...(panelHref ? ["panel" as const] : []), "tasks", "agenda", "notes", ...(readOnly ? [] : ["agent" as const])];
  const navIndex = tabs.indexOf(onPanel ? "panel" : onTasks ? "tasks" : onNotes ? "notes" : "agenda");
  const navCount = tabs.length;
  const lastIndexRef = useRef(navIndex);
  const navDirRef = useRef<"l" | "r" | undefined>(undefined);
  if (lastIndexRef.current !== navIndex) {
    navDirRef.current = navIndex > lastIndexRef.current ? "r" : "l";
    lastIndexRef.current = navIndex;
  }
  // O visitante do link da agenda navega pelas abas, mas não tem chat, criação nem o painel.
  const agendaChat = useAgendaChat({ live: Boolean(userId) && !readOnly });
  // O robô da barra acompanha o chat mesmo com o painel fechado: pensa enquanto
  // a IA responde e mostra o desfecho (✓ ou !) por um instante.
  const lastMessageRole = (agendaChat.chat.messages ?? []).at(-1)?.role;
  const botState = useHermesBotState({ pending: Boolean(agendaChat.chat.pending), failed: lastMessageRole === "error" });
  // Nos artefatos, quem está escolhido (Você ou Agentes) também é filtro: acende o ponto da aba, como uma ficha ou a busca.
  const viewMode = useViewMode();
  const sectionFiltered = Boolean(sectionMenu?.filtered) || (onNotes && viewMode.id !== "all");
  const startNewConversationRef = useRef(agendaChat.chat.startNewConversation);
  startNewConversationRef.current = agendaChat.chat.startNewConversation;
const openConversationRef = useRef(agendaChat.chat.openConversation);
openConversationRef.current = agendaChat.chat.openConversation;
  const [panel, setPanel] = useState<"hub" | "Tarefa" | "Nota" | null>(null);
  // O campo do chat (e da busca) fica acima do teclado, não atrás dele.
  useKeyboardViewport(dialogRef, panel === "hub");
  // O chat e a porta do painel; criar e pesquisar abrem pelos comandos "/" dele.
  const [hubView, setHubView] = useState<"chat" | "create" | "search" | "notifications" | "settings">("chat");
  const [expanded, setExpanded] = useState(false);
  // O chat acabou de abrir: o campo ganha o foco e o microfone já liga. Vale até
  // a pessoa sair do chat (um comando "/") ou fechar o painel.
  const [chatJustOpened, setChatJustOpened] = useState(false);
  // A janela livre que abriu o chat: fica anexada ao campo ate ser enviada ou tirada.
  const [freeWindow, setFreeWindow] = useState<FreeWindow | null>(null);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<Kind>("Tarefa");
  const [category, setCategory] = useState<Category>("Rotina");
  const [taskType, setTaskType] = useState<TaskType>("common");
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [entries, setEntries] = useState(initialEntries);
  const [notice, setNotice] = useState("");
  const [formPicker, setFormPicker] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, Record<string, string>>>({});
  const [activePicker, setActivePicker] = useState<Picker | null>(null);
  const [flight, setFlight] = useState<Flight | null>(null);
  const flightRef = useRef<Flight | null>(null);
  flightRef.current = flight;
  const commandRef = useRef<HTMLSpanElement>(null);
  const flyerRef = useRef<HTMLSpanElement>(null);
  // A caixa do botão enquanto a barra está à vista, e se estava à vista na tela anterior.
  const commandBoxRef = useRef<Box | null>(null);
  const navShownRef = useRef(false);
  const navLeftAtRef = useRef(0);
  const leftMarkRef = useRef<{ mark: Box; at: number } | null>(null);
  const dialogId = useId();
  const titleId = useId();
  const draftKey = kind === "Tarefa" ? `${kind}:${taskType}` : `${kind}:${category}`;
  const draft = drafts[draftKey] ?? {};
  const taskVisual = visualForItemType(taskType);
  const selectedPriority = draft.priority && draft.priority in draftPriorities ? draft.priority as DraftPriority : "medium";
  const selectedStatus = draft.status && draft.status in statusView ? draft.status as ExampleStatus : "todo";
  function updateDraft(field: string, value: string) {
    setDrafts(current => ({ ...current, [draftKey]: { ...current[draftKey], [field]: value } }));
  }
  function runCommand(command: HubCommandId, argument: string) {
    setActivePicker(null);
    setNotice("");
    setChatJustOpened(false);
    if (command === "search") {
      setQuery(argument);
      setHubView("search");
      return;
    }
    if (command === "notifications" || command === "settings") {
      setHubView(command);
      return;
    }
    // Logado, criar é uma rota: `/tarefa` abre o formulário de tarefa e `/nota`, o de artefato, já com o nome.
    if (userId) {
      openCreation(command === "task" ? "tarefas/nova" : "notas/nova", argument);
      return;
    }
    const next: Kind = command === "task" ? "Tarefa" : "Nota";
    setFormPicker(false);
    setKind(next);
    setCategory("Rotina");
    // `/tarefa comprar pão` ja chega com o nome preenchido.
    if (argument) {
      const key = next === "Tarefa" ? `${next}:${taskType}` : `${next}:Rotina`;
      setDrafts(current => ({ ...current, [key]: { ...current[key], title: argument } }));
    }
    setHubView("create");
  }
  function backToChat() {
    setActivePicker(null);
    setNotice("");
    setHubView("chat");
  }

  // A caixa do botão em repouso: durante um voo ele está escondido ou em transição.
  function rememberCommandBox() {
    if (!flightRef.current) commandBoxRef.current = boxOf(commandRef.current) ?? commandBoxRef.current;
  }

  function openPanel(next: "hub" | "Tarefa" | "Nota") {
    if (readOnly) return;
    rememberCommandBox();
    setMenuOpen(false);
    setPanel(next);
    setQuery("");
    setCreating(false);
    setActivePicker(null);
    setNotice("");
    if (next === "hub") { setHubView("chat"); setExpanded(false); setChatJustOpened(true); }
    if (next !== "hub") setKind(next);
    // O chat nao e modal: a barra inferior fica viva por baixo, e tocar num
    // destino navega e fecha o chat (ali ele nao tem botao de fechar).
    const dialog = dialogRef.current;
    if (next === "hub" && typeof dialog?.show === "function") dialog.show();
    else dialog?.showModal();
    // A pílula vai para a aba Agente, o robô acorda e o painel sobe do chão.
    if (next === "hub" && canFly()) setFlight({ kind: "out" });
  }

  function closePanel() {
    const dialog = dialogRef.current;
    if (!dialog?.open || flightRef.current?.kind === "back") return;
    rememberCommandBox();
    // Com o chat à vista, o painel se apaga antes de fechar, enquanto a pílula volta para a seção (à esquerda do Agente).
    if (panel === "hub" && hubView === "chat" && canFly()) { navDirRef.current = "l"; setFlight({ kind: "back" }); }
    else dialog.close();
  }
  const closePanelRef = useRef(closePanel);
  closePanelRef.current = closePanel;

  // Um voo que começa no meio da volta (tocar num registro do chat leva ao detalhe, e o campo dele chama o
  // botão) cancela o temporizador que fecharia o painel: a volta termina ali, com o painel fechado.
  const landBack = useCallback(() => {
    if (flightRef.current?.kind !== "back") return;
    setPanel(null);
    setFreeWindow(null);
    if (dialogRef.current?.open) dialogRef.current.close();
  }, []);

  // Tocar na aba selecionada abre ou fecha o menu de opções e não navega; numa aba não selecionada, só navega.
  // Com o chat aberto, o toque só o fecha. O Painel não tem menu (`hasMenu`): tocar nele de novo não faz nada.
  function tabClick(click: ClickArgs<HTMLAnchorElement>, selected: boolean, hasMenu = true) {
    const chatOpen = panel !== null;
    closePanel();
    if (!selected) {
      setMenuOpen(false);
      return;
    }
    click.preventDefault();
    if (chatOpen || !hasMenu) return;
    menuTabRef.current = click.currentTarget;
    setMenuOpen(current => !current);
  }

  // Esc fecha o menu e devolve o foco à aba que o abriu.
  function onNavKeyDown(press: KeyDownArgs<HTMLElement>) {
    if (press.key !== "Escape" || !menuOpen) return;
    press.preventDefault();
    setMenuOpen(false);
    menuTabRef.current?.focus();
  }

  // Criar tarefa e criar artefato são rotas (`/tarefas/nova`, `/notas/nova`), com o mesmo formulário da edição:
  // o painel fecha e a rota abre com o nome, se houver.
  function openCreation(route: "tarefas/nova" | "notas/nova", name: string) {
    if (!userId) return;
    closePanel();
    router.push(`/${userId}/${route}${name ? `?nome=${encodeURIComponent(name)}` : ""}`);
  }

  // O atalho de teclado e o pedido de uma tela abrem o painel sem conhecer o
  // estado dele: a referência guarda sempre a versão atual de `openPanel`.
  const openHubRef = useRef(() => {});
  openHubRef.current = () => openPanel("hub");

  useEffect(() => { onHubOpenChange?.(panel === "hub"); }, [panel, onHubOpenChange]);
  // O menu da seção sobe da barra por cima dela: quem fica acima da barra (a gaveta de execução) precisa saber.
  useEffect(() => { onMenuOpenChange?.(menuOpen); }, [menuOpen, onMenuOpenChange]);

  // Trocar de tela fecha o menu de opções.
  // biome-ignore lint/correctness/useExhaustiveDependencies: o caminho é o gatilho.
  useEffect(() => { setMenuOpen(false); }, [pathname]);

  // As transições têm hora para acabar. Só o detalhe faz voar: um círculo solto sobre o robô da aba faz o caminho até o
  // ícone de status do campo (ou de volta), e o ícone de verdade só aparece no pouso. Abrir e fechar o chat só contam o tempo.
  useLayoutEffect(() => {
    if (!flight) return;
    const forward = flight.kind === "out" || flight.kind === "dock";
    const button = commandBoxRef.current ?? boxOf(commandRef.current);
    const mark = flight.kind === "dock" ? boxOf(hermesMarkIn(flight.dock)) : flight.kind === "undock" ? flight.mark : null;
    const dock = flight.kind === "dock" ? flight.dock : null;
    const flyer = flyerRef.current;
    const duration = forward ? FLIGHT_OUT_MS : FLIGHT_BACK_MS;
    let animation: Animation | undefined;
    if (flyer && button && mark && typeof flyer.animate === "function") {
      Object.assign(flyer.style, { left: `${button.left}px`, top: `${button.top}px`, width: `${button.width}px`, height: `${button.height}px`, visibility: "visible" });
      animation = flyer.animate(flightKeyframes(button, mark, forward), { duration, easing: "linear", fill: "both" });
    }
    // Só depois de medir: a subida do campo desloca o que está dentro dele.
    if (dock) dock.dataset.hermesFlight = "dock";
    const timer = window.setTimeout(() => {
      if (flight.kind === "back") {
        setPanel(null);
        setFreeWindow(null);
        if (dialogRef.current?.open) dialogRef.current.close();
      }
      setFlight(null);
    }, duration);
    return () => {
      window.clearTimeout(timer);
      animation?.cancel();
      if (dock) delete dock.dataset.hermesFlight;
    };
  }, [flight]);

  // Entrar num detalhe: o campo do registro avisa que chegou e o botão voa até
  // ele; ao sair, guarda de onde o ícone parte para a volta.
  useEffect(() => {
    function onDock(event: Event) {
      const detail = (event as CustomEvent<HermesDockDetail>).detail;
      if ("dock" in detail) {
        leftMarkRef.current = null;
        // O detalhe esconde a barra já ao carregar; o campo pode chegar um instante depois.
        const late = !navShownRef.current;
        landBack();
        if ((!late || performance.now() - navLeftAtRef.current < 600) && canFly()) setFlight({ kind: "dock", dock: detail.dock, late });
        // De um detalhe para outro não há voo.
        navShownRef.current = false;
        navLeftAtRef.current = 0;
      } else if (detail.left) {
        leftMarkRef.current = { mark: detail.left, at: performance.now() };
      }
    }
    window.addEventListener(hermesDockEvent, onDock);
    return () => window.removeEventListener(hermesDockEvent, onDock);
  }, [landBack]);

  // A cada tela: se a barra voltou logo depois de um detalhe sair, o ícone volta para ela.
  // biome-ignore lint/correctness/useExhaustiveDependencies: o caminho é o gatilho.
  useLayoutEffect(() => {
    const box = boxOf(commandRef.current);
    const left = leftMarkRef.current;
    leftMarkRef.current = null;
    if (box && !navShownRef.current && left && performance.now() - left.at < 1000 && canFly()) { landBack(); setFlight({ kind: "undock", mark: left.mark }); }
    if (box) commandBoxRef.current = box;
    else if (navShownRef.current) navLeftAtRef.current = performance.now();
    navShownRef.current = box !== null;
  }, [pathname, landBack]);

  // O chat abre pronto para digitar (e já ouvindo). Ao voltar de um comando
  // para o chat não refoca: o teclado subiria sem a pessoa ter pedido. Com a sessão chegando depois do painel, o
  // campo só pode receber o foco quando deixa de estar desabilitado.
  useEffect(() => {
    if (!agendaChat.chat.ready) return;
    if (panel !== "hub" || hubView !== "chat" || !chatJustOpened) return;
    dialogRef.current?.querySelector<HTMLElement>('[aria-label="Mensagem para a IA"]')?.focus({ preventScroll: true });
  }, [panel, hubView, chatJustOpened, agendaChat.chat.ready]);

  // Uma tela pede o painel (a janela livre da agenda, por exemplo).
  useEffect(() => {
    function onRequest(event: Event) {
      const detail = (event as CustomEvent<HubOpenDetail>).detail;
      const requested = detail?.freeWindow ?? null;
      // Planejar um tempo livre (+) sempre começa uma conversa nova, nunca retoma a última.
      if (requested || detail?.fresh) startNewConversationRef.current();
      // "Continuar de onde parou": o chat abre com a conversa da tarefa carregada.
      if (detail?.conversation) {
        const { id, runId, focus } = detail.conversation;
        void openConversationRef.current(id, { ...(runId ? { runId } : {}), ...(focus ? { focus } : {}) });
        setHubView("chat");
      }
      setFreeWindow(requested);
      if (!dialogRef.current?.open) openHubRef.current();
    }
    window.addEventListener(hubOpenEvent, onRequest);
    return () => window.removeEventListener(hubOpenEvent, onRequest);
  }, []);

  // Ctrl/⌘ K abre o painel de qualquer tela e fecha se já estiver aberto.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() !== "k" || !(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      if (dialogRef.current?.open) closePanelRef.current();
      else openHubRef.current();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // A pílula está no Agente enquanto o chat está aberto; ao fechar, ela já volta enquanto o painel se apaga.
  const hubOpen = panel === "hub" && flight?.kind !== "back";
  const visibleEntries = entries.filter(entry => (panel === "hub" || entry.kind === panel) && entry.title.toLocaleLowerCase("pt-BR").includes(query.toLocaleLowerCase("pt-BR")));

  return (
    <>
      <div className={styles.bottomFade} aria-hidden />
      <button type="button" className={styles.navScrim} data-open={menuOpen ? "" : undefined} aria-label="Fechar menu" tabIndex={-1} onClick={() => setMenuOpen(false)} />
      <nav ref={navRef} className={styles.bottomNav} aria-label="Navegação inferior" onKeyDown={onNavKeyDown} data-read-only={readOnly ? "" : undefined} data-menu-open={menuOpen ? "" : undefined} data-dir={hubOpen ? "r" : navDirRef.current} style={{ "--nav-index": navIndex, "--nav-count": navCount } as CSSProperties} data-hub-open={hubOpen ? "true" : undefined} data-flight={(flight?.kind === "dock" && flight.late) || flight?.kind === "back" ? undefined : flight?.kind}>
        <div className={styles.navDock}>
        <SectionMenu id={menuId} section={section} title={sectionTitle} open={menuOpen} onClose={() => setMenuOpen(false)} structuredSettings={Boolean(userId)} />
        <div className={styles.navTabs}>
          {panelHref ? <Link href={panelHref} aria-label="Painel" aria-current={onPanel ? "page" : undefined} data-no-motion={onPanel ? "" : undefined} onClick={event => tabClick(event, onPanel, false)}><NavFace label="Painel"><PanelNavIcon /></NavFace></Link> : null}
          {tasksHref ? (
            <Link href={tasksHref} aria-label="Tarefas" aria-current={onTasks ? "page" : undefined} aria-expanded={onTasks ? menuOpen : undefined} aria-controls={onTasks ? menuId : undefined} data-no-motion={onTasks ? "" : undefined} onClick={event => tabClick(event, onTasks)}><NavFace label="Tarefas" dot={onTasks && sectionFiltered}><TasksNavIcon /></NavFace></Link>
          ) : (
            <button type="button" aria-label="Tarefas" onClick={() => openPanel("Tarefa")} aria-haspopup="dialog" aria-expanded={panel === "Tarefa"} aria-controls={dialogId}><NavFace label="Tarefas"><TasksNavIcon /></NavFace></button>
          )}
          <Link href={userId ? `/${userId}` : "/"} aria-label="Agenda" aria-current={onAgenda ? "page" : undefined} aria-expanded={onAgenda ? menuOpen : undefined} aria-controls={onAgenda ? menuId : undefined} data-no-motion={onAgenda ? "" : undefined} onClick={event => tabClick(event, onAgenda)}><NavFace label="Agenda" dot={onAgenda && sectionFiltered}><AgendaNavIcon /></NavFace></Link>
          {notesHref ? (
            <Link href={notesHref} aria-label="Artefatos" aria-current={onNotes ? "page" : undefined} aria-expanded={onNotes ? menuOpen : undefined} aria-controls={onNotes ? menuId : undefined} data-no-motion={onNotes ? "" : undefined} onClick={event => tabClick(event, onNotes)}><NavFace label="Artefatos" dot={onNotes && sectionFiltered}><ArtifactsNavIcon /></NavFace></Link>
          ) : (
            <button type="button" aria-label="Artefatos" onClick={() => openPanel("Nota")} aria-haspopup="dialog" aria-expanded={panel === "Nota"} aria-controls={dialogId}><NavFace label="Artefatos"><ArtifactsNavIcon /></NavFace></button>
          )}
          {/* O Agente é a última aba e não navega: abre e fecha o chat. O voo do detalhe mede o robô (`commandRef`). */}
          {readOnly ? null : <button type="button" className={styles.commandButton} onClick={() => panel === "hub" ? closePanel() : openPanel("hub")} aria-haspopup="dialog" aria-expanded={panel === "hub"} aria-controls={dialogId} aria-label={panel === "hub" ? "Fechar chat com IA" : "Buscar e criar"}><span className={styles.navGlyph}><span ref={commandRef} className={styles.commandCore}><HermesBot state={botState} className={styles.commandBot} /></span></span><span className={styles.navLabel} aria-hidden>Agente</span></button>}
        </div>
        </div>
      </nav>
      {flight?.kind === "dock" || flight?.kind === "undock" ? <span ref={flyerRef} className={styles.hermesFlyer} aria-hidden><HermesBot state={botState} className={styles.flyerBot} /></span> : null}
      <dialog ref={dialogRef} id={dialogId} aria-labelledby={panel === "hub" ? undefined : titleId} aria-label={panel === "hub" ? "Buscar e criar" : undefined} className={styles.sectionMenu} onClose={() => { setPanel(null); setFreeWindow(null); setChatJustOpened(false); setFlight(current => current?.kind === "out" || current?.kind === "back" ? null : current); }}
        data-flight={flight?.kind === "out" || flight?.kind === "back" ? flight.kind : undefined}
        data-hub-view={panel === "hub" ? hubView : undefined} data-expanded={panel === "hub" && hubView === "chat" && expanded ? "true" : undefined}
        onPointerDown={event => {
          const bounds = event.currentTarget.getBoundingClientRect();
          if (event.clientX < bounds.left || event.clientX > bounds.right || event.clientY < bounds.top || event.clientY > bounds.bottom) { event.preventDefault(); closePanel(); }
        }}>
        <div className={styles.sheetHandle} aria-hidden />
        {panel !== "hub" && <div className={styles.sectionMenuHeading}>
          <h2 id={titleId}>{panel === "Tarefa" ? "Tarefas" : "Notas"}</h2>
          <button type="button" onClick={closePanel} aria-label="Fechar painel"><X aria-hidden /></button>
        </div>}
        {panel === "hub" && hubView === "chat" ? <AgentChatPanel {...agendaChat} expanded={expanded} onToggleExpanded={() => setExpanded(current => !current)} listenOnOpen={chatJustOpened} onCommand={runCommand} onClose={closePanel} entityHref={userId ? entity => agentEntityHref(userId, entity) : undefined} runsHref={userId && !readOnly ? `/${userId}/execucoes` : undefined} freeWindow={freeWindow} onClearFreeWindow={() => setFreeWindow(null)} todayKey={userId ? dayKeyOf(new Date()) : EXAMPLE_TODAY} /> : <>
        {panel === "hub" && !activePicker && !formPicker && <div className={styles.hubHeader}>
          <button type="button" className={styles.hubBack} onClick={backToChat} aria-label="Voltar para o chat"><ArrowLeft aria-hidden /></button>
          {hubView === "notifications" || hubView === "settings" ? null
            : hubView === "create" ? <fieldset className={styles.creationToggle} aria-label="Tipo de criação">{(["Tarefa", "Nota"] as Kind[]).map(value => { const Icon = icons[value]; return <button type="button" key={value} aria-pressed={kind === value} onClick={() => { if (userId) { openCreation(value === "Tarefa" ? "tarefas/nova" : "notas/nova", ""); return; } setKind(value); setActivePicker(null); setNotice(""); setFormPicker(false); }}><Icon aria-hidden /><span>{value}</span></button>; })}</fieldset>
            : <label className={styles.hubSearch}><Search aria-hidden /><input aria-label="Pesquisar tarefas e artefatos" value={query} onChange={event => setQuery(event.target.value)} placeholder="Buscar tarefas e artefatos" autoFocus /></label>}
        </div>}
        <div className={styles.hubContent}>
        {panel === "hub" && hubView === "create" && activePicker ? <div className={styles.pickerView}>
          <div className={styles.pickerHeader}>
            <button type="button" className={styles.pickerBack} onClick={() => setActivePicker(null)} aria-label="Voltar"><ArrowLeft aria-hidden /></button>
            <h3>{pickerTitles[activePicker]}</h3>
          </div>
          {activePicker === "startDate" || activePicker === "endDate" ? <div className={styles.pickerOptions}>
            <CalendarPicker value={draft[activePicker] ?? EXAMPLE_TODAY} onChange={value => updateDraft(activePicker, value)} onClose={() => setActivePicker(null)} />
          </div> : <div className={styles.pickerOptions} role="listbox" aria-label={pickerTitles[activePicker]}>
            {activePicker === "taskType" && creatableItemTypes.map(type => {
              const visual = visualForItemType(type);
              return <button type="button" role="option" aria-selected={type === taskType} key={type} className={styles.pickerOption} onClick={() => { setTaskType(type); setActivePicker(null); }}>
                <span className={styles.entityTypeIcon} data-task-type={type}><visual.Icon aria-hidden strokeWidth={ICON_STROKE_WIDTH} /></span>
                <span>{visual.label}</span>
                {type === taskType ? <Check aria-hidden /> : null}
              </button>;
            })}
            {activePicker === "status" && (Object.keys(statusView) as ExampleStatus[]).map(status => <button type="button" role="option" aria-selected={status === selectedStatus} key={status} className={styles.pickerOption} onClick={() => { updateDraft("status", status); setActivePicker(null); }}>
              <TaskStatusIcon status={status} />
              <span>{statusView[status].label}</span>
              {status === selectedStatus ? <Check aria-hidden /> : null}
            </button>)}
            {activePicker === "priority" && draftPriorityOrder.map(priority => <button type="button" role="option" aria-selected={priority === selectedPriority} key={priority} className={styles.pickerOption} onClick={() => { updateDraft("priority", priority); setActivePicker(null); }}>
              <DraftPriorityIcon priority={priority} />
              <span>{draftPriorities[priority]}</span>
              {priority === selectedPriority ? <Check aria-hidden /> : null}
            </button>)}
          </div>}
        </div> : panel === "hub" && hubView === "notifications" ? (userId ? <NotificationsView userId={userId} /> : <p className={styles.notificationEmpty}>Entre na sua conta para ver os avisos.</p>)
          : panel === "hub" && hubView === "settings" ? <SettingsView theme={theme} onThemeChange={onThemeChange} onNavigate={closePanel} onSignedOut={() => { closePanel(); router.replace("/"); }} />
          : panel === "hub" && hubView === "create" ? <div className={styles.entityForm}>
            {kind === "Tarefa" ? <div className={styles.entityTaskHeading}>
              <span className={styles.entityTaskTypeName}>{taskVisual.label}</span>
              <div className={styles.entityTaskTitleRow}>
                <fieldset className={styles.entityTypeSelect}>
                  <button type="button" className={styles.entityTypeButton} aria-label={`Tipo da tarefa: ${taskVisual.label}`} aria-haspopup="dialog" aria-expanded={activePicker === "taskType"} onClick={() => setActivePicker("taskType")}>
                    <span className={styles.entityTypeIcon} data-task-type={taskType}><taskVisual.Icon aria-hidden strokeWidth={ICON_STROKE_WIDTH} /></span>
                    <ChevronDown aria-hidden />
                  </button>
                </fieldset>
                <input className={styles.entityTaskNameInput} aria-label="Nome da tarefa" value={draft.title ?? ""} onChange={event => updateDraft("title", event.target.value)} placeholder="Nome da tarefa" />
              </div>
            </div> : <div className={styles.entityHeading}><span>{(() => { const Icon = icons[kind]; return <Icon aria-hidden />; })()}</span><div><input className={styles.entityNameInput} aria-label={`Nome da ${kind.toLocaleLowerCase("pt-BR")}`} value={draft.title ?? ""} onChange={event => updateDraft("title", event.target.value)} placeholder={`Nome da ${kind.toLocaleLowerCase("pt-BR")}`} /><p>{category}</p></div></div>}
            {kind === "Tarefa" && <div className={styles.entitySelectors}>
              <fieldset className={styles.entitySelect}>
                <span className={styles.entitySelectLabel}>Status</span>
                <button type="button" className={styles.entitySelectButton} aria-label={`Status: ${statusView[selectedStatus].label}`} aria-haspopup="dialog" aria-expanded={activePicker === "status"} onClick={() => setActivePicker("status")}>
                  <TaskStatusIcon status={selectedStatus} />
                  <span>{statusView[selectedStatus].label}</span>
                  <ChevronDown aria-hidden />
                </button>
              </fieldset>
              <fieldset className={styles.entitySelect}>
                <span className={styles.entitySelectLabel}>Prioridade</span>
                <button type="button" className={styles.entitySelectButton} aria-label={`Prioridade: ${draftPriorities[selectedPriority]}`} aria-haspopup="dialog" aria-expanded={activePicker === "priority"} onClick={() => setActivePicker("priority")}>
                  <DraftPriorityIcon priority={selectedPriority} />
                  <span>{draftPriorities[selectedPriority]}</span>
                  <ChevronDown aria-hidden />
                </button>
              </fieldset>
            </div>}
            {kind === "Tarefa" && <>
              <TaskScheduleFields
                key={taskType}
                startDate={draft.startDate ?? EXAMPLE_TODAY}
                startTime={draft.startTime ?? "09:00"}
                endDate={draft.endDate ?? EXAMPLE_TODAY}
                endTime={draft.endTime ?? "10:00"}
                activeField={activePicker === "startDate" || activePicker === "endDate" ? activePicker : null}
                onChange={updateDraft}
                onOpenCalendar={field => setActivePicker(field)}
              />
              {taskType === "meal" ? <div className={styles.entityFields}>
                <label>Refeição<input value={draft.mealName ?? ""} onChange={event => updateDraft("mealName", event.target.value)} placeholder="Ex.: Café da manhã" /></label>
                <label>Porção<input value={draft.portion ?? ""} onChange={event => updateDraft("portion", event.target.value)} placeholder="Ex.: 1 prato" /></label>
              </div> : null}
              {taskType === "training" ? <div className={styles.entityFields}>
                <label>Modalidade<select value={draft.workout ?? "free"} onChange={event => updateDraft("workout", event.target.value)}><option value="free">Livre</option><option value="walking">Caminhada</option><option value="running">Corrida</option><option value="treadmill">Esteira</option><option value="weightlifting">Musculação</option></select></label>
                <label>Duração (min)<input type="number" min="0" inputMode="numeric" value={draft.duration ?? ""} onChange={event => updateDraft("duration", event.target.value)} placeholder="60" /></label>
              </div> : null}
              {taskType === "sleep" ? <div className={styles.entityFields}>
                <label>Tempo de sono (min)<input type="number" min="0" inputMode="numeric" value={draft.sleepMinutes ?? ""} onChange={event => updateDraft("sleepMinutes", event.target.value)} placeholder="480" /></label>
                <label>Qualidade (0–100)<input type="number" min="0" max="100" inputMode="numeric" value={draft.sleepScore ?? ""} onChange={event => updateDraft("sleepScore", event.target.value)} placeholder="80" /></label>
              </div> : null}
            </>}
            <label>{kind === "Tarefa" ? taskDetailCopy[taskType].label : kind === "Nota" ? "Conteúdo da nota" : category === "Alimentação" ? "Refeição e preparo" : category === "Exercício" ? "Treino e objetivo" : "Detalhes"}<textarea className={styles.entityControl} rows={2} value={draft.details ?? ""} onChange={event => updateDraft("details", event.target.value)} placeholder={kind === "Tarefa" ? taskDetailCopy[taskType].placeholder : kind === "Nota" ? `Suas anotações sobre ${category.toLocaleLowerCase("pt-BR")}…` : category === "Alimentação" ? "Ingredientes, porções ou modo de preparo…" : category === "Exercício" ? "Exercícios, séries ou duração…" : "Acrescente o que for importante…"} /></label>
          </div> : <div className={styles.manualPanel}>
          {panel !== "hub" && <>
          <label className={styles.hubSearch}><Search aria-hidden /><input aria-label="Buscar tarefas e artefatos" value={query} onChange={event => setQuery(event.target.value)} placeholder={`Buscar ${panel === "Tarefa" ? "tarefas" : "notas"}`} /></label>
          <div className={styles.manualHeading}><h3>{query ? "Resultados" : "No seu espaço"}</h3><button type="button" onClick={() => { setCreating(!creating); setNotice(""); }}><Plus aria-hidden />Criar novo</button></div>
          {creating && <form className={styles.quickCreate} onSubmit={event => {
            event.preventDefault();
            if (!title.trim()) return;
            setEntries(current => [{ id: `draft-${Date.now()}`, title: title.trim(), kind }, ...current]);
            setTitle(""); setQuery(""); setCreating(false); setNotice(`${kind}: rascunho adicionado à prévia.`);
          }}>
            <label>Tipo<select value={kind} onChange={event => setKind(event.target.value as Kind)} disabled><option>Tarefa</option><option>Nota</option></select></label>
            <label>Título<input value={title} onChange={event => setTitle(event.target.value)} placeholder="Dê um nome à sua ideia" required /></label>
            <button type="submit" disabled={!title.trim()}>Criar rascunho</button>
          </form>}
          <p className={styles.hubNotice} role="status">{notice}</p>
          </>}
          {panel === "hub" && <div className={styles.manualHeading}><h3>{query ? "Resultados" : "No seu espaço"}</h3></div>}
          <ul className={styles.hubResults}>{visibleEntries.map(entry => { const Icon = icons[entry.kind]; return <li key={entry.id}><Icon aria-hidden /><span>{entry.title}<small>{entry.kind}{entry.category ? ` · ${entry.category}` : ""}</small></span></li>; })}</ul>
          {visibleEntries.length === 0 && <p className={styles.hubDescription}>Nenhum resultado. Que tal criar algo novo?</p>}
        </div>}
        </div>
        {panel !== "hub" && <p className={styles.hubFootnote}>Prévia interativa · dados de exemplo · rascunhos só nesta sessão</p>}
        </>}
      </dialog>
    </>
  );
}
