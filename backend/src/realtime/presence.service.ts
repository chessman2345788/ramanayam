import { getRedisCommandClient } from "./redis";
import logger from "../components/logger";

export const VIEWER_TTL_MS = 45_000;
export const TYPING_TTL_SECONDS = 4;
export const ALLOWED_REACTIONS = ["🙏", "🪔", "🌺", "🕉️", "❤️"] as const;
export type AllowedReaction = (typeof ALLOWED_REACTIONS)[number];

interface SocketRegistration {
  streamId: string;
  viewerKey: string;
  userId?: string;
  guestSessionId?: string;
}

// ─── Graceful in-memory fallback (used ONLY when Redis is disabled or temporarily unavailable) ───
const memViewers = new Map<string, Map<string, number>>(); // streamId -> (viewerKey -> lastSeenMs)
const memViewerSockets = new Map<string, Set<string>>(); // `${streamId}:${viewerKey}` -> Set<socketId>
const memSocketMeta = new Map<string, SocketRegistration>(); // socketId -> reg
const memReactions = new Map<string, Record<string, number>>(); // streamId -> counts
const memRateLimits = new Map<string, { count: number; expiresAt: number }>();
const memTyping = new Map<string, number>(); // key -> expiresAt
const memMutes = new Map<string, number>(); // key -> expiresAt

const KEY = {
  viewers: (streamId: string) => `darshan:viewers:${streamId}`,
  viewerSockets: (streamId: string, viewerKey: string) =>
    `darshan:viewer_sockets:${streamId}:${viewerKey}`,
  socketMeta: (socketId: string) => `darshan:socket:${socketId}`,
  reactions: (streamId: string) => `darshan:reactions:${streamId}`,
  typing: (streamId: string, actorKey: string) => `darshan:typing:${streamId}:${actorKey}`,
  rateLimit: (scope: string) => `darshan:rl:${scope}`,
  mute: (streamId: string, actorKey: string) => `darshan:mute:${streamId}:${actorKey}`,
};

function pruneMemViewers(streamId: string, now: number): number {
  const map = memViewers.get(streamId);
  if (!map) return 0;
  for (const [viewerKey, ts] of map.entries()) {
    if (now - ts > VIEWER_TTL_MS) {
      map.delete(viewerKey);
      memViewerSockets.delete(`${streamId}:${viewerKey}`);
    }
  }
  return map.size;
}

export class PresenceService {
  async joinViewer(
    streamId: string,
    socketId: string,
    viewerKey: string,
    identity: { userId?: string; guestSessionId?: string },
  ): Promise<number> {
    const now = Date.now();
    const redis = getRedisCommandClient();

    if (redis) {
      try {
        const viewersKey = KEY.viewers(streamId);
        const socketsKey = KEY.viewerSockets(streamId, viewerKey);
        const socketMetaKey = KEY.socketMeta(socketId);

        const multi = redis.multi();
        multi.sAdd(socketsKey, socketId);
        multi.expire(socketsKey, Math.ceil(VIEWER_TTL_MS / 1000) + 30);
        multi.zAdd(viewersKey, { score: now, value: viewerKey });
        multi.zRemRangeByScore(viewersKey, 0, now - VIEWER_TTL_MS);
        multi.set(socketMetaKey, JSON.stringify({ streamId, viewerKey, ...identity }), {
          EX: Math.ceil(VIEWER_TTL_MS / 1000) + 30,
        });
        multi.zCard(viewersKey);
        const results = await multi.exec();
        const count = Number(results[results.length - 1] ?? 0);
        return Number.isFinite(count) ? count : 0;
      } catch (err: any) {
        logger.warn(`Redis joinViewer fallback triggered: ${err?.message}`);
      }
    }

    memSocketMeta.set(socketId, { streamId, viewerKey, ...identity });
    const composite = `${streamId}:${viewerKey}`;
    if (!memViewerSockets.has(composite)) memViewerSockets.set(composite, new Set());
    memViewerSockets.get(composite)!.add(socketId);

    if (!memViewers.has(streamId)) memViewers.set(streamId, new Map());
    memViewers.get(streamId)!.set(viewerKey, now);
    return pruneMemViewers(streamId, now);
  }

  async heartbeatViewer(streamId: string, socketId: string, viewerKey: string): Promise<number> {
    const now = Date.now();
    const redis = getRedisCommandClient();

    if (redis) {
      try {
        const viewersKey = KEY.viewers(streamId);
        const socketsKey = KEY.viewerSockets(streamId, viewerKey);
        const socketMetaKey = KEY.socketMeta(socketId);

        const multi = redis.multi();
        multi.sAdd(socketsKey, socketId);
        multi.expire(socketsKey, Math.ceil(VIEWER_TTL_MS / 1000) + 30);
        multi.expire(socketMetaKey, Math.ceil(VIEWER_TTL_MS / 1000) + 30);
        multi.zAdd(viewersKey, { score: now, value: viewerKey });
        multi.zRemRangeByScore(viewersKey, 0, now - VIEWER_TTL_MS);
        multi.zCard(viewersKey);
        const results = await multi.exec();
        const count = Number(results[results.length - 1] ?? 0);
        return Number.isFinite(count) ? count : 0;
      } catch (err: any) {
        logger.warn(`Redis heartbeatViewer fallback triggered: ${err?.message}`);
      }
    }

    if (!memViewers.has(streamId)) memViewers.set(streamId, new Map());
    memViewers.get(streamId)!.set(viewerKey, now);
    return pruneMemViewers(streamId, now);
  }

  async leaveViewer(streamId: string, socketId: string, viewerKey: string): Promise<number> {
    const now = Date.now();
    const redis = getRedisCommandClient();

    if (redis) {
      try {
        const viewersKey = KEY.viewers(streamId);
        const socketsKey = KEY.viewerSockets(streamId, viewerKey);
        const socketMetaKey = KEY.socketMeta(socketId);

        await redis.sRem(socketsKey, socketId);
        await redis.del(socketMetaKey);
        const remainingTabs = await redis.sCard(socketsKey);
        if (remainingTabs <= 0) {
          await redis.zRem(viewersKey, viewerKey);
          await redis.del(socketsKey);
        }
        await redis.zRemRangeByScore(viewersKey, 0, now - VIEWER_TTL_MS);
        return await redis.zCard(viewersKey);
      } catch (err: any) {
        logger.warn(`Redis leaveViewer fallback triggered: ${err?.message}`);
      }
    }

    memSocketMeta.delete(socketId);
    const composite = `${streamId}:${viewerKey}`;
    const tabSet = memViewerSockets.get(composite);
    if (tabSet) {
      tabSet.delete(socketId);
      if (tabSet.size === 0) {
        memViewerSockets.delete(composite);
        memViewers.get(streamId)?.delete(viewerKey);
      }
    }
    return pruneMemViewers(streamId, now);
  }

  async getSocketRegistration(socketId: string): Promise<SocketRegistration | null> {
    const redis = getRedisCommandClient();
    if (redis) {
      try {
        const raw = await redis.get(KEY.socketMeta(socketId));
        if (raw) return JSON.parse(raw) as SocketRegistration;
      } catch (err: any) {
        logger.warn(`Redis getSocketRegistration fallback: ${err?.message}`);
      }
    }
    return memSocketMeta.get(socketId) || null;
  }

  async getViewerCount(streamId: string): Promise<number> {
    const now = Date.now();
    const redis = getRedisCommandClient();

    if (redis) {
      try {
        const viewersKey = KEY.viewers(streamId);
        await redis.zRemRangeByScore(viewersKey, 0, now - VIEWER_TTL_MS);
        return await redis.zCard(viewersKey);
      } catch (err: any) {
        logger.warn(`Redis getViewerCount fallback: ${err?.message}`);
      }
    }
    return pruneMemViewers(streamId, now);
  }

  async setTyping(streamId: string, actorKey: string, isTyping: boolean): Promise<boolean> {
    const redis = getRedisCommandClient();
    const key = KEY.typing(streamId, actorKey);

    if (redis) {
      try {
        if (isTyping) {
          await redis.set(key, "1", { EX: TYPING_TTL_SECONDS });
        } else {
          await redis.del(key);
        }
        return true;
      } catch (err: any) {
        logger.warn(`Redis setTyping fallback: ${err?.message}`);
      }
    }

    if (isTyping) {
      memTyping.set(key, Date.now() + TYPING_TTL_SECONDS * 1000);
    } else {
      memTyping.delete(key);
    }
    return true;
  }

  async incrementReaction(
    streamId: string,
    reaction: AllowedReaction,
  ): Promise<Record<string, number>> {
    const redis = getRedisCommandClient();
    const key = KEY.reactions(streamId);

    if (redis) {
      try {
        await redis.hIncrBy(key, reaction, 1);
        await redis.expire(key, 60 * 60 * 24);
        const raw = await redis.hGetAll(key);
        const counts: Record<string, number> = {};
        for (const [k, v] of Object.entries(raw)) {
          counts[k] = Number(v) || 0;
        }
        return counts;
      } catch (err: any) {
        logger.warn(`Redis incrementReaction fallback: ${err?.message}`);
      }
    }

    const current = memReactions.get(streamId) || {};
    current[reaction] = (current[reaction] || 0) + 1;
    memReactions.set(streamId, current);
    return { ...current };
  }

  async getReactionCounts(streamId: string): Promise<Record<string, number>> {
    const redis = getRedisCommandClient();
    const key = KEY.reactions(streamId);

    if (redis) {
      try {
        const raw = await redis.hGetAll(key);
        const counts: Record<string, number> = {};
        for (const [k, v] of Object.entries(raw)) {
          counts[k] = Number(v) || 0;
        }
        return counts;
      } catch (err: any) {
        logger.warn(`Redis getReactionCounts fallback: ${err?.message}`);
      }
    }
    return { ...(memReactions.get(streamId) || {}) };
  }

  async checkRateLimit(
    scope: string,
    maxRequests: number,
    windowMs: number,
  ): Promise<{
    allowed: boolean;
    remaining: number;
    retryAfterMs: number;
  }> {
    const redis = getRedisCommandClient();
    const key = KEY.rateLimit(scope);

    if (redis) {
      try {
        const count = await redis.incr(key);
        if (count === 1) {
          await redis.pExpire(key, windowMs);
        }
        const ttl = await redis.pTTL(key);
        const retryAfterMs = ttl > 0 ? ttl : windowMs;
        return {
          allowed: count <= maxRequests,
          remaining: Math.max(0, maxRequests - count),
          retryAfterMs,
        };
      } catch (err: any) {
        logger.warn(`Redis checkRateLimit fallback: ${err?.message}`);
      }
    }

    const now = Date.now();
    const entry = memRateLimits.get(key);
    if (!entry || entry.expiresAt <= now) {
      memRateLimits.set(key, { count: 1, expiresAt: now + windowMs });
      return { allowed: true, remaining: maxRequests - 1, retryAfterMs: windowMs };
    }
    entry.count += 1;
    return {
      allowed: entry.count <= maxRequests,
      remaining: Math.max(0, maxRequests - entry.count),
      retryAfterMs: Math.max(0, entry.expiresAt - now),
    };
  }

  async setMuteCache(streamId: string, actorKey: string, ttlSeconds: number): Promise<void> {
    const key = KEY.mute(streamId, actorKey);
    const redis = getRedisCommandClient();
    if (redis) {
      try {
        await redis.set(key, "1", { EX: Math.max(1, ttlSeconds) });
        return;
      } catch (err: any) {
        logger.warn(`Redis setMuteCache fallback: ${err?.message}`);
      }
    }
    memMutes.set(key, Date.now() + ttlSeconds * 1000);
  }

  async clearMuteCache(streamId: string, actorKey: string): Promise<void> {
    const key = KEY.mute(streamId, actorKey);
    const redis = getRedisCommandClient();
    if (redis) {
      try {
        await redis.del(key);
      } catch (err: any) {
        logger.warn(`Redis clearMuteCache fallback: ${err?.message}`);
      }
    }
    memMutes.delete(key);
  }

  async isMutedCached(streamId: string, actorKey: string): Promise<boolean> {
    const key = KEY.mute(streamId, actorKey);
    const redis = getRedisCommandClient();
    if (redis) {
      try {
        const val = await redis.get(key);
        if (val === "1") return true;
      } catch (err: any) {
        logger.warn(`Redis isMutedCached fallback: ${err?.message}`);
      }
    }
    const exp = memMutes.get(key);
    if (exp && exp > Date.now()) return true;
    memMutes.delete(key);
    return false;
  }
}

export const presenceService = new PresenceService();
