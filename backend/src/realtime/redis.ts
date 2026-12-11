import { createClient, RedisClientType } from "redis";
import logger from "../components/logger";

export type RedisConnectionMode = "redis" | "memory-fallback" | "disabled";

export interface RedisClients {
  cmdClient: RedisClientType;
  pubClient: RedisClientType;
  subClient: RedisClientType;
}

let cmdClient: RedisClientType | null = null;
let pubClient: RedisClientType | null = null;
let subClient: RedisClientType | null = null;
let initialized = false;
let lastError: string | null = null;

function isRedisConfigured(): boolean {
  if (process.env.REDIS_ENABLED === "false") {
    return false;
  }
  return process.env.REDIS_ENABLED === "true" || Boolean(process.env.REDIS_URL);
}

function buildRedisUrl(): string {
  if (process.env.REDIS_URL && process.env.REDIS_URL.trim().length > 0) {
    return process.env.REDIS_URL.trim();
  }
  const host = process.env.REDIS_HOST || "localhost";
  const port = process.env.REDIS_PORT || "6379";
  const password = process.env.REDIS_PASSWORD;
  const protocol = process.env.REDIS_TLS === "true" ? "rediss" : "redis";
  if (password) {
    return `${protocol}://:${encodeURIComponent(password)}@${host}:${port}`;
  }
  return `${protocol}://${host}:${port}`;
}

function createManagedClient(name: string, url: string): RedisClientType {
  const isTls = url.startsWith("rediss://") || process.env.REDIS_TLS === "true";

  const client = createClient({
    url,
    socket: {
      ...(isTls ? { tls: true } : {}),
      connectTimeout: 5000,
      reconnectStrategy: (retries: number) => {
        const delay = Math.min(retries * 250, 5000);
        if (retries <= 3 || retries % 10 === 0) {
          logger.warn(`Redis [${name}] reconnecting (attempt ${retries}, delay ${delay}ms)`);
        }
        return delay;
      },
    },
  }) as RedisClientType;

  client.on("error", (err: Error) => {
    lastError = err.message;
    logger.error(`Redis [${name}] error: ${err.message}`);
  });

  client.on("connect", () => {
    logger.info(`Redis [${name}] socket connecting...`);
  });

  client.on("ready", () => {
    lastError = null;
    logger.info(`Redis [${name}] ready`);
  });

  client.on("end", () => {
    logger.warn(`Redis [${name}] connection closed`);
  });

  return client;
}

export async function initRedis(): Promise<RedisClients | null> {
  if (!isRedisConfigured()) {
    logger.info(
      "Redis is disabled (set REDIS_ENABLED=true or REDIS_URL to enable). Using in-memory fallback for single-instance mode.",
    );
    return null;
  }

  if (initialized && cmdClient?.isReady && pubClient?.isReady && subClient?.isReady) {
    return { cmdClient, pubClient, subClient };
  }

  const url = buildRedisUrl();
  try {
    if (!cmdClient) cmdClient = createManagedClient("cmd", url);
    if (!pubClient) pubClient = createManagedClient("pub", url);
    if (!subClient) subClient = createManagedClient("sub", url);

    const connectPromise = Promise.all([
      cmdClient.isOpen ? Promise.resolve() : cmdClient.connect(),
      pubClient.isOpen ? Promise.resolve() : pubClient.connect(),
      subClient.isOpen ? Promise.resolve() : subClient.connect(),
    ]).catch((err: any) => {
      lastError = err?.message || "Redis background connect failed";
      logger.warn(`Redis background connect notice: ${lastError}`);
    });

    const timeoutPromise = new Promise<"timeout">((resolve) => {
      setTimeout(() => resolve("timeout"), 3500);
    });

    const outcome = await Promise.race([
      connectPromise.then(() => "connected" as const),
      timeoutPromise,
    ]);
    initialized = true;

    if (outcome === "timeout" || !cmdClient.isReady) {
      logger.warn(
        "Redis not immediately ready at startup; continuing with graceful fallback while reconnecting in background.",
      );
      return null;
    }

    lastError = null;
    logger.info("Redis cmd/pub/sub clients connected successfully.");
    return { cmdClient, pubClient, subClient };
  } catch (err: any) {
    lastError = err?.message || "Failed to connect to Redis";
    logger.error(`Redis initialization failed (${lastError}). Continuing with graceful fallback.`);
    return null;
  }
}

export function getRedisCommandClient(): RedisClientType | null {
  if (cmdClient && cmdClient.isReady) {
    return cmdClient;
  }
  return null;
}

export function getRedisAdapterClients(): {
  pubClient: RedisClientType;
  subClient: RedisClientType;
} | null {
  if (pubClient?.isReady && subClient?.isReady) {
    return { pubClient, subClient };
  }
  return null;
}

export function getRedisStatus(): {
  enabled: boolean;
  connected: boolean;
  mode: RedisConnectionMode;
  lastError: string | null;
} {
  const enabled = isRedisConfigured();
  const connected = Boolean(cmdClient?.isReady && pubClient?.isReady && subClient?.isReady);
  const mode: RedisConnectionMode = !enabled ? "disabled" : connected ? "redis" : "memory-fallback";
  return {
    enabled,
    connected,
    mode,
    lastError,
  };
}

export async function closeRedis(): Promise<void> {
  const clients = [
    { name: "cmd", client: cmdClient },
    { name: "pub", client: pubClient },
    { name: "sub", client: subClient },
  ];

  await Promise.all(
    clients.map(async ({ name, client }) => {
      if (!client) return;
      try {
        if (client.isReady) {
          await client.quit();
        } else if (client.isOpen) {
          await client.disconnect();
        }
      } catch (err: any) {
        logger.warn(`Redis [${name}] quit warning: ${err?.message || err}`);
        try {
          if (client.isOpen) {
            await client.disconnect();
          }
        } catch {
          // Ignore force disconnect error
        }
      }
    }),
  );

  cmdClient = null;
  pubClient = null;
  subClient = null;
  initialized = false;
}
