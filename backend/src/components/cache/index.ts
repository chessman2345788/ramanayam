import { getRedisCommandClient } from "../../realtime/redis";
import logger from "../logger";

export const cache = {
  get: async (key: string): Promise<string | null> => {
    const client = getRedisCommandClient();
    if (!client) return null;
    try {
      return await client.get(key);
    } catch (err: any) {
      logger.warn(`Cache get error (${key}): ${err?.message}`);
      return null;
    }
  },
  set: async (key: string, value: string, expirySeconds?: number): Promise<void> => {
    const client = getRedisCommandClient();
    if (!client) return;
    try {
      if (expirySeconds) {
        await client.set(key, value, { EX: expirySeconds });
      } else {
        await client.set(key, value);
      }
    } catch (err: any) {
      logger.warn(`Cache set error (${key}): ${err?.message}`);
    }
  },
  del: async (key: string): Promise<void> => {
    const client = getRedisCommandClient();
    if (!client) return;
    try {
      await client.del(key);
    } catch (err: any) {
      logger.warn(`Cache del error (${key}): ${err?.message}`);
    }
  },
};
