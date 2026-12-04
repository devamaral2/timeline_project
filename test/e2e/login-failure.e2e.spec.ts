import { expect, test } from "@playwright/test";
import { blockExternalBrowserRequests } from "./browser-network";
import { createE2eUserForFile, type E2eUser } from "./create-file-user";
import { fillLoginForm } from "./login-screen";
import { browserGetStatus } from "./session-status";
import { webUrl } from "./web-url";

let user: E2eUser;
test.beforeAll(async () => { user = await createE2eUserForFile(__filename); });

test("bad credentials stay on login and do not create a browser session", async ({ page }) => {
  await blockExternalBrowserRequests(page);
  await page.goto(webUrl());
  await fillLoginForm(page, { email: user.email, password: "incorrect-password" });
  await expect(page.getByText("E-mail ou senha incorretos.", { exact: true })).toBeVisible();
  await expect(page).toHaveURL(webUrl("/"));
  expect(await browserGetStatus(page, "/api/session")).toBe(401);

});
