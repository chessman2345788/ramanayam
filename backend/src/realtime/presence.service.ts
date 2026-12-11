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

const memViewers = new Map<string, Map<string, number>>(); // streamId -> (viewerKey -> lastSeenMs)
const memViewerSockets = new Map<string, Set<string>>(); // `${streamId}:${viewerKey}` -> Set<socketId>
const memSocketMeta = new Map<string, SocketRegistration>(); // socketId -> reg
const memReactions = new Map<string, Record<string, number>>(); // streamId -> counts
const memRateLimits = new Map<string, { count: number; expiresAt: number }>();
const memTyping = new Map<string, number>(); // key -> expiresAt
const memMutes = new Map<string, number>(); // key -> expiresAt

const KEY = {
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
    memSocketMeta.set(socketId, { streamId, viewerKey, ...identity });

    const composite = `${streamId}:${viewerKey}`;
    if (!memViewerSockets.has(composite)) {
      memViewerSockets.set(composite, new Set());
    }
    memViewerSockets.get(composite)!.add(socketId);

    if (!memViewers.has(streamId)) {
      memViewers.set(streamId, new Map());
    }
    memViewers.get(streamId)!.set(viewerKey, now);
    return pruneMemViewers(streamId, now);
  }

  async heartbeatViewer(streamId: string, socketId: string, viewerKey: string): Promise<number> {
    const now = Date.now();
    const composite = `${streamId}:${viewerKey}`;
    if (!memViewerSockets.has(composite)) {
      memViewerSockets.set(composite, new Set());
    }
    memViewerSockets.get(composite)!.add(socketId);

    if (!memViewers.has(streamId)) {
      memViewers.set(streamId, new Map());
    }
    memViewers.get(streamId)!.set(viewerKey, now);
    return pruneMemViewers(streamId, now);
  }

  async leaveViewer(streamId: string, socketId: string, viewerKey: string): Promise<number> {
    const now = Date.now();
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
    return memSocketMeta.get(socketId) || null;
  }

  async getViewerCount(streamId: string): Promise<number> {
    return pruneMemViewers(streamId, Date.now());
  }

  async setTyping(streamId: string, actorKey: string, isTyping: boolean): Promise<boolean> {
    const key = KEY.typing(streamId, actorKey);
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
    const current = memReactions.get(streamId) || {};
    current[reaction] = (current[reaction] || 0) + 1;
    memReactions.set(streamId, current);
    return { ...current };
  }

  async getReactionCounts(streamId: string): Promise<Record<string, number>> {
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
    const key = KEY.rateLimit(scope);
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
    memMutes.set(key, Date.now() + ttlSeconds * 1000);
  }

  async clearMuteCache(streamId: string, actorKey: string): Promise<void> {
    const key = KEY.mute(streamId, actorKey);
    memMutes.delete(key);
  }

  async isMutedCached(streamId: string, actorKey: string): Promise<boolean> {
    const key = KEY.mute(streamId, actorKey);
    const exp = memMutes.get(key);
    if (exp && exp > Date.now()) return true;
    memMutes.delete(key);
    return false;
  }
}

export const presenceService = new PresenceService();
