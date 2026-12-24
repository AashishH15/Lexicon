import { test as base } from "@playwright/test";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import {
  E2E_DIR,
  getFreePort,
  startViteServer,
  terminateChildTree,
  waitForHttp,
  type ManagedServer,
} from "./servers";

function resolvePythonExecutable(): string {
  if (process.env.LEXICON_E2E_PYTHON) return process.env.LEXICON_E2E_PYTHON;
  const venvPy = path.resolve(
    E2E_DIR,
    "..",
    "backend",
    "venv",
    process.platform === "win32" ? "Scripts" : "bin",
    process.platform === "win32" ? "python.exe" : "python",
  );
  if (fs.existsSync(venvPy)) return venvPy;
  return process.platform === "win32" ? "python" : "python3";
}

export interface FullstackEnv {
  backendUrl: string;
  frontendUrl: string;
}

export interface PackagedBackendEnv {
  backendUrl: string;
}

function spawnBackendProcess(port: number, devOrigins: boolean) {
  const backendScript = path.join(E2E_DIR, "mocks", "backend-server.py");
  const pythonBin = resolvePythonExecutable();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    LEXICON_HOST: "127.0.0.1",
    LEXICON_PORT: String(port),
  };
  delete env.LEXICON_DEV_ORIGINS;
  delete env.LEXICON_EXTENSION_ORIGINS;
  if (devOrigins) env.LEXICON_DEV_ORIGINS = "1";
  return spawn(pythonBin, [backendScript], {
    cwd: path.join(E2E_DIR, "mocks"),
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

export const test = base.extend<
  {},
  { fullstackEnv: FullstackEnv; packagedBackendEnv: PackagedBackendEnv }
>({
  fullstackEnv: [
    async ({}, use) => {
      const backendPort = await getFreePort();
      const vitePort = await getFreePort();
      const backendUrl = `http://127.0.0.1:${backendPort}`;
      const backendProc = spawnBackendProcess(backendPort, true);

      let viteServer: ManagedServer | null = null;
      try {
        await waitForHttp(`${backendUrl}/health`, 30_000);
        viteServer = await startViteServer({
          port: vitePort,
          apiUrl: backendUrl,
        });
        await use({
          backendUrl,
          frontendUrl: viteServer.url,
        });
      } finally {
        if (viteServer) await viteServer.stop();
        terminateChildTree(backendProc);
      }
    },
    { scope: "worker" },
  ],
  packagedBackendEnv: [
    async ({}, use) => {
      const backendPort = await getFreePort();
      const backendUrl = `http://127.0.0.1:${backendPort}`;
      const backendProc = spawnBackendProcess(backendPort, false);
      try {
        await waitForHttp(`${backendUrl}/health`, 30_000);
        await use({ backendUrl });
      } finally {
        terminateChildTree(backendProc);
      }
    },
    { scope: "worker" },
  ],
});

export { expect } from "@playwright/test";
