import http from "http";
import { Server as SocketIOServer, Socket } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import { z } from "zod";
import { AccountStatus, ChatModerationStatus, ModerationAction } from "@prisma/client";
import { prisma } from "../prisma";
import logger from "../components/logger";
import { initRedis, getRedisAdapterClients, closeRedis } from "./redis";
import { ALLOWED_REACTIONS, AllowedReaction, presenceService } from "./presence.service";
import { AuthenticatedSocket, authenticateSocketMiddleware } from "./socket.auth";

const MAX_MESSAGE_LENGTH = 500;
const CHAT_HISTORY_LIMIT = 50;
const VIEWER_SWEEP_INTERVAL_MS = 15_000;

export const darshanRoomName = (streamId: string): string => `darshan:${streamId}`;

const joinLeaveSchema = z.object({
  streamId: z.string().trim().min(1).max(128),
});

const chatSendSchema = z.object({
  streamId: z.string().trim().min(1).max(128),
  message: z.string().min(1).max(1000),
  clientMessageId: z.string().trim().min(1).max(100).optional(),
});

const chatTypingSchema = z.object({
  streamId: z.string().trim().min(1).max(128),
  isTyping: z.boolean(),
});

const reactionSendSchema = z.object({
  streamId: z.string().trim().min(1).max(128),
  reaction: z.enum(ALLOWED_REACTIONS),
});

const heartbeatSchema = z.object({
  streamId: z.string().trim().min(1).max(128),
});

let ioInstance: SocketIOServer | null = null;
let sweepInterval: NodeJS.Timeout | null = null;

function getAllowedCorsOrigins(): string[] {
  const raw =
    process.env.CORS_ALLOWED_ORIGINS || process.env.CORS_ORIGIN || "http://localhost:3000";
  return raw
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
}

function sanitizeChatMessage(raw: string): string {
  // Strip ASCII control characters and HTML angle brackets, then collapse whitespace
  return Array.from(raw)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      if (code === 9 || code === 10 || code === 13) return true;
      return code >= 32 && code !== 127 && ch !== "<" && ch !== ">";
    })
    .join("")
    .replace(/\s+/g, " ")
    .trim();
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function resolveActiveStream(streamIdOrSlug: string) {
  const trimmed = streamIdOrSlug.trim();
  const whereClause = UUID_REGEX.test(trimmed)
    ? { OR: [{ id: trimmed }, { slug: trimmed }], isActive: true }
    : { slug: trimmed, isActive: true };

  return prisma.liveStream.findFirst({
    where: whereClause,
  });
}

export function formatPublicChatMessage(row: {
  id: string;
  streamId: string;
  userId: string | null;
  guestName: string | null;
  clientMessageId: string | null;
  message: string;
  moderationStatus: ChatModerationStatus;
  createdAt: Date;
  user?: {
    id: string;
    firstName: string;
    lastName: string;
    role: string;
    profileImage: string | null;
  } | null;
}) {
  const author = row.user
    ? `${row.user.firstName || ""} ${row.user.lastName || ""}`.trim() || "Devotee"
    : row.guestName || "Devotee";

  return {
    id: row.id,
    streamId: row.streamId,
    userId: row.userId,
    author,
    userName: author,
    isGuest: !row.userId,
    isAdmin: row.user?.role === "ADMIN",
    avatarUrl: row.user?.profileImage || null,
    message: row.message,
    content: row.message,
    clientMessageId: row.clientMessageId,
    moderationStatus: row.moderationStatus,
    createdAt: row.createdAt.toISOString(),
  };
}

export function formatPublicStream(stream: {
  id: string;
  slug: string;
  title: string;
  templeName: string;
  location: string;
  deity: string;
  currentAarti: string | null;
  description: string | null;
  thumbnailUrl: string | null;
  playbackId: string | null;
  streamUrl: string | null;
  status: string;
  scheduledAt: Date | null;
  startedAt: Date | null;
  endedAt: Date | null;
  aartiSchedule: unknown;
  isFeatured: boolean;
}) {
  return {
    id: stream.id,
    slug: stream.slug,
    title: stream.title,
    temple: stream.templeName,
    templeName: stream.templeName,
    location: stream.location,
    deity: stream.deity,
    currentAarti: stream.currentAarti,
    description: stream.description,
    thumbnailUrl: stream.thumbnailUrl,
    playbackId: stream.playbackId,
    streamUrl: stream.streamUrl,
    status: stream.status,
    isLive: stream.status === "LIVE",
    scheduledAt: stream.scheduledAt ? stream.scheduledAt.toISOString() : null,
    startedAt: stream.startedAt ? stream.startedAt.toISOString() : null,
    endedAt: stream.endedAt ? stream.endedAt.toISOString() : null,
    aartiSchedule: Array.isArray(stream.aartiSchedule) ? stream.aartiSchedule : [],
    isFeatured: stream.isFeatured,
  };
}

async function isActorMutedOrBlocked(
  streamId: string,
  identity: AuthenticatedSocket["data"]["identity"],
): Promise<{ blocked: boolean; reason?: string }> {
  // 1. Check account status in DB for authenticated users
  if (identity.userId) {
    const user = await prisma.user.findUnique({
      where: { id: identity.userId },
      select: { accountStatus: true, deletedAt: true },
    });
    if (
      !user ||
      user.deletedAt ||
      user.accountStatus === AccountStatus.BLOCKED ||
      user.accountStatus === AccountStatus.INACTIVE
    ) {
      return {
        blocked: true,
        reason: "Your account is restricted from participating in live chat.",
      };
    }
  }

  // 2. Fast Redis mute cache check
  if (await presenceService.isMutedCached(streamId, identity.viewerKey)) {
    return { blocked: true, reason: "You are temporarily muted in this Darshan chat." };
  }

  // 3. Authoritative PostgreSQL moderation check
  const now = new Date();
  const targetCondition = identity.userId
    ? { targetUserId: identity.userId }
    : { targetGuestSessionId: identity.guestSessionId };

  const latestAction = await prisma.chatModeration.findFirst({
    where: {
      streamId,
      ...targetCondition,
      action: {
        in: [ModerationAction.MUTE_USER, ModerationAction.UNMUTE_USER, ModerationAction.BLOCK_USER],
      },
    },
    orderBy: { createdAt: "desc" },
  });

  if (!latestAction || latestAction.action === ModerationAction.UNMUTE_USER) {
    return { blocked: false };
  }

  if (latestAction.action === ModerationAction.BLOCK_USER) {
    return { blocked: true, reason: "You have been blocked from this Darshan chat." };
  }

  if (latestAction.action === ModerationAction.MUTE_USER) {
    if (!latestAction.expiresAt || latestAction.expiresAt > now) {
      const ttlSeconds = latestAction.expiresAt
        ? Math.max(1, Math.ceil((latestAction.expiresAt.getTime() - now.getTime()) / 1000))
        : 3600;
      await presenceService.setMuteCache(streamId, identity.viewerKey, ttlSeconds);
      return { blocked: true, reason: "You are currently muted in this Darshan chat." };
    }
  }

  return { blocked: false };
}

async function leaveStreamRoom(socket: AuthenticatedSocket, streamId: string): Promise<void> {
  const room = darshanRoomName(streamId);
  const { identity } = socket.data;

  await socket.leave(room);
  if (socket.data.activeStreamId === streamId) {
    socket.data.activeStreamId = undefined;
  }

  const viewerCount = await presenceService.leaveViewer(streamId, socket.id, identity.viewerKey);
  await presenceService.setTyping(streamId, identity.viewerKey, false);

  try {
    await prisma.liveViewerSession.updateMany({
      where: { streamId, socketId: socket.id, leftAt: null },
      data: { leftAt: new Date() },
    });
  } catch (err: any) {
    logger.warn(`Failed to close LiveViewerSession on leave: ${err?.message}`);
  }

  ioInstance?.to(room).emit("viewer:update", {
    streamId,
    viewerCount,
  });
}

export async function createSocketServer(httpServer: http.Server): Promise<SocketIOServer> {
  const allowedOrigins = getAllowedCorsOrigins();

  const io = new SocketIOServer(httpServer, {
    cors: {
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error(`Socket CORS: Origin '${origin}' is not allowed`));
      },
      credentials: true,
      methods: ["GET", "POST"],
    },
    transports: ["websocket", "polling"],
    pingInterval: 25_000,
    pingTimeout: 20_000,
    maxHttpBufferSize: 16 * 1024, // 16 KB cap per payload
  });

  // Connect Redis and attach Socket.IO Redis Adapter if enabled/available
  await initRedis();
  const adapterClients = getRedisAdapterClients();
  if (adapterClients) {
    io.adapter(createAdapter(adapterClients.pubClient, adapterClients.subClient));
    logger.info("Socket.IO Redis Adapter attached for horizontal scaling.");
  } else {
    logger.warn("Socket.IO running without Redis Adapter (single-instance fallback).");
  }

  io.use(authenticateSocketMiddleware);

  io.on("connection", (rawSocket: Socket) => {
    const socket = rawSocket as AuthenticatedSocket;
    const { identity } = socket.data;

    logger.debug(`Socket connected: ${socket.id} (${identity.viewerKey})`);

    // Send verified session info (no sensitive fields)
    socket.emit("session:ready", {
      isAuthenticated: identity.isAuthenticated,
      displayName: identity.displayName,
      guestSessionId: identity.guestSessionId || null,
      role: identity.role,
    });

    socket.on("darshan:join", async (payload: unknown, ack?: (res: any) => void) => {
      try {
        const parsed = joinLeaveSchema.safeParse(payload);
        if (!parsed.success) {
          const errMsg = "Invalid darshan:join payload.";
          socket.emit("chat:error", { code: "INVALID_PAYLOAD", message: errMsg });
          ack?.({ success: false, message: errMsg });
          return;
        }

        const stream = await resolveActiveStream(parsed.data.streamId);
        if (!stream) {
          const errMsg = "Darshan stream not found or unavailable.";
          socket.emit("chat:error", { code: "STREAM_NOT_FOUND", message: errMsg });
          ack?.({ success: false, message: errMsg });
          return;
        }

        // Automatically leave previous stream room if switching streams
        if (socket.data.activeStreamId && socket.data.activeStreamId !== stream.id) {
          await leaveStreamRoom(socket, socket.data.activeStreamId);
        }

        const room = darshanRoomName(stream.id);
        await socket.join(room);
        socket.data.activeStreamId = stream.id;

        const viewerCount = await presenceService.joinViewer(
          stream.id,
          socket.id,
          identity.viewerKey,
          {
            userId: identity.userId,
            guestSessionId: identity.guestSessionId,
          },
        );

        try {
          await prisma.liveViewerSession.create({
            data: {
              streamId: stream.id,
              userId: identity.userId || null,
              anonymousSessionId: identity.guestSessionId || identity.viewerKey,
              socketId: socket.id,
            },
          });
        } catch (sessionErr: any) {
          logger.warn(`Could not record LiveViewerSession: ${sessionErr?.message}`);
        }

        const [recentMessages, reactionCounts] = await Promise.all([
          prisma.liveChatMessage.findMany({
            where: {
              streamId: stream.id,
              moderationStatus: ChatModerationStatus.VISIBLE,
            },
            orderBy: { createdAt: "desc" },
            take: CHAT_HISTORY_LIMIT,
            include: {
              user: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  role: true,
                  profileImage: true,
                },
              },
            },
          }),
          presenceService.getReactionCounts(stream.id),
        ]);

        const history = recentMessages.reverse().map(formatPublicChatMessage);

        socket.emit("chat:history", {
          streamId: stream.id,
          messages: history,
        });

        socket.emit("stream:status", {
          streamId: stream.id,
          stream: formatPublicStream(stream),
        });

        socket.emit("reaction:update", {
          streamId: stream.id,
          counts: reactionCounts,
        });

        io.to(room).emit("viewer:update", {
          streamId: stream.id,
          viewerCount,
        });

        ack?.({
          success: true,
          streamId: stream.id,
          viewerCount,
        });
      } catch (err: any) {
        logger.error("Error in darshan:join:", err?.message || err);
        socket.emit("chat:error", { code: "JOIN_FAILED", message: "Unable to join Darshan room." });
        ack?.({ success: false, message: "Unable to join Darshan room." });
      }
    });

    socket.on("darshan:leave", async (payload: unknown, ack?: (res: any) => void) => {
      try {
        const parsed = joinLeaveSchema.safeParse(payload);
        if (!parsed.success) {
          ack?.({ success: false, message: "Invalid streamId." });
          return;
        }
        const stream = await resolveActiveStream(parsed.data.streamId);
        const targetStreamId = stream?.id || parsed.data.streamId;
        await leaveStreamRoom(socket, targetStreamId);
        ack?.({ success: true, streamId: targetStreamId });
      } catch (err: any) {
        logger.error("Error in darshan:leave:", err?.message || err);
        ack?.({ success: false, message: "Failed to leave room." });
      }
    });

    socket.on("chat:send", async (payload: unknown, ack?: (res: any) => void) => {
      try {
        const parsed = chatSendSchema.safeParse(payload);
        if (!parsed.success) {
          const msg = "Invalid chat message payload.";
          socket.emit("chat:error", { code: "INVALID_MESSAGE", message: msg });
          ack?.({ success: false, message: msg });
          return;
        }

        const cleanMessage = sanitizeChatMessage(parsed.data.message);
        if (!cleanMessage) {
          const msg = "Message cannot be empty.";
          socket.emit("chat:error", { code: "EMPTY_MESSAGE", message: msg });
          ack?.({ success: false, message: msg });
          return;
        }

        if (cleanMessage.length > MAX_MESSAGE_LENGTH) {
          const msg = `Message exceeds maximum length of ${MAX_MESSAGE_LENGTH} characters.`;
          socket.emit("chat:error", { code: "MESSAGE_TOO_LONG", message: msg });
          ack?.({ success: false, message: msg });
          return;
        }

        const stream = await resolveActiveStream(parsed.data.streamId);
        if (!stream) {
          const msg = "Darshan stream not found.";
          socket.emit("chat:error", { code: "STREAM_NOT_FOUND", message: msg });
          ack?.({ success: false, message: msg });
          return;
        }

        const room = darshanRoomName(stream.id);
        if (!socket.rooms.has(room)) {
          const msg = "You must join this Darshan room before sending messages.";
          socket.emit("chat:error", { code: "NOT_IN_ROOM", message: msg });
          ack?.({ success: false, message: msg });
          return;
        }

        // Check mute / block status
        const restriction = await isActorMutedOrBlocked(stream.id, identity);
        if (restriction.blocked) {
          socket.emit("chat:error", {
            code: "MODERATION_RESTRICTED",
            message: restriction.reason || "You cannot send messages in this chat.",
          });
          ack?.({ success: false, message: restriction.reason });
          return;
        }

        // Per-user/guest AND per-IP rate limiting in Redis
        const [userLimit, ipLimit] = await Promise.all([
          presenceService.checkRateLimit(
            `chat:actor:${stream.id}:${identity.viewerKey}`,
            5,
            10_000,
          ),
          presenceService.checkRateLimit(`chat:ip:${stream.id}:${identity.ipAddress}`, 15, 10_000),
        ]);

        if (!userLimit.allowed || !ipLimit.allowed) {
          const msg = "You are sending messages too quickly. Please wait a moment.";
          socket.emit("chat:error", {
            code: "RATE_LIMITED",
            message: msg,
            retryAfterMs: Math.max(userLimit.retryAfterMs, ipLimit.retryAfterMs),
          });
          ack?.({ success: false, message: msg });
          return;
        }

        // Prevent duplicate message submission via clientMessageId
        const clientMessageId = parsed.data.clientMessageId || null;
        if (clientMessageId) {
          const existing = await prisma.liveChatMessage.findUnique({
            where: {
              streamId_clientMessageId: {
                streamId: stream.id,
                clientMessageId,
              },
            },
            include: {
              user: {
                select: {
                  id: true,
                  firstName: true,
                  lastName: true,
                  role: true,
                  profileImage: true,
                },
              },
            },
          });

          if (existing) {
            const formatted = formatPublicChatMessage(existing);
            ack?.({ success: true, duplicate: true, message: formatted });
            return;
          }
        }

        // Persist to PostgreSQL BEFORE broadcasting!
        const persisted = await prisma.liveChatMessage.create({
          data: {
            streamId: stream.id,
            userId: identity.userId || null,
            guestName: identity.isAuthenticated ? null : identity.displayName,
            guestSessionId: identity.isAuthenticated ? null : identity.guestSessionId,
            clientMessageId,
            message: cleanMessage,
            moderationStatus: ChatModerationStatus.VISIBLE,
          },
          include: {
            user: {
              select: {
                id: true,
                firstName: true,
                lastName: true,
                role: true,
                profileImage: true,
              },
            },
          },
        });

        await presenceService.setTyping(stream.id, identity.viewerKey, false);

        const publicMessage = formatPublicChatMessage(persisted);
        io.to(room).emit("chat:new", publicMessage);
        io.to(room).emit("chat:typing", {
          streamId: stream.id,
          actorKey: identity.viewerKey,
          displayName: identity.displayName,
          isTyping: false,
        });

        ack?.({ success: true, message: publicMessage });
      } catch (err: any) {
        logger.error("Failed to persist/broadcast chat message:", err?.message || err);
        const msg = "Unable to send message right now. Please try again.";
        socket.emit("chat:error", { code: "PERSISTENCE_FAILED", message: msg });
        ack?.({ success: false, message: msg });
      }
    });

    socket.on("chat:typing", async (payload: unknown) => {
      try {
        const parsed = chatTypingSchema.safeParse(payload);
        if (!parsed.success) return;

        const stream = await resolveActiveStream(parsed.data.streamId);
        if (!stream) return;

        const room = darshanRoomName(stream.id);
        if (!socket.rooms.has(room)) return;

        if (parsed.data.isTyping) {
          const throttle = await presenceService.checkRateLimit(
            `typing:${stream.id}:${identity.viewerKey}`,
            2,
            1500,
          );
          if (!throttle.allowed) return;
        }

        await presenceService.setTyping(stream.id, identity.viewerKey, parsed.data.isTyping);
        socket.to(room).emit("chat:typing", {
          streamId: stream.id,
          actorKey: identity.viewerKey,
          displayName: identity.displayName,
          isTyping: parsed.data.isTyping,
        });
      } catch (err: any) {
        logger.warn("Error in chat:typing:", err?.message || err);
      }
    });

    socket.on("reaction:send", async (payload: unknown, ack?: (res: any) => void) => {
      try {
        const parsed = reactionSendSchema.safeParse(payload);
        if (!parsed.success) {
          const msg = "Invalid reaction.";
          socket.emit("chat:error", { code: "INVALID_REACTION", message: msg });
          ack?.({ success: false, message: msg });
          return;
        }

        const stream = await resolveActiveStream(parsed.data.streamId);
        if (!stream) {
          ack?.({ success: false, message: "Stream not found." });
          return;
        }

        const room = darshanRoomName(stream.id);
        if (!socket.rooms.has(room)) {
          ack?.({ success: false, message: "Join Darshan room before reacting." });
          return;
        }

        const [actorLimit, ipLimit] = await Promise.all([
          presenceService.checkRateLimit(
            `react:actor:${stream.id}:${identity.viewerKey}`,
            10,
            10_000,
          ),
          presenceService.checkRateLimit(`react:ip:${stream.id}:${identity.ipAddress}`, 25, 10_000),
        ]);

        if (!actorLimit.allowed || !ipLimit.allowed) {
          const msg = "Too many reactions sent. Please pause briefly.";
          socket.emit("chat:error", { code: "REACTION_RATE_LIMITED", message: msg });
          ack?.({ success: false, message: msg });
          return;
        }

        const counts = await presenceService.incrementReaction(
          stream.id,
          parsed.data.reaction as AllowedReaction,
        );

        io.to(room).emit("reaction:update", {
          streamId: stream.id,
          reaction: parsed.data.reaction,
          counts,
          author: identity.displayName,
        });

        ack?.({ success: true, counts });
      } catch (err: any) {
        logger.error("Error in reaction:send:", err?.message || err);
        ack?.({ success: false, message: "Failed to send reaction." });
      }
    });

    socket.on("viewer:heartbeat", async (payload: unknown) => {
      try {
        const parsed = heartbeatSchema.safeParse(payload);
        if (!parsed.success) return;

        const stream = await resolveActiveStream(parsed.data.streamId);
        if (!stream) return;

        const room = darshanRoomName(stream.id);
        if (!socket.rooms.has(room)) return;

        const throttle = await presenceService.checkRateLimit(`hb:${socket.id}`, 3, 5000);
        if (!throttle.allowed) return;

        const viewerCount = await presenceService.heartbeatViewer(
          stream.id,
          socket.id,
          identity.viewerKey,
        );

        try {
          await prisma.liveViewerSession.updateMany({
            where: { streamId: stream.id, socketId: socket.id, leftAt: null },
            data: { lastHeartbeatAt: new Date() },
          });
        } catch {
          // Non-fatal analytics update
        }

        io.to(room).emit("viewer:update", {
          streamId: stream.id,
          viewerCount,
        });
      } catch (err: any) {
        logger.warn("Error in viewer:heartbeat:", err?.message || err);
      }
    });

    socket.on("disconnecting", async () => {
      try {
        const rooms = Array.from(socket.rooms);
        for (const room of rooms) {
          if (room.startsWith("darshan:")) {
            const streamId = room.slice("darshan:".length);
            await leaveStreamRoom(socket, streamId);
          }
        }
      } catch (err: any) {
        logger.warn("Error during socket disconnecting:", err?.message || err);
      }
    });

    socket.on("disconnect", (reason) => {
      logger.debug(`Socket disconnected: ${socket.id} (${reason})`);
    });
  });

  // Periodic sweep to expire inactive viewer heartbeats and update rooms
  sweepInterval = setInterval(async () => {
    try {
      const adapterRooms = io.sockets.adapter.rooms;
      for (const [roomName, sockets] of adapterRooms.entries()) {
        if (roomName.startsWith("darshan:") && sockets.size > 0) {
          const streamId = roomName.slice("darshan:".length);
          const viewerCount = await presenceService.getViewerCount(streamId);
          io.to(roomName).emit("viewer:update", { streamId, viewerCount });
        }
      }
    } catch (err: any) {
      logger.warn("Viewer sweep error:", err?.message || err);
    }
  }, VIEWER_SWEEP_INTERVAL_MS);

  ioInstance = io;
  return io;
}

export function getSocketServer(): SocketIOServer | null {
  return ioInstance;
}

export function emitToDarshanRoom(streamId: string, event: string, payload: unknown): void {
  if (!ioInstance) return;
  ioInstance.to(darshanRoomName(streamId)).emit(event, payload);
}

export async function closeSocketServer(): Promise<void> {
  if (sweepInterval) {
    clearInterval(sweepInterval);
    sweepInterval = null;
  }

  if (ioInstance) {
    await new Promise<void>((resolve) => {
      ioInstance!.close(() => {
        logger.info("Socket.IO server closed.");
        resolve();
      });
    });
    ioInstance = null;
  }

  await closeRedis();
}
