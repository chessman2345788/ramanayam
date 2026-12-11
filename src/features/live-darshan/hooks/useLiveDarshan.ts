"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getDarshanSocket } from "@/lib/socket";
import { LiveChatMessageItem, LiveDarshanService } from "@/services/liveDarshan.service";
import type { LiveDarshan } from "@/types/products";

const MAX_CHAT_LENGTH = 500;
const HEARTBEAT_INTERVAL_MS = 15_000;
const TYPING_EMIT_THROTTLE_MS = 1_500;

export type AllowedReaction = "🙏" | "🪔" | "🌺" | "🕉️" | "❤️";
export type SocketConnectionState = "connecting" | "connected" | "reconnecting" | "offline";

export interface TypingUser {
  actorKey: string;
  displayName: string;
}

function makeClientMessageId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `msg_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export function useLiveDarshan(initialStream: LiveDarshan) {
  const [streams, setStreams] = useState<LiveDarshan[]>([initialStream]);
  const [stream, setStream] = useState<LiveDarshan>(initialStream);
  const [messages, setMessages] = useState<LiveChatMessageItem[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [imgError, setImgError] = useState(false);
  const [viewerCount, setViewerCount] = useState<number>(0);
  const [reactionCounts, setReactionCounts] = useState<Record<string, number>>({});
  const [typingUsers, setTypingUsers] = useState<TypingUser[]>([]);
  const [connectionState, setConnectionState] = useState<SocketConnectionState>("connecting");
  const [chatError, setChatError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isLoadingStream, setIsLoadingStream] = useState(true);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);

  const activeStreamIdRef = useRef<string>(initialStream.id);
  const lastTypingSentAtRef = useRef<number>(0);
  const typingTimeoutsRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  // 1. Fetch real stream metadata from backend
  useEffect(() => {
    let cancelled = false;

    const loadStreams = async () => {
      setIsLoadingStream(true);
      try {
        const fetched = await LiveDarshanService.fetchStreams();
        if (cancelled) return;
        if (fetched.length > 0) {
          setStreams(fetched);
          const featured = fetched.find((s) => s.isLive) || fetched.find((s) => s.isFeatured) || fetched[0];
          setStream(featured);
          setViewerCount(featured.viewerCount || 0);
          setReactionCounts(featured.reactionCounts || {});
          activeStreamIdRef.current = featured.id;
        }
      } catch {
        // Keep initialStream metadata in offline/fallback state without faking live status
        if (!cancelled) {
          setStream((prev) => ({ ...prev, isLive: false, status: "OFFLINE", viewerCount: 0 }));
          setViewerCount(0);
        }
      } finally {
        if (!cancelled) {
          setIsLoadingStream(false);
        }
      }
    };

    loadStreams();
    return () => {
      cancelled = true;
    };
  }, []);

  // 2. Connect Socket.IO, join active Darshan room, manage heartbeat & cleanup
  useEffect(() => {
    const streamId = stream.id;
    // Skip placeholder static IDs like "ld-1" until real UUID stream is loaded
    const isBackendStream = /^[0-9a-f-]{36}$/i.test(streamId) || Boolean(stream.slug);
    if (!isBackendStream) return;

    activeStreamIdRef.current = streamId;
    const socket = getDarshanSocket();

    const joinRoom = () => {
      socket.emit("darshan:join", { streamId }, (ack?: { success: boolean; viewerCount?: number; message?: string }) => {
        setConnectionState("connected");
        if (ack && !ack.success && ack.message) {
          setChatError(ack.message);
        } else if (ack && typeof ack.viewerCount === "number") {
          setViewerCount(ack.viewerCount);
        }
      });
    };

    const handleConnect = () => {
      setConnectionState("connected");
      setChatError(null);
      joinRoom();
    };

    const handleDisconnect = () => {
      setConnectionState("offline");
    };

    const handleReconnectAttempt = () => {
      setConnectionState("reconnecting");
    };

    const handleConnectError = () => {
      setConnectionState("offline");
    };

    const handleChatHistory = (payload: { streamId: string; messages: LiveChatMessageItem[] }) => {
      if (payload.streamId !== activeStreamIdRef.current) return;
      setMessages(Array.isArray(payload.messages) ? payload.messages : []);
    };

    const handleChatNew = (msg: LiveChatMessageItem) => {
      if (msg.streamId !== activeStreamIdRef.current) return;
      setMessages((prev) => {
        if (prev.some((m) => m.id === msg.id || (msg.clientMessageId && m.clientMessageId === msg.clientMessageId))) {
          return prev;
        }
        return [...prev, msg];
      });
    };

    const handleChatModerated = (payload: {
      streamId: string;
      messageId: string;
      moderationStatus: string;
    }) => {
      if (payload.streamId !== activeStreamIdRef.current) return;
      if (payload.moderationStatus === "DELETED" || payload.moderationStatus === "HIDDEN") {
        setMessages((prev) => prev.filter((m) => m.id !== payload.messageId));
      }
    };

    const handleChatError = (err: { code?: string; message?: string }) => {
      setChatError(err?.message || "Unable to complete chat action.");
    };

    const handleViewerUpdate = (payload: { streamId: string; viewerCount: number }) => {
      if (payload.streamId !== activeStreamIdRef.current) return;
      setViewerCount(payload.viewerCount);
    };

    const handleReactionUpdate = (payload: { streamId: string; counts: Record<string, number> }) => {
      if (payload.streamId !== activeStreamIdRef.current) return;
      if (payload.counts) {
        setReactionCounts(payload.counts);
      }
    };

    const handleStreamStatus = (payload: { streamId: string; stream: LiveDarshan }) => {
      if (payload.streamId !== activeStreamIdRef.current) return;
      if (payload.stream) {
        setStream((prev) => ({
          ...prev,
          ...payload.stream,
          temple: payload.stream.templeName || payload.stream.temple || prev.temple,
          isLive: payload.stream.status === "LIVE",
        }));
      }
    };

    const handleChatTyping = (payload: {
      streamId: string;
      actorKey: string;
      displayName: string;
      isTyping: boolean;
    }) => {
      if (payload.streamId !== activeStreamIdRef.current) return;
      const existingTimeout = typingTimeoutsRef.current.get(payload.actorKey);
      if (existingTimeout) {
        clearTimeout(existingTimeout);
        typingTimeoutsRef.current.delete(payload.actorKey);
      }

      if (!payload.isTyping) {
        setTypingUsers((prev) => prev.filter((u) => u.actorKey !== payload.actorKey));
        return;
      }

      setTypingUsers((prev) => {
        if (prev.some((u) => u.actorKey === payload.actorKey)) return prev;
        return [...prev, { actorKey: payload.actorKey, displayName: payload.displayName }];
      });

      const timeoutId = setTimeout(() => {
        setTypingUsers((prev) => prev.filter((u) => u.actorKey !== payload.actorKey));
        typingTimeoutsRef.current.delete(payload.actorKey);
      }, 4500);
      typingTimeoutsRef.current.set(payload.actorKey, timeoutId);
    };

    socket.on("connect", handleConnect);
    socket.on("disconnect", handleDisconnect);
    socket.io.on("reconnect_attempt", handleReconnectAttempt);
    socket.on("connect_error", handleConnectError);
    socket.on("chat:history", handleChatHistory);
    socket.on("chat:new", handleChatNew);
    socket.on("chat:moderated", handleChatModerated);
    socket.on("chat:error", handleChatError);
    socket.on("viewer:update", handleViewerUpdate);
    socket.on("reaction:update", handleReactionUpdate);
    socket.on("stream:status", handleStreamStatus);
    socket.on("chat:typing", handleChatTyping);

    if (socket.connected) {
      joinRoom();
    }

    const heartbeatTimer = setInterval(() => {
      if (socket.connected) {
        socket.emit("viewer:heartbeat", { streamId });
      }
    }, HEARTBEAT_INTERVAL_MS);

    const timeoutsMap = typingTimeoutsRef.current;

    return () => {
      clearInterval(heartbeatTimer);
      timeoutsMap.forEach((t) => clearTimeout(t));
      timeoutsMap.clear();

      if (socket.connected) {
        socket.emit("darshan:leave", { streamId });
      }
      socket.off("connect", handleConnect);
      socket.off("disconnect", handleDisconnect);
      socket.io.off("reconnect_attempt", handleReconnectAttempt);
      socket.off("connect_error", handleConnectError);
      socket.off("chat:history", handleChatHistory);
      socket.off("chat:new", handleChatNew);
      socket.off("chat:moderated", handleChatModerated);
      socket.off("chat:error", handleChatError);
      socket.off("viewer:update", handleViewerUpdate);
      socket.off("reaction:update", handleReactionUpdate);
      socket.off("stream:status", handleStreamStatus);
      socket.off("chat:typing", handleChatTyping);
    };
  }, [stream.id, stream.slug]);

  const handleChatInputChange = useCallback(
    (value: string) => {
      setChatInput(value);
      if (chatError) setChatError(null);

      const streamId = activeStreamIdRef.current;
      const socket = getDarshanSocket();
      if (!socket.connected || !streamId) return;

      const now = Date.now();
      if (value.trim().length > 0 && now - lastTypingSentAtRef.current >= TYPING_EMIT_THROTTLE_MS) {
        lastTypingSentAtRef.current = now;
        socket.emit("chat:typing", { streamId, isTyping: true });
      } else if (value.trim().length === 0) {
        socket.emit("chat:typing", { streamId, isTyping: false });
      }
    },
    [chatError],
  );

  const handleSendMessage = useCallback(
    (e: React.FormEvent) => {
      e.preventDefault();
      const trimmed = chatInput.trim();
      if (!trimmed) return;

      if (trimmed.length > MAX_CHAT_LENGTH) {
        setChatError(`Message must be ${MAX_CHAT_LENGTH} characters or less.`);
        return;
      }

      const socket = getDarshanSocket();
      if (!socket.connected) {
        setChatError("Connecting to live chat... please try again in a moment.");
        return;
      }

      const streamId = activeStreamIdRef.current;
      const clientMessageId = makeClientMessageId();
      setIsSending(true);
      setChatError(null);

      socket.emit(
        "chat:send",
        { streamId, message: trimmed, clientMessageId },
        (ack?: { success: boolean; message?: string | LiveChatMessageItem }) => {
          setIsSending(false);
          if (!ack?.success) {
            setChatError(
              typeof ack?.message === "string"
                ? ack.message
                : "Message could not be sent. Please try again.",
            );
            return;
          }

          setChatInput("");
          if (ack.message && typeof ack.message === "object") {
            const persisted = ack.message as LiveChatMessageItem;
            setMessages((prev) => {
              if (prev.some((m) => m.id === persisted.id)) return prev;
              return [...prev, persisted];
            });
          }
        },
      );
    },
    [chatInput],
  );

  const sendReaction = useCallback((reaction: AllowedReaction) => {
    const socket = getDarshanSocket();
    if (!socket.connected) return;
    socket.emit("reaction:send", { streamId: activeStreamIdRef.current, reaction });
  }, []);

  const loadOlderMessages = useCallback(async () => {
    const cursor = nextCursor || messages[0]?.id;
    if (!cursor) return;
    try {
      const res = await LiveDarshanService.fetchChatHistory(activeStreamIdRef.current, cursor, 50);
      setMessages((prev) => {
        const existingIds = new Set(prev.map((m) => m.id));
        const older = res.messages.filter((m) => !existingIds.has(m.id));
        return [...older, ...prev];
      });
      setNextCursor(res.nextCursor);
      setHasMoreHistory(res.hasMore);
    } catch {
      // Ignore transient pagination error
    }
  }, [messages, nextCursor]);

  const selectStream = useCallback((nextStream: LiveDarshan) => {
    setMessages([]);
    setTypingUsers([]);
    setChatError(null);
    setImgError(false);
    setStream(nextStream);
    setViewerCount(nextStream.viewerCount || 0);
    setReactionCounts(nextStream.reactionCounts || {});
    activeStreamIdRef.current = nextStream.id;
  }, []);

  return {
    stream,
    streams,
    messages,
    chatInput,
    imgError,
    viewerCount,
    reactionCounts,
    typingUsers,
    connectionState,
    chatError,
    isSending,
    isLoadingStream,
    hasMoreHistory,
    setChatInput: handleChatInputChange,
    setImgError,
    handleSendMessage,
    sendReaction,
    loadOlderMessages,
    selectStream,
  };
}

export default useLiveDarshan;
