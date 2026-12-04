import { expect, type Locator, type Page } from "@playwright/test";
import { createRecurrenceThroughApi, createTaskThroughApi } from "./task-api";
import { signedInTest } from "./signed-in-test";

const { test } = signedInTest(__filename);

// Roda tambem no perfil de celular (`mobile` em playwright.config.ts).
const MOBILE = { tag: "@mobile" };

// O navegador fica em UTC de propósito: a agenda tem que seguir o fuso da timeline (America/Sao_Paulo, UTC-3), e não o da máquina.
test.use({ timezoneId: "UTC", locale: "pt-BR" });

const TIMELINE_ZONE = "America/Sao_Paulo";
// A agenda abre em "hoje" do servidor (a máquina), e o calendário só anda mês a mês: datas fixas de 2031 custavam ~50 cliques.
// Os cenários usam um dia âncora a ~10 dias de hoje (SP), no meio do mês, e fixam o relógio do navegador nele.

function webUrl(path: string): string {
  return `${process.env.E2E_WEB_URL}${path}`;
}

function shiftDay(dayKey: string, days: number): string {
  return new Date(Date.parse(`${dayKey}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/** O dia civil de hoje em São Paulo: o servidor da agenda abre nele, e é de onde o teste conta os meses até o dia que quer. */
function todayInTimeline(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TIMELINE_ZONE }).format(new Date());
}

function pt(dayKey: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "UTC", ...options }).format(new Date(`${dayKey}T00:00:00Z`));
}

/** O nome do botão do dia no calendário do mês: "15 de março de 2031". */
function longDate(dayKey: string): string {
  return pt(dayKey, { day: "numeric", month: "long", year: "numeric" });
}

/** O nome da seção de um dia na agenda: "15 de março, sábado". */
function dayLabel(dayKey: string): string {
  return `${pt(dayKey, { day: "numeric", month: "long" })}, ${pt(dayKey, { weekday: "long" })}`;
}

/** O título do calendário aberto: "março 2031". */
function monthTitle(dayKey: string): string {
  return `${pt(dayKey, { month: "long" })} ${dayKey.slice(0, 4)}`;
}

/** Um dia a ~10 dias de hoje (SP) que não é a borda do mês: o dia anterior e o seguinte ficam no mesmo calendário. */
function anchorDay(): string {
  let day = shiftDay(todayInTimeline(), 10);
  while (Number(day.slice(8, 10)) < 3 || Number(day.slice(8, 10)) > 26) day = shiftDay(day, 1);
  return day;
}

/** Relógio do navegador fixo às 09:00 em São Paulo (12:00Z) do dia: "passou" e "ainda vem" não dependem da máquina. */
function browserNowOn(dayKey: string): Date {
  return new Date(`${dayKey}T12:00:00Z`);
}

/** O mês ("AAAA-MM") a `delta` meses do mês do dia. */
function monthKey(dayKey: string, delta: number): string {
  const index = Number(dayKey.slice(0, 4)) * 12 + Number(dayKey.slice(5, 7)) - 1 + delta;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

function monthsBetween(from: string, to: string): number {
  return (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
}

/** O calendário do mês, aberto pelo botão com o nome do mês logo abaixo do cabeçalho do dia. */
function monthPicker(page: Page) {
  return page.getByRole("region", { name: "Escolher dia do mês" });
}

async function openMonthPicker(page: Page) {
  if (await monthPicker(page).isVisible()) return;
  await page.getByRole("button", { expanded: false, name: /^(janeiro|fevereiro|março|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)/i }).click();
  await expect(monthPicker(page)).toBeVisible();
}

/** Navega o calendário, mês a mês, até o mês do dia. O calendário abre no mês do dia que a agenda mostra. */
async function browseToMonthOf(page: Page, dayKey: string, from: string) {
  await openMonthPicker(page);
  const steps = monthsBetween(from, dayKey);
  const button = page.getByRole("button", { name: steps >= 0 ? "Próximo mês" : "Mês anterior" });
  for (let step = 0; step < Math.abs(steps); step++) await button.click();
  await expect(monthPicker(page).getByRole("button", { name: new RegExp(`^${monthTitle(dayKey)}$`, "i") })).toBeVisible();
}

/** Abre a agenda de hoje e vai para o dia pelo calendário do mês, como a pessoa faria. */
async function openAgendaOnDay(page: Page, userId: string, dayKey: string) {
  await page.goto(webUrl(`/${userId}`));
  const today = todayInTimeline();
  await browseToMonthOf(page, dayKey, today);
  await monthPicker(page).getByRole("button", { name: longDate(dayKey), exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toContainText(pt(dayKey, { weekday: "long", day: "numeric", month: "long" }), { ignoreCase: true });
}

function dayRegion(page: Page, dayKey: string): Locator {
  return page.getByRole("region", { name: dayLabel(dayKey), exact: true });
}

function agendaRow(page: Page, dayKey: string, title: string): Locator {
  return dayRegion(page, dayKey).getByRole("article").filter({ has: page.getByRole("link", { name: title }) });
}

test("a task near UTC midnight shows on the Sao Paulo day, not on the UTC day", async ({ page, owner }) => {
  const day = anchorDay();
  const previousDay = shiftDay(day, -1);
  const nextDay = shiftDay(day, 1);
  await page.clock.setFixedTime(browserNowOn(day));
  const stamp = Date.now();
  // À noite em SP já é o dia seguinte em UTC: 22:30 do dia âncora = 01:30Z do dia seguinte.
  const lateOnDay = `Jantar do dia ${stamp}`;
  // 23:30 do dia anterior = 02:30Z do dia âncora.
  const lateOnPreviousDay = `Ligar para a família ${stamp}`;
  // O primeiro minuto do dia âncora em SP: 00:00 = 03:00Z.
  const midnightSharp = `Virada do dia ${stamp}`;
  // Antes do relógio fixo (09:00 em SP): 07:00 do dia âncora = 10:00Z.
  const earlyMorning = `Café da manhã ${stamp}`;

  await createTaskThroughApi(page, { name: lateOnDay, startedAt: `${nextDay}T01:30:00Z`, estimatedFinishAt: `${nextDay}T02:15:00Z` });
  await createTaskThroughApi(page, { name: lateOnPreviousDay, startedAt: `${day}T02:30:00Z`, estimatedFinishAt: `${day}T02:50:00Z` });
  await createTaskThroughApi(page, { name: midnightSharp, startedAt: `${day}T03:00:00Z`, estimatedFinishAt: `${day}T03:20:00Z` });
  await createTaskThroughApi(page, { name: earlyMorning, startedAt: `${day}T10:00:00Z`, estimatedFinishAt: `${day}T10:30:00Z` });

  await openAgendaOnDay(page, owner.id, day);

  // No dia âncora (SP): a virada, o café e o jantar; a ligação da noite anterior fica no dia anterior.
  await expect(agendaRow(page, day, midnightSharp)).toContainText("00:00");
  await expect(agendaRow(page, day, earlyMorning)).toContainText("07:00");
  await expect(agendaRow(page, day, lateOnDay)).toContainText("22:30");
  await expect(agendaRow(page, day, lateOnPreviousDay)).toHaveCount(0);
  await expect(agendaRow(page, previousDay, lateOnPreviousDay)).toContainText("23:30");
  await expect(agendaRow(page, previousDay, midnightSharp)).toHaveCount(0);

  // O relógio fixo decide o que já passou: às 09:00 de SP, o café ficou para trás e o jantar ainda vem.
  await expect(agendaRow(page, day, earlyMorning)).toHaveAttribute("data-time-position", "past");
  await expect(agendaRow(page, day, lateOnDay)).toHaveAttribute("data-time-position", "upcoming");

  // O dia seguinte (o dia em UTC do jantar) não tem o jantar.
  await openMonthPicker(page);
  await monthPicker(page).getByRole("button", { name: longDate(nextDay), exact: true }).click();
  await expect(dayRegion(page, nextDay)).toContainText("Um dia livre");
  await expect(dayRegion(page, nextDay).getByRole("link", { name: lateOnDay })).toHaveCount(0);
});

test("a recurring task appears on the days its rule picks, at its Sao Paulo time", async ({ page, owner }) => {
  await page.clock.setFixedTime(browserNowOn(anchorDay()));
  const title = `Alongar ${Date.now()}`;
  // A série materializa a partir de hoje no servidor, então as datas contam de hoje (SP); a hora é que a torna difícil:
  // 23:30 de SP já é o dia seguinte em UTC.
  const first = shiftDay(todayInTimeline(), 1);
  const occurrences = [first, shiftDay(first, 3), shiftDay(first, 6)];
  await createRecurrenceThroughApi(
    page,
    { frequency: "daily", interval: 3, timeOfDay: "23:30", durationMinutes: 20, timeZone: TIMELINE_ZONE, startsOn: first, endsOn: shiftDay(first, 8) },
    { name: title },
  );

  for (const day of occurrences) {
    await openAgendaOnDay(page, owner.id, day);
    await expect(agendaRow(page, day, title)).toContainText("23:30");
  }
  // Os dias entre as ocorrências, e o dia depois do fim da série, ficam sem ela.
  for (const day of [shiftDay(first, 1), shiftDay(first, 2), shiftDay(first, 7), shiftDay(first, 9)]) {
    await openAgendaOnDay(page, owner.id, day);
    await expect(dayRegion(page, day)).toBeVisible();
    await expect(dayRegion(page, day).getByRole("link", { name: title })).toHaveCount(0);
  }
});

test("switching months shows the tasks of each month", MOBILE, async ({ page, owner }) => {
  const day = anchorDay();
  const nextMonthDay = `${monthKey(day, 1)}-10`;
  const earlierMonthDay = `${monthKey(day, -1)}-14`;
  await page.clock.setFixedTime(browserNowOn(day));
  const stamp = Date.now();
  const inThisMonth = `Declarar o imposto ${stamp}`;
  const inNextMonth = `Renovar o seguro ${stamp}`;
  await createTaskThroughApi(page, { name: inThisMonth, startedAt: `${day}T13:00:00Z`, estimatedFinishAt: `${day}T14:00:00Z` });
  await createTaskThroughApi(page, { name: inNextMonth, startedAt: `${nextMonthDay}T13:00:00Z`, estimatedFinishAt: `${nextMonthDay}T14:00:00Z` });

  await openAgendaOnDay(page, owner.id, day);
  await expect(agendaRow(page, day, inThisMonth)).toContainText("10:00");
  await expect(page.getByRole("link", { name: inNextMonth })).toHaveCount(0);

  // Mês seguinte: o calendário avança um mês e o dia escolhido mostra a tarefa dele, não a do mês anterior.
  await openMonthPicker(page);
  await page.getByRole("button", { name: "Próximo mês" }).click();
  await expect(monthPicker(page).getByRole("button", { name: new RegExp(`^${monthTitle(nextMonthDay)}$`, "i") })).toBeVisible();
  await monthPicker(page).getByRole("button", { name: longDate(nextMonthDay), exact: true }).click();
  await expect(agendaRow(page, nextMonthDay, inNextMonth)).toContainText("10:00");
  await expect(page.getByRole("link", { name: inThisMonth })).toHaveCount(0);

  // De volta, duas vezes para trás (o mês anterior ao do dia) e uma para frente: a tarefa reaparece no dia dela.
  await openMonthPicker(page);
  await page.getByRole("button", { name: "Mês anterior" }).click();
  await page.getByRole("button", { name: "Mês anterior" }).click();
  await expect(monthPicker(page).getByRole("button", { name: new RegExp(`^${monthTitle(earlierMonthDay)}$`, "i") })).toBeVisible();
  await monthPicker(page).getByRole("button", { name: longDate(earlierMonthDay), exact: true }).click();
  await expect(dayRegion(page, earlierMonthDay)).toContainText("Um dia livre");
  await openMonthPicker(page);
  await page.getByRole("button", { name: "Próximo mês" }).click();
  await monthPicker(page).getByRole("button", { name: longDate(day), exact: true }).click();
  await expect(agendaRow(page, day, inThisMonth)).toContainText("10:00");
});
