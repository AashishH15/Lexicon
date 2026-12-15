import { test as base } from "@playwright/test";
import { WEBSITE_DIR, startStaticDirServer, type ManagedServer } from "./servers";

export const test = base.extend<{}, { websiteServer: ManagedServer }>({
  websiteServer: [
    async ({}, use) => {
      const server = await startStaticDirServer(WEBSITE_DIR);
      try {
        await use(server);
      } finally {
        await server.stop();
      }
    },
    { scope: "worker" },
  ],
});

export { expect } from "@playwright/test";
