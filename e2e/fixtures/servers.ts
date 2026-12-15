import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURES_DIR = path.dirname(fileURLToPath(import.meta.url));
export const E2E_DIR = path.resolve(FIXTURES_DIR, "..");
export const REPO_ROOT = path.resolve(E2E_DIR, "..");
export const FRONTEND_DIR = path.join(REPO_ROOT, "frontend");
export const BACKEND_DIR = path.join(REPO_ROOT, "backend");
export const WEBSITE_DIR = path.join(REPO_ROOT, "website");
export const CHROME_DIST_DIR = path.join(REPO_ROOT, "extension", "chrome", "dist");

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".mp4": "video/mp4",
};

export async function getFreePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close();
        reject(new Error("Could not acquire ephemeral port"));
        return;
      }
      const { port } = addr;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

export async function waitForHttp(url: string, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) {
        return;
      }
    } catch {
      // Server still booting
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Timed out after ${timeoutMs}ms waiting for ${url}`);
}

export function terminateChildTree(proc: ChildProcess): void {
  if (!proc.pid || proc.exitCode !== null) return;
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/F", "/T", "/PID", String(proc.pid)], {
        stdio: "ignore",
      });
    } catch {
      proc.kill();
    }
    return;
  }
  proc.kill("SIGTERM");
}

export interface ManagedServer {
  url: string;
  port: number;
  stop: () => Promise<void>;
}

export async function startViteServer(options?: {
  apiUrl?: string;
  port?: number;
  extraEnv?: Record<string, string>;
}): Promise<ManagedServer> {
  const port = options?.port ?? (await getFreePort());
  const url = `http://127.0.0.1:${port}`;
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ...(options?.apiUrl ? { VITE_API_URL: options.apiUrl } : {}),
    ...(options?.extraEnv || {}),
  };

  const viteBin = path.join(FRONTEND_DIR, "node_modules", "vite", "bin", "vite.js");
  const args = [viteBin, "--host", "127.0.0.1", "--port", String(port), "--strictPort"];

  const proc = spawn(process.execPath, args, {
    cwd: FRONTEND_DIR,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let output = "";
  proc.stdout?.on("data", (d) => {
    output += d.toString();
  });
  proc.stderr?.on("data", (d) => {
    output += d.toString();
  });

  try {
    await waitForHttp(url, 30_000);
  } catch (err) {
    terminateChildTree(proc);
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(`${msg}\nVite output:\n${output}`);
  }

  return {
    url,
    port,
    stop: async () => {
      terminateChildTree(proc);
    },
  };
}

export async function startStaticDirServer(
  rootDir: string,
  options?: { host?: string },
): Promise<ManagedServer> {
  const host = options?.host ?? "127.0.0.1";
  const resolvedRoot = path.resolve(rootDir);
  const server = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    let relPath: string;
    try {
      relPath = decodeURIComponent(reqUrl.pathname).replace(/^\/+/, "");
    } catch {
      // A malformed %-escape throws URIError. Without this guard it would crash the worker.
      res.writeHead(400);
      res.end("Bad request");
      return;
    }
    if (!relPath) relPath = "index.html";
    const candidate = path.resolve(resolvedRoot, relPath);

    // Block path traversal outside rootDir.
    if (
      candidate !== resolvedRoot &&
      !candidate.startsWith(resolvedRoot + path.sep)
    ) {
      res.writeHead(403);
      res.end("Forbidden");
      return;
    }

    let filePath = candidate;
    if (fs.existsSync(filePath) && fs.statSync(filePath).isDirectory()) {
      filePath = path.join(filePath, "index.html");
    }
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    });
    fs.createReadStream(filePath).pipe(res);
  });

  const port = await new Promise<number>((resolve, reject) => {
    server.on("error", reject);
    server.listen(0, host, () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        reject(new Error("Static server failed to bind port"));
        return;
      }
      resolve(addr.port);
    });
  });

  return {
    url: `http://${host}:${port}`,
    port,
    stop: async () => {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
