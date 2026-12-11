import { z } from "zod";
import { ChatModerationStatus, LiveStreamStatus, ModerationAction } from "@prisma/client";

const aartiScheduleItemSchema = z.object({
  name: z.string().trim().min(1).max(100),
  time: z.string().trim().min(1).max(50),
  active: z.boolean().default(false),
});

export const streamIdParamsSchema = z.object({
  params: z.object({
    id: z.string().trim().min(1).max(128),
  }),
});

export const chatHistoryQuerySchema = z.object({
  params: z.object({
    id: z.string().trim().min(1).max(128),
  }),
  query: z.object({
    cursor: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  }),
});

export const createStreamSchema = z.object({
  body: z.object({
    slug: z
      .string()
      .trim()
      .min(2)
      .max(80)
      .regex(/^[a-z0-9-]+$/, "Slug must contain lowercase letters, numbers, and hyphens only"),
    title: z.string().trim().min(2).max(200),
    templeName: z.string().trim().min(2).max(200),
    location: z.string().trim().min(2).max(200),
    deity: z.string().trim().min(2).max(150),
    currentAarti: z.string().trim().max(150).nullable().optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    thumbnailUrl: z.string().trim().url().nullable().optional().or(z.literal("")),
    playbackId: z.string().trim().max(200).nullable().optional(),
    streamUrl: z.string().trim().url().nullable().optional().or(z.literal("")),
    status: z.nativeEnum(LiveStreamStatus).optional().default(LiveStreamStatus.SCHEDULED),
    scheduledAt: z.string().datetime().nullable().optional(),
    aartiSchedule: z.array(aartiScheduleItemSchema).optional().default([]),
    isFeatured: z.boolean().optional().default(false),
    isActive: z.boolean().optional().default(true),
  }),
});

export const updateStreamSchema = z.object({
  params: z.object({
    id: z.string().uuid(),
  }),
  body: z.object({
    title: z.string().trim().min(2).max(200).optional(),
    templeName: z.string().trim().min(2).max(200).optional(),
    location: z.string().trim().min(2).max(200).optional(),
    deity: z.string().trim().min(2).max(150).optional(),
    currentAarti: z.string().trim().max(150).nullable().optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    thumbnailUrl: z.string().trim().url().nullable().optional().or(z.literal("")),
    playbackId: z.string().trim().max(200).nullable().optional(),
    streamUrl: z.string().trim().url().nullable().optional().or(z.literal("")),
    status: z.nativeEnum(LiveStreamStatus).optional(),
    scheduledAt: z.string().datetime().nullable().optional(),
    aartiSchedule: z.array(aartiScheduleItemSchema).optional(),
    isFeatured: z.boolean().optional(),
    isActive: z.boolean().optional(),
  }),
});

export const updateStreamStatusSchema = z.object({
  params: z.object({
    id: z.string().uuid(),
  }),
  body: z.object({
    status: z.nativeEnum(LiveStreamStatus),
    currentAarti: z.string().trim().max(150).nullable().optional(),
    playbackId: z.string().trim().max(200).nullable().optional(),
    streamUrl: z.string().trim().url().nullable().optional().or(z.literal("")),
  }),
});

export const adminChatMessagesQuerySchema = z.object({
  params: z.object({
    id: z.string().uuid(),
  }),
  query: z.object({
    status: z.nativeEnum(ChatModerationStatus).optional(),
    cursor: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).optional().default(50),
  }),
});

export const moderateMessageSchema = z.object({
  params: z.object({
    messageId: z.string().uuid(),
  }),
  body: z.object({
    action: z.enum([
      ModerationAction.DELETE_MESSAGE,
      ModerationAction.HIDE_MESSAGE,
      ModerationAction.RESTORE_MESSAGE,
    ]),
    reason: z.string().trim().max(500).optional(),
  }),
});

export const moderateParticipantSchema = z.object({
  params: z.object({
    id: z.string().uuid(),
  }),
  body: z
    .object({
      targetUserId: z.string().uuid().optional(),
      targetGuestSessionId: z.string().trim().min(4).max(128).optional(),
      action: z.enum([
        ModerationAction.MUTE_USER,
        ModerationAction.UNMUTE_USER,
        ModerationAction.BLOCK_USER,
      ]),
      durationMinutes: z.coerce.number().int().min(1).max(10080).optional(),
      reason: z.string().trim().max(500).optional(),
    })
    .refine((data) => Boolean(data.targetUserId || data.targetGuestSessionId), {
      message: "Either targetUserId or targetGuestSessionId is required",
    }),
});

export const moderationLogsQuerySchema = z.object({
  query: z.object({
    streamId: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(200).optional().default(50),
  }),
});
