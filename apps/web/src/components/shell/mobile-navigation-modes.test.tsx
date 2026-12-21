import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, expect, test, vi } from "vitest";
import { type SectionMenuModel, usePublishSectionMenu } from "@/lib/navigation/section-menu";
import { setReadOnly } from "@/lib/session/read-only-store";
import { MobileNavigation } from "./mobile-navigation";

const nav = vi.hoisted(() => ({ pathname: "/user-1", push: vi.fn() }));

vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ push: nav.push, replace: vi.fn(), back: vi.fn() }),
}));
vi.mock("@/lib/session/use-session", () => ({
  signOut: vi.fn(),
  useCurrentUser: () => null,
}));
// O chat tem os próprios testes; aqui só interessa a barra e o menu de opções.
vi.mock("@/components/hub/agent-chat-panel", () => ({
  AgentChatPanel: () => null,
  agentEntityHref: () => "#",
  useAgendaChat: () => ({ chat: { startNewConversation: () => {} }, signedOut: true }),
}));

beforeAll(() => {
  // O jsdom não traz o showModal do painel do chat.
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute("open", "");
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    this.removeAttribute("open");
    this.dispatchEvent(new Event("close"));
  };
});

beforeEach(() => {
  nav.pathname = "/user-1";
  nav.push.mockClear();
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  // O que `touchScreen` põe no ambiente não passa para o teste seguinte.
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window.navigator, "maxTouchPoints");
});

const bar = () => screen.getByRole("navigation", { name: "Navegação inferior" });
const tab = (name: string) => within(bar()).getByRole("link", { name, hidden: true });
const menu = (section: string) => bar().querySelector(`section[aria-label="Opções de ${section}"]`) as HTMLElement;
const menuOpen = (section: string) => menu(section).hasAttribute("data-open");
const chip = (section: string, name: RegExp | string) => within(menu(section)).getByRole("button", { name, hidden: true });

/** Uma tela de mentira que publica o menu dela, como as telas de verdade fazem. */
function Screen({ section, model }: { section: "tasks" | "agenda" | "notes" | "threads"; model: SectionMenuModel }) {
  usePublishSectionMenu(section, model);
  return null;
}

test("cada aba leva o título embaixo do ícone e o nome acessível não dobra", () => {
  render(<MobileNavigation userId="user-1" />);

  for (const name of ["Painel", "Tarefas", "Agenda", "Artefatos"]) {
    expect(tab(name)).toBeInTheDocument();
    expect(tab(name)).toHaveTextContent(name);
    expect(tab(name).querySelector("[aria-hidden]")).not.toBeNull();
  }
  expect(tab("Agenda")).toHaveAttribute("aria-current", "page");
  // O Agente é a última aba: o nome à vista é "Agente" e o acessível diz o que ele abre.
  expect(within(bar()).getByRole("button", { name: "Buscar e criar", hidden: true })).toHaveTextContent("Agente");
});

test("o Painel é a primeira aba, leva à tela dele e não tem menu de opções", () => {
  nav.pathname = "/user-1/painel";
  render(<MobileNavigation userId="user-1" />);

  expect(tab("Painel")).toHaveAttribute("href", "/user-1/painel");
  expect(tab("Painel")).toHaveAttribute("aria-current", "page");
  expect(tab("Agenda")).not.toHaveAttribute("aria-current");
  expect(bar().style.getPropertyValue("--nav-index")).toBe("0");

  // Tocar de novo na aba atual não navega nem abre menu: o Painel não publica filtros.
  fireEvent.click(tab("Painel"));
  expect(bar()).not.toHaveAttribute("data-menu-open");
  expect(nav.push).not.toHaveBeenCalled();
});

test("tocar na aba Agenda, já selecionada, abre o menu de opções e não navega; tocar de novo fecha", () => {
  render(<MobileNavigation userId="user-1" />);

  fireEvent.click(tab("Agenda"));

  expect(menuOpen("agenda")).toBe(true);
  expect(tab("Agenda")).toHaveAttribute("aria-expanded", "true");
  expect(nav.push).not.toHaveBeenCalled();
  expect(within(menu("agenda")).getByRole("heading", { name: "Agenda", hidden: true })).toBeInTheDocument();

  fireEvent.click(tab("Agenda"));
  expect(menuOpen("agenda")).toBe(false);
});

test("a configuração em seções vale só para a aplicação principal, sem alterar o mockup", () => {
  render(<MobileNavigation />);

  fireEvent.click(tab("Agenda"));

  expect(menu("agenda")).not.toHaveAttribute("data-structured-settings");
});

test("tocar numa aba não selecionada só navega", () => {
  nav.pathname = "/user-1/tarefas";
  render(<MobileNavigation userId="user-1" />);

  fireEvent.click(tab("Agenda"));

  expect(menuOpen("tarefas")).toBe(false);
});

test("o menu abre com a fileira de quem, e a ficha do modo em uso fica marcada", () => {
  window.localStorage.setItem("braid-view-mode", "agent");
  nav.pathname = "/user-1/notas";
  render(<MobileNavigation userId="user-1" />);

  fireEvent.click(tab("Artefatos"));

  const who = within(within(menu("artefatos")).getByRole("group", { name: "Quem", hidden: true }));
  expect(who.getAllByRole("button", { hidden: true }).map((button) => button.textContent)).toEqual(["Você", "Agentes"]);
  expect(chip("artefatos", "Você")).toHaveAttribute("aria-pressed", "false");
  expect(chip("artefatos", "Agentes")).toHaveAttribute("aria-pressed", "true");
});

test("sem escolha, as duas fichas de quem vêm marcadas, e isso não conta como filtro", () => {
  nav.pathname = "/user-1/notas";
  render(<MobileNavigation userId="user-1" />);
  fireEvent.click(tab("Artefatos"));

  expect(chip("artefatos", "Você")).toHaveAttribute("aria-pressed", "true");
  expect(chip("artefatos", "Agentes")).toHaveAttribute("aria-pressed", "true");
  expect(within(menu("artefatos")).queryByRole("button", { name: "Limpar filtros", hidden: true })).toBeNull();
  expect(within(menu("artefatos")).getByText("Quem")).not.toHaveAttribute("data-on");
  expect(tab("Artefatos").querySelector("[data-on]")).toBeNull();
});

test("desmarcar uma ficha de quem fica só com a outra, sem fechar o menu; com um só, qualquer toque devolve os dois", () => {
  nav.pathname = "/user-1/notas";
  render(<MobileNavigation userId="user-1" />);
  fireEvent.click(tab("Artefatos"));

  fireEvent.click(chip("artefatos", "Você"));

  expect(window.localStorage.getItem("braid-view-mode")).toBe("agent");
  expect(chip("artefatos", "Você")).toHaveAttribute("aria-pressed", "false");
  expect(chip("artefatos", "Agentes")).toHaveAttribute("aria-pressed", "true");
  expect(menuOpen("artefatos")).toBe(true);

  // A única marcada não se desmarca para ninguém: voltam as duas.
  fireEvent.click(chip("artefatos", "Agentes"));
  expect(window.localStorage.getItem("braid-view-mode")).toBe("all");

  fireEvent.click(chip("artefatos", "Agentes"));
  expect(window.localStorage.getItem("braid-view-mode")).toBe("human");
  expect(chip("artefatos", "Agentes")).toHaveAttribute("aria-pressed", "false");

  // Marcar a que faltava também devolve as duas.
  fireEvent.click(chip("artefatos", "Agentes"));
  expect(window.localStorage.getItem("braid-view-mode")).toBe("all");
});

test.each([["/user-1/tarefas", "Tarefas", "tarefas"], ["/user-1", "Agenda", "agenda"]])("%s: o menu de %s não tem a fileira de quem (só há tarefa de pessoa) e o modo guardado não acende o ponto", (pathname, name, section) => {
  window.localStorage.setItem("braid-view-mode", "agent");
  nav.pathname = pathname;
  render(<MobileNavigation userId="user-1" />);

  fireEvent.click(tab(name));

  expect(within(menu(section)).queryByRole("group", { name: "Quem", hidden: true })).toBeNull();
  expect(within(menu(section)).queryByRole("button", { name: "Agentes", hidden: true })).toBeNull();
  expect(tab(name).querySelector("[data-on]")).toBeNull();
});

test("a barra não muda com o modo: a pílula da aba atual é sempre a mesma", () => {
  window.localStorage.setItem("braid-view-mode", "agent");
  render(<MobileNavigation userId="user-1" />);

  expect(bar()).not.toHaveAttribute("data-list-mode");
});

test("Artefatos abre o mesmo menu: a fileira de quem, mais as facetas e a busca que a tela publica", () => {
  nav.pathname = "/user-1/notas";
  const onToggle = vi.fn();
  const onChange = vi.fn();
  render(<>
    <Screen section="notes" model={{ count: 3, total: 7, facets: [{ id: "tag", label: "Tag", options: [
      { id: "saude", label: "#saude", selected: true, empty: false, onToggle },
      { id: "casa", label: "#casa", selected: false, empty: true, onToggle },
    ] }], search: { label: "Buscar nos artefatos", value: "", onChange }, filtered: true }} />
    <MobileNavigation userId="user-1" />
  </>);

  fireEvent.click(tab("Artefatos"));

  expect(menuOpen("artefatos")).toBe(true);
  expect(within(menu("artefatos")).getByRole("heading", { name: /Artefatos/, hidden: true })).toHaveTextContent("3 de 7");
  expect(chip("artefatos", "Você")).toBeInTheDocument();
  expect(chip("artefatos", "Agentes")).toBeInTheDocument();
  expect(chip("artefatos", "#saude")).toHaveAttribute("aria-pressed", "true");
  expect(chip("artefatos", "#casa")).toHaveAttribute("data-empty");
  fireEvent.click(chip("artefatos", "#casa"));
  expect(onToggle).toHaveBeenCalledTimes(1);
  expect(menuOpen("artefatos")).toBe(true);
  fireEvent.change(within(menu("artefatos")).getByRole("searchbox", { name: "Buscar nos artefatos", hidden: true }), { target: { value: "bowl" } });
  expect(onChange).toHaveBeenCalledWith("bowl");
});

test("Limpar aparece com filtro da tela ou com alguém escolhido, e limpa os dois", () => {
  nav.pathname = "/user-1/notas";
  const onClear = vi.fn();
  render(<>
    <Screen section="notes" model={{ facets: [], filtered: false, onClear }} />
    <MobileNavigation userId="user-1" />
  </>);
  fireEvent.click(tab("Artefatos"));
  expect(within(menu("artefatos")).queryByRole("button", { name: "Limpar filtros", hidden: true })).toBeNull();

  fireEvent.click(chip("artefatos", "Você"));
  // A escolha de quem também é filtro: acende o ponto da aba.
  expect(tab("Artefatos").querySelector("[data-on]")).not.toBeNull();
  fireEvent.click(chip("artefatos", "Limpar filtros"));

  expect(onClear).toHaveBeenCalledTimes(1);
  expect(window.localStorage.getItem("braid-view-mode")).toBe("all");
  expect(tab("Artefatos").querySelector("[data-on]")).toBeNull();
});

test("a engrenagem troca as facetas pela configuração da tela", () => {
  const onToggle = vi.fn();
  render(<>
    <Screen section="agenda" model={{ facets: [], settings: [{ kind: "switch", label: "Tempo livre", on: true, onToggle }], filtered: false }} />
    <MobileNavigation userId="user-1" />
  </>);
  fireEvent.click(tab("Agenda"));

  fireEvent.click(within(menu("agenda")).getByRole("button", { name: "Configurar agenda", hidden: true }));
  expect(menu("agenda")).toHaveAttribute("data-structured-settings");
  expect(within(menu("agenda")).getByRole("heading", { name: "Configurar agenda", hidden: true })).toBeInTheDocument();
  fireEvent.click(within(menu("agenda")).getByRole("switch", { name: /Tempo livre/, hidden: true }));

  expect(onToggle).toHaveBeenCalledTimes(1);
  expect(within(menu("agenda")).queryByRole("button", { name: /^Agentes/, hidden: true })).toBeNull();
});

test("com filtro ativo na tela, a aba selecionada ganha o ponto", () => {
  nav.pathname = "/user-1/notas";
  render(<>
    <Screen section="notes" model={{ facets: [], filtered: true }} />
    <MobileNavigation userId="user-1" />
  </>);

  expect(tab("Artefatos").querySelector("[data-on]")).not.toBeNull();
  expect(tab("Agenda").querySelector("[data-on]")).toBeNull();
});

test("Esc fecha o menu sem mudar o modo e devolve o foco à aba", () => {
  window.localStorage.setItem("braid-view-mode", "human");
  nav.pathname = "/user-1/notas";
  render(<MobileNavigation userId="user-1" />);
  fireEvent.click(tab("Artefatos"));

  fireEvent.keyDown(chip("artefatos", "Você"), { key: "Escape" });

  expect(menuOpen("artefatos")).toBe(false);
  expect(window.localStorage.getItem("braid-view-mode")).toBe("human");
  expect(tab("Artefatos")).toHaveFocus();
});

test("tocar fora do menu fecha sem mudar o modo", () => {
  window.localStorage.setItem("braid-view-mode", "human");
  render(<MobileNavigation userId="user-1" />);
  fireEvent.click(tab("Agenda"));

  fireEvent.click(screen.getByRole("button", { name: "Fechar menu", hidden: true }));

  expect(menuOpen("agenda")).toBe(false);
  expect(window.localStorage.getItem("braid-view-mode")).toBe("human");
});

/** A tela de toque e a `visualViewport`, que o jsdom não traz: o teste diz a altura visível e avisa a mudança. */
function touchScreen() {
  const listeners = new Set<() => void>();
  const viewport = {
    height: window.innerHeight,
    offsetTop: 0,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  };
  vi.stubGlobal("visualViewport", viewport);
  Object.defineProperty(window.navigator, "maxTouchPoints", { configurable: true, value: 5 });
  return {
    /** O teclado cobre `covered` px da tela. */
    keyboard(covered: number) {
      viewport.height = window.innerHeight - covered;
      act(() => { for (const listener of [...listeners]) listener(); });
    },
  };
}

function searchScreen(onToggle = vi.fn()) {
  return (
    <Screen section="notes" model={{ facets: [{ id: "tag", label: "Tag", options: [
      { id: "casa", label: "#casa", selected: true, empty: false, onToggle },
      { id: "saude", label: "#saude", selected: false, empty: false, onToggle },
    ] }], search: { label: "Buscar nos artefatos", value: "", onChange: vi.fn() }, filtered: true }} />
  );
}

const searchbox = () => within(menu("artefatos")).getByRole("searchbox", { name: "Buscar nos artefatos", hidden: true });

test("na tela de toque, o padrão de quem não aparece entre os filtros escolhidos", () => {
  touchScreen();
  nav.pathname = "/user-1/notas";
  render(<>{searchScreen()}<MobileNavigation userId="user-1" /></>);
  fireEvent.click(tab("Artefatos"));

  fireEvent.focus(searchbox());

  const chosen = within(within(menu("artefatos")).getByRole("group", { name: "Filtros escolhidos", hidden: true }));
  expect(chosen.getAllByRole("button", { hidden: true }).map((button) => button.getAttribute("aria-label"))).toEqual(["Tirar #casa"]);
});

test("na tela de toque, focar a busca deixa a gaveta só com os filtros escolhidos e o campo", () => {
  touchScreen();
  window.localStorage.setItem("braid-view-mode", "human");
  nav.pathname = "/user-1/notas";
  const onToggle = vi.fn();
  render(<>{searchScreen(onToggle)}<MobileNavigation userId="user-1" /></>);
  fireEvent.click(tab("Artefatos"));
  expect(menu("artefatos")).not.toHaveAttribute("data-searching");

  fireEvent.focus(searchbox());

  expect(menu("artefatos")).toHaveAttribute("data-searching");
  const chosen = within(within(menu("artefatos")).getByRole("group", { name: "Filtros escolhidos", hidden: true }));
  // Só o que está escolhido, com a fileira de quem na frente; cada um sai ao toque.
  expect(chosen.getAllByRole("button", { hidden: true }).map((button) => button.getAttribute("aria-label"))).toEqual(["Tirar Você", "Tirar #casa"]);
  // O título e as fileiras de fichas saem da frente.
  expect(within(menu("artefatos")).getByRole("heading", { name: /Artefatos/, hidden: true }).parentElement).toHaveAttribute("hidden");
  expect(within(menu("artefatos")).getByRole("group", { name: "Tag", hidden: true }).parentElement?.parentElement).toHaveAttribute("hidden");

  fireEvent.click(chosen.getByRole("button", { name: "Tirar #casa", hidden: true }));
  expect(onToggle).toHaveBeenCalledTimes(1);
  expect(menuOpen("artefatos")).toBe(true);
});

test("o botão ao lado do campo recolhe o teclado e a gaveta volta inteira", () => {
  touchScreen();
  nav.pathname = "/user-1/notas";
  render(<>{searchScreen()}<MobileNavigation userId="user-1" /></>);
  fireEvent.click(tab("Artefatos"));
  act(() => searchbox().focus());
  expect(menu("artefatos")).toHaveAttribute("data-searching");

  fireEvent.click(within(menu("artefatos")).getByRole("button", { name: "Recolher o teclado", hidden: true }));

  expect(searchbox()).not.toHaveFocus();
  expect(menu("artefatos")).not.toHaveAttribute("data-searching");
  expect(within(menu("artefatos")).queryByRole("group", { name: "Filtros escolhidos", hidden: true })).toBeNull();
  expect(menuOpen("artefatos")).toBe(true);
});

test("com o teclado aberto a barra sobe para cima dele, e fechar o teclado por ele mesmo devolve a gaveta inteira", () => {
  const screenTouch = touchScreen();
  nav.pathname = "/user-1/notas";
  render(<>{searchScreen()}<MobileNavigation userId="user-1" /></>);
  fireEvent.click(tab("Artefatos"));
  act(() => searchbox().focus());

  screenTouch.keyboard(300);

  expect(bar()).toHaveAttribute("data-keyboard");
  expect(bar().style.getPropertyValue("--vv-bottom")).toBe("300px");
  expect(searchbox()).toHaveFocus();

  // O voltar do sistema ou a tecla de recolher do teclado: a tela volta a ter a altura toda.
  screenTouch.keyboard(0);

  expect(bar()).not.toHaveAttribute("data-keyboard");
  expect(searchbox()).not.toHaveFocus();
  expect(menu("artefatos")).not.toHaveAttribute("data-searching");
});

test("sem tela de toque, focar a busca não muda a gaveta", () => {
  nav.pathname = "/user-1/notas";
  render(<>{searchScreen()}<MobileNavigation userId="user-1" /></>);
  fireEvent.click(tab("Artefatos"));

  fireEvent.focus(searchbox());

  expect(menu("artefatos")).not.toHaveAttribute("data-searching");
  expect(within(menu("artefatos")).queryByRole("button", { name: "Recolher o teclado", hidden: true })).toBeNull();
});

test("Execuções não é aba: a barra tem as cinco abas de sempre e nenhuma delas leva às execuções", () => {
  nav.pathname = "/user-1/execucoes/threads/t-1";
  render(<MobileNavigation userId="user-1" />);

  expect(within(bar()).queryByRole("link", { name: "Execuções", hidden: true })).toBeNull();
  expect(["Painel", "Tarefas", "Agenda", "Artefatos"].map((name) => tab(name).getAttribute("href"))).toEqual(["/user-1/painel", "/user-1/tarefas", "/user-1", "/user-1/notas"]);
  expect(bar().style.getPropertyValue("--nav-count")).toBe("5");
  // A Agenda segue marcada (a pílula fica na terceira aba) e o chat é a aba Agente, na ponta.
  expect(bar().style.getPropertyValue("--nav-index")).toBe("2");
  expect(within(bar()).getByRole("button", { name: "Buscar e criar", hidden: true })).toBeInTheDocument();
});

test("na lista de Execuções a aba marcada abre a gaveta de filtros das threads, com o título Execuções e o ponto da aba quando há filtro", () => {
  nav.pathname = "/user-1/execucoes";
  const onToggle = vi.fn();
  const model: SectionMenuModel = {
    count: 1,
    total: 4,
    facets: [{ id: "project", label: "Projeto", options: [{ id: "p1", label: "Casa", selected: true, empty: false, onToggle }] }],
    search: { label: "Buscar nas execuções", value: "", onChange: () => {} },
    filtered: true,
  };
  render(<><Screen section="threads" model={model} /><MobileNavigation userId="user-1" /></>);

  expect(tab("Agenda")).toHaveAttribute("aria-current", "page");
  expect(tab("Agenda").querySelector("[data-on]")).not.toBeNull();
  fireEvent.click(tab("Agenda"));

  expect(menuOpen("execuções")).toBe(true);
  expect(nav.push).not.toHaveBeenCalled();
  expect(within(menu("execuções")).getByRole("heading", { name: /Execuções/, hidden: true })).toHaveTextContent("1 de 4");
  fireEvent.click(chip("execuções", "Casa"));
  expect(onToggle).toHaveBeenCalledTimes(1);
  expect(within(menu("execuções")).getByRole("searchbox", { name: "Buscar nas execuções", hidden: true })).toBeInTheDocument();
});

test("o detalhe da thread e as outras rotas de Execuções seguem com o menu da Agenda", () => {
  nav.pathname = "/user-1/execucoes/threads/t-1";
  render(<MobileNavigation userId="user-1" />);

  fireEvent.click(tab("Agenda"));

  expect(menuOpen("agenda")).toBe(true);
  expect(menu("execuções")).toBeNull();
});

test("o visitante do link da agenda tem só as três abas de seção, sem o Painel e sem o Agente", () => {
  setReadOnly(true);
  try {
    render(<MobileNavigation userId="user-1" />);
    expect(within(bar()).queryByRole("link", { name: "Execuções", hidden: true })).toBeNull();
    expect(within(bar()).queryByRole("link", { name: "Painel", hidden: true })).toBeNull();
    expect(within(bar()).queryByRole("button", { name: "Buscar e criar", hidden: true })).toBeNull();
    expect(bar().style.getPropertyValue("--nav-count")).toBe("3");
  } finally {
    setReadOnly(false);
  }
});
