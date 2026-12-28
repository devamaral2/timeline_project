import { test as base, type Browser, type BrowserContextOptions, type Page } from "@playwright/test";
import { blockExternalBrowserRequests } from "./browser-network";
import { connectModel } from "./connect-model";
import { createE2eUserForFile, type E2eUser } from "./create-file-user";
import { signInThroughScreen } from "./login-screen";
type StorageState = Exclude<NonNullable<BrowserContextOptions["storageState"]>, string>;

async function signIn(browser: Browser, user: E2eUser, options: SignInOptions): Promise<StorageState> {
  // Sem sessao de proposito: `browser.newContext()` herda o `storageState` da fixture, e num worker que repete o `beforeAll`
  // (modo aleatorio, `fullyParallel`) isso era a sessao do usuario do arquivo anterior: a tela de login nem aparecia.
  const context = await browser.newContext({ storageState: { cookies: [], origins: [] } });
  try {
    const page = await context.newPage();
    await blockExternalBrowserRequests(page);
    await signInThroughScreen(page, user);
    if (options.model) await connectModel(page);
    return await context.storageState();
  } finally {
    await context.close();
  }
}

/** `model` liga um provedor de mentira e escolhe o modelo padrão dos dois usuários, para os cenários que conversam com a IA. */
interface SignInOptions {
  model?: boolean;
}

// Uso: `const { test } = signedInTest(__filename); test("...", async ({ page, owner, other, otherPage }) => {...})`; `page` ja entra como `owner`.
export function signedInTest(file: string, options: SignInOptions = {}) {
  let owner: E2eUser;
  let other: E2eUser;
  let ownerState: StorageState;
  let otherState: StorageState;

  const test = base.extend<{ owner: E2eUser; other: E2eUser; otherPage: Page }>({
    storageState: async ({}, use) => { await use(ownerState); },
    page: async ({ page }, use) => {
      await blockExternalBrowserRequests(page);
      await use(page);
    },
    owner: async ({}, use) => { await use(owner); },
    other: async ({}, use) => { await use(other); },
    otherPage: async ({ browser }, use) => {
      const context = await browser.newContext({ storageState: otherState });
      const page = await context.newPage();
      await blockExternalBrowserRequests(page);
      await use(page);
      await context.close();
    },
  });

  // Um login por usuario e por arquivo; os dois usuarios existem so como fixture no banco.
  test.beforeAll(async ({ browser }) => {
    // Com `BRAID_E2E_WEB=dev`, o primeiro login de um worker compila as rotas (frio, com outros workers disputando CPU): estourava os 45 s do teste.
    test.setTimeout(120_000);
    owner = await createE2eUserForFile(file);
    other = await createE2eUserForFile(file);
    [ownerState, otherState] = await Promise.all([signIn(browser, owner, options), signIn(browser, other, options)]);
  });

  return { test };
}
