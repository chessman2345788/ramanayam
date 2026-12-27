import { axiosClient } from "@/lib/api-axios";
import { liveDarshans } from "@/data/products";
import type { AartiScheduleItem, LiveDarshan, LiveDarshanStatus } from "@/types/products";

export interface LiveChatMessageItem {
  id: string;
  streamId: string;
  userId?: string | null;
  author: string;
  userName: string;
  isGuest?: boolean;
  isAdmin?: boolean;
  avatarUrl?: string | null;
  message: string;
  content: string;
  clientMessageId?: string | null;
  moderationStatus?: string;
  createdAt: string;
}

export interface ChatHistoryResponse {
  streamId: string;
  messages: LiveChatMessageItem[];
  nextCursor: string | null;
  hasMore: boolean;
}

interface RawLiveDarshan {
  id: string;
  slug?: string;
  title: string;
  templeName?: string;
  temple?: string;
  deity: string;
  location: string;
  currentAarti?: string | null;
  description?: string | null;
  status?: LiveDarshanStatus;
  isLive?: boolean;
  scheduledAt?: string | null;
  startedAt?: string | null;
  endedAt?: string | null;
  viewerCount?: number;
  thumbnailUrl?: string | null;
  playbackId?: string | null;
  streamUrl?: string | null;
  aartiSchedule?: AartiScheduleItem[];
  reactionCounts?: Record<string, number>;
  isFeatured?: boolean;
}

function normalizeStream(raw: RawLiveDarshan): LiveDarshan {
  const status: LiveDarshanStatus = raw.status || (raw.isLive ? "LIVE" : "OFFLINE");
  return {
    id: raw.id,
    slug: raw.slug,
    title: raw.title,
    temple: raw.templeName || raw.temple || "",
    templeName: raw.templeName || raw.temple,
    deity: raw.deity,
    location: raw.location,
    currentAarti: raw.currentAarti || null,
    description: raw.description || null,
    status,
    isLive: status === "LIVE",
    scheduledAt: raw.scheduledAt || null,
    startedAt: raw.startedAt || null,
    endedAt: raw.endedAt || null,
    viewerCount: typeof raw.viewerCount === "number" ? raw.viewerCount : 0,
    thumbnailUrl:
      raw.thumbnailUrl ||
      "https://images.unsplash.com/photo-1627894483216-2138af692e32?q=80&w=800&auto=format&fit=crop",
    playbackId: raw.playbackId || null,
    streamUrl: raw.streamUrl || null,
    aartiSchedule: Array.isArray(raw.aartiSchedule) ? raw.aartiSchedule : [],
    reactionCounts: raw.reactionCounts || {},
    isFeatured: Boolean(raw.isFeatured),
  };
}

export const LiveDarshanService = {
  getStreams: (): LiveDarshan[] => {
    return liveDarshans.map((s) => ({
      ...s,
      isLive: false,
      status: "SCHEDULED",
      viewerCount: 0,
    }));
  },

  getStreamById: (id: string): LiveDarshan | undefined => {
    const found = liveDarshans.find((ld) => ld.id === id);
    if (!found) return undefined;
    return {
      ...found,
      isLive: false,
      status: "SCHEDULED",
      viewerCount: 0,
    };
  },

  fetchStreams: async (): Promise<LiveDarshan[]> => {
    const res = await axiosClient.get("/live-darshan/streams");
    const rawList = res.data?.data?.streams || res.data?.streams || [];
    return Array.isArray(rawList) ? rawList.map(normalizeStream) : [];
  },

  fetchFeaturedStream: async (): Promise<LiveDarshan> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);

    try {
      const targetUrl =
        typeof window === "undefined"
          ? `${(
              process.env.BACKEND_API_URL ||
              process.env.NEXT_PUBLIC_API_URL ||
              "https://ramanayam.onrender.com/api/v1"
            ).replace(/\/+$/, "")}/live-darshan/streams/featured`
          : "/api/proxy/live-darshan/streams/featured";

      const res = await fetch(targetUrl, {
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new Error(`Featured stream request failed (${res.status})`);
      }

      const payload = await res.json();
      const raw = payload?.data?.stream || payload?.stream;
      if (!raw) {
        throw new Error("Featured stream unavailable");
      }
      return normalizeStream(raw);
    } finally {
      clearTimeout(timer);
    }
  },

  fetchStreamById: async (idOrSlug: string): Promise<LiveDarshan> => {
    const res = await axiosClient.get(`/live-darshan/streams/${encodeURIComponent(idOrSlug)}`);
    const raw = res.data?.data?.stream || res.data?.stream;
    return normalizeStream(raw);
  },

  fetchChatHistory: async (
    idOrSlug: string,
    cursor?: string,
    limit = 50,
  ): Promise<ChatHistoryResponse> => {
    const res = await axiosClient.get(
      `/live-darshan/streams/${encodeURIComponent(idOrSlug)}/messages`,
      { params: { cursor, limit } },
    );
    const data = res.data?.data || res.data;
    return {
      streamId: data.streamId,
      messages: Array.isArray(data.messages) ? data.messages : [],
      nextCursor: data.nextCursor || null,
      hasMore: Boolean(data.hasMore),
    };
  },
};
