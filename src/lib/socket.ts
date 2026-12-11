"use client";

import { io, Socket } from "socket.io-client";
import { getAccessToken } from "@/lib/api-axios";

const GUEST_SESSION_STORAGE_KEY = "ramanayam_guest_session_id";
const GUEST_NAME_STORAGE_KEY = "ramanayam_guest_name";

let sharedSocket: Socket | null = null;
let lastAuthToken: string | null = null;

export function getSocketBaseUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_SOCKET_URL;
  if (explicit && explicit.trim().length > 0) {
    return explicit.trim().replace(/\/+$/, "");
  }

  const apiUrl = process.env.NEXT_PUBLIC_API_URL || "http://localhost:5000/api/v1";
  return apiUrl.replace(/\/api(\/v\d+)?\/?$/i, "").replace(/\/+$/, "");
}

export function getOrCreateGuestSessionId(): string {
  if (typeof window === "undefined") return "guest_ssr";
  const existing = localStorage.getItem(GUEST_SESSION_STORAGE_KEY);
  if (existing && /^[a-zA-Z0-9_-]{12,64}$/.test(existing)) {
    return existing;
  }
  const randomId =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? `guest_${crypto.randomUUID()}`
      : `guest_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
  localStorage.setItem(GUEST_SESSION_STORAGE_KEY, randomId);
  return randomId;
}

export function getStoredGuestName(): string | undefined {
  if (typeof window === "undefined") return undefined;
  const val = localStorage.getItem(GUEST_NAME_STORAGE_KEY);
  return val && val.trim().length > 0 ? val.trim() : undefined;
}

export function getDarshanSocket(): Socket {
  const token = getAccessToken();

  if (sharedSocket && lastAuthToken === token) {
    if (!sharedSocket.connected && !sharedSocket.active) {
      sharedSocket.connect();
    }
    return sharedSocket;
  }

  if (sharedSocket) {
    sharedSocket.disconnect();
    sharedSocket = null;
  }

  lastAuthToken = token;
  const socketUrl = getSocketBaseUrl();

  sharedSocket = io(socketUrl, {
    transports: ["websocket", "polling"],
    withCredentials: true,
    autoConnect: true,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10000,
    auth: {
      ...(token ? { token } : {}),
      guestSessionId: getOrCreateGuestSessionId(),
      guestName: getStoredGuestName(),
    },
  });

  return sharedSocket;
}

export function disconnectDarshanSocket(): void {
  if (sharedSocket) {
    sharedSocket.disconnect();
    sharedSocket = null;
    lastAuthToken = null;
  }
}
