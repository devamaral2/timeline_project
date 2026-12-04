import type { Page } from "@playwright/test";
import { webUrl } from "./web-url";

export async function blockExternalBrowserRequests(page: Page): Promise<void> {
  const frontendOrigin = new URL(webUrl()).origin;
  await page.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin === frontendOrigin) return route.continue();
    return route.abort("blockedbyclient");
  });
}
