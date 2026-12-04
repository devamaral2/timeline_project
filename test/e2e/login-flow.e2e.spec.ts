import { expect, test } from "@playwright/test";
import { createE2eUserForFile, type E2eUser } from "./create-file-user";
import { fillLoginForm } from "./login-screen";
import { webUrl } from "./web-url";
import { blockExternalBrowserRequests } from "./browser-network";

let user: E2eUser;
test.beforeAll(async () => { user = await createE2eUserForFile(__filename); });

test("login in the frontend establishes an Auth session and reaches the API", async ({ page }) => {
  await blockExternalBrowserRequests(page);
  await page.goto(webUrl());
  await fillLoginForm(page, user);
  await expect(page).toHaveURL(new RegExp(`/${user.id}$`));
  const response = await page.evaluate(async () => {
    const result = await fetch("/api/tasks", { credentials: "same-origin" });
    return { status: result.status, body: await result.json() };
  });
  expect(response.status).toBe(200);
  expect(response.body).toHaveProperty("items");
});
