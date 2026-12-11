import crypto from "crypto";
import { Socket } from "socket.io";
import { AccountStatus, UserRole } from "@prisma/client";
import { verifyAccessToken } from "../modules/auth/auth.utils";
import { prisma } from "../prisma";
import logger from "../components/logger";

export interface SocketIdentity {
  isAuthenticated: boolean;
  userId?: string;
  guestSessionId?: string;
  displayName: string;
  role: UserRole | "GUEST";
  viewerKey: string;
  ipAddress: string;
}

export interface AuthenticatedSocket extends Socket {
  data: {
    identity: SocketIdentity;
    activeStreamId?: string;
  };
}

function extractClientIp(socket: Socket): string {
  const forwarded = socket.handshake.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim().length > 0) {
    return forwarded.split(",")[0].trim();
  }
  return socket.handshake.address || "unknown";
}

function sanitizeGuestName(rawName: unknown): string {
  if (typeof rawName !== "string") return "Devotee";
  const cleaned = Array.from(rawName)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code !== 127 && ch !== "<" && ch !== ">";
    })
    .join("")
    .trim();
  if (!cleaned) return "Devotee";
  return cleaned.slice(0, 32);
}

function normalizeGuestSessionId(rawId: unknown): string {
  if (typeof rawId === "string" && /^[a-zA-Z0-9_-]{12,64}$/.test(rawId)) {
    return rawId;
  }
  return `guest_${crypto.randomUUID()}`;
}

export async function authenticateSocketMiddleware(
  socket: Socket,
  next: (err?: Error) => void,
): Promise<void> {
  const ipAddress = extractClientIp(socket);

  try {
    const authToken =
      (typeof socket.handshake.auth?.token === "string" && socket.handshake.auth.token.trim()) ||
      (typeof socket.handshake.headers.authorization === "string" &&
      socket.handshake.headers.authorization.startsWith("Bearer ")
        ? socket.handshake.headers.authorization.slice(7).trim()
        : null);

    if (authToken) {
      let decoded: { id: string; role: string };
      try {
        decoded = verifyAccessToken(authToken);
      } catch {
        return next(new Error("UNAUTHORIZED: Invalid or expired authentication token"));
      }

      const user = await prisma.user.findUnique({
        where: { id: decoded.id },
        select: {
          id: true,
          firstName: true,
          lastName: true,
          role: true,
          accountStatus: true,
          deletedAt: true,
        },
      });

      if (!user || user.deletedAt) {
        return next(new Error("UNAUTHORIZED: User account not found"));
      }

      if (
        user.accountStatus === AccountStatus.BLOCKED ||
        user.accountStatus === AccountStatus.INACTIVE
      ) {
        return next(new Error("FORBIDDEN: User account is blocked or inactive"));
      }

      const fullName = `${user.firstName || ""} ${user.lastName || ""}`.trim() || "Devotee";
      (socket as AuthenticatedSocket).data.identity = {
        isAuthenticated: true,
        userId: user.id,
        displayName: fullName,
        role: user.role,
        viewerKey: `user:${user.id}`,
        ipAddress,
      };
      return next();
    }

    // Guest session (explicitly permitted for public Live Darshan storefront)
    const guestSessionId = normalizeGuestSessionId(socket.handshake.auth?.guestSessionId);
    const displayName = sanitizeGuestName(socket.handshake.auth?.guestName);

    (socket as AuthenticatedSocket).data.identity = {
      isAuthenticated: false,
      guestSessionId,
      displayName,
      role: "GUEST",
      viewerKey: `guest:${guestSessionId}`,
      ipAddress,
    };
    return next();
  } catch (err: any) {
    logger.error("Socket authentication middleware error:", err?.message || err);
    return next(new Error("INTERNAL_ERROR: Authentication verification failed"));
  }
}
