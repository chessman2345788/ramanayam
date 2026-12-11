import { ChatModerationStatus, LiveStreamStatus, ModerationAction, UserRole } from "@prisma/client";
import { LiveDarshanRepository } from "./liveDarshan.repository";
import { AppError } from "../../common/errors";
import {
  emitToDarshanRoom,
  formatPublicChatMessage,
  formatPublicStream,
  presenceService,
} from "../../realtime";
import logger from "../../components/logger";

export class LiveDarshanService {
  constructor(private readonly repository: LiveDarshanRepository) {}

  private async enrichStream(stream: any) {
    const [viewerCount, reactionCounts] = await Promise.all([
      presenceService.getViewerCount(stream.id),
      presenceService.getReactionCounts(stream.id),
    ]);

    return {
      ...formatPublicStream(stream),
      viewerCount,
      reactionCounts,
    };
  }

  async getPublicStreams() {
    const streams = await this.repository.findActiveStreams();
    return Promise.all(streams.map((s) => this.enrichStream(s)));
  }

  async getFeaturedStream() {
    const stream = await this.repository.findFeaturedStream();
    if (!stream) {
      throw new AppError("No active Live Darshan streams available", 404);
    }
    return this.enrichStream(stream);
  }

  async getPublicStreamById(idOrSlug: string) {
    const stream = await this.repository.findStreamByIdOrSlug(idOrSlug, false);
    if (!stream) {
      throw new AppError("Darshan stream not found", 404);
    }
    return this.enrichStream(stream);
  }

  async getPublicChatHistory(idOrSlug: string, cursor?: string, limit = 50) {
    const stream = await this.repository.findStreamByIdOrSlug(idOrSlug, false);
    if (!stream) {
      throw new AppError("Darshan stream not found", 404);
    }

    const result = await this.repository.getMessages({
      streamId: stream.id,
      status: ChatModerationStatus.VISIBLE,
      cursor,
      limit,
    });

    return {
      streamId: stream.id,
      messages: result.items.map(formatPublicChatMessage),
      nextCursor: result.nextCursor,
      hasMore: result.hasMore,
    };
  }

  // ─── Admin Operations ──────────────────────────────────────────────────

  async getAllStreamsAdmin() {
    const streams = await this.repository.findAllStreamsAdmin();
    return Promise.all(streams.map((s) => this.enrichStream(s)));
  }

  async createStreamAdmin(adminId: string, body: any) {
    const existing = await this.repository.findStreamByIdOrSlug(body.slug, true);
    if (existing) {
      throw new AppError("A stream with this slug already exists", 409);
    }

    const status: LiveStreamStatus = body.status || LiveStreamStatus.SCHEDULED;
    const now = new Date();

    const created = await this.repository.createStream({
      slug: body.slug,
      title: body.title,
      templeName: body.templeName,
      location: body.location,
      deity: body.deity,
      currentAarti: body.currentAarti || null,
      description: body.description || null,
      thumbnailUrl: body.thumbnailUrl || null,
      playbackId: body.playbackId || null,
      streamUrl: body.streamUrl || null,
      status,
      scheduledAt: body.scheduledAt ? new Date(body.scheduledAt) : null,
      startedAt: status === LiveStreamStatus.LIVE ? now : null,
      endedAt: status === LiveStreamStatus.ENDED ? now : null,
      aartiSchedule: body.aartiSchedule || [],
      isFeatured: Boolean(body.isFeatured),
      isActive: body.isActive !== undefined ? Boolean(body.isActive) : true,
    });

    if (created.isFeatured) {
      await this.repository.clearFeaturedExcept(created.id);
    }

    await this.repository.createModerationRecord({
      streamId: created.id,
      moderatorId: adminId,
      action: ModerationAction.STREAM_UPDATE,
      reason: `Stream created (${created.status})`,
    });

    return this.enrichStream(created);
  }

  async updateStreamAdmin(adminId: string, id: string, body: any) {
    const existing = await this.repository.findStreamByIdOrSlug(id, true);
    if (!existing) {
      throw new AppError("Darshan stream not found", 404);
    }

    const updateData: Record<string, any> = {};
    if (body.title !== undefined) updateData.title = body.title;
    if (body.templeName !== undefined) updateData.templeName = body.templeName;
    if (body.location !== undefined) updateData.location = body.location;
    if (body.deity !== undefined) updateData.deity = body.deity;
    if (body.currentAarti !== undefined) updateData.currentAarti = body.currentAarti;
    if (body.description !== undefined) updateData.description = body.description;
    if (body.thumbnailUrl !== undefined) updateData.thumbnailUrl = body.thumbnailUrl || null;
    if (body.playbackId !== undefined) updateData.playbackId = body.playbackId || null;
    if (body.streamUrl !== undefined) updateData.streamUrl = body.streamUrl || null;
    if (body.scheduledAt !== undefined) {
      updateData.scheduledAt = body.scheduledAt ? new Date(body.scheduledAt) : null;
    }
    if (body.aartiSchedule !== undefined) updateData.aartiSchedule = body.aartiSchedule;
    if (body.isFeatured !== undefined) updateData.isFeatured = body.isFeatured;
    if (body.isActive !== undefined) updateData.isActive = body.isActive;

    if (body.status !== undefined) {
      updateData.status = body.status;
      if (body.status === LiveStreamStatus.LIVE && existing.status !== LiveStreamStatus.LIVE) {
        updateData.startedAt = new Date();
        updateData.endedAt = null;
      } else if (
        (body.status === LiveStreamStatus.OFFLINE || body.status === LiveStreamStatus.ENDED) &&
        existing.status === LiveStreamStatus.LIVE
      ) {
        updateData.endedAt = new Date();
      }
    }

    const updated = await this.repository.updateStream(id, updateData);

    if (updated.isFeatured) {
      await this.repository.clearFeaturedExcept(updated.id);
    }

    await this.repository.createModerationRecord({
      streamId: updated.id,
      moderatorId: adminId,
      action: ModerationAction.STREAM_UPDATE,
      reason: "Stream configuration updated",
    });

    const enriched = await this.enrichStream(updated);
    emitToDarshanRoom(updated.id, "stream:status", {
      streamId: updated.id,
      stream: enriched,
    });

    return enriched;
  }

  async updateStreamStatusAdmin(
    adminId: string,
    id: string,
    body: {
      status: LiveStreamStatus;
      currentAarti?: string | null;
      playbackId?: string | null;
      streamUrl?: string | null;
    },
  ) {
    const existing = await this.repository.findStreamByIdOrSlug(id, true);
    if (!existing) {
      throw new AppError("Darshan stream not found", 404);
    }

    const now = new Date();
    const updateData: Record<string, any> = {
      status: body.status,
    };

    if (body.currentAarti !== undefined) updateData.currentAarti = body.currentAarti;
    if (body.playbackId !== undefined) updateData.playbackId = body.playbackId || null;
    if (body.streamUrl !== undefined) updateData.streamUrl = body.streamUrl || null;

    if (body.status === LiveStreamStatus.LIVE) {
      updateData.startedAt = now;
      updateData.endedAt = null;
    } else if (body.status === LiveStreamStatus.ENDED || body.status === LiveStreamStatus.OFFLINE) {
      updateData.endedAt = now;
    }

    const updated = await this.repository.updateStream(id, updateData);

    const auditAction =
      body.status === LiveStreamStatus.LIVE
        ? ModerationAction.STREAM_START
        : body.status === LiveStreamStatus.ENDED || body.status === LiveStreamStatus.OFFLINE
          ? ModerationAction.STREAM_STOP
          : ModerationAction.STREAM_UPDATE;

    await this.repository.createModerationRecord({
      streamId: updated.id,
      moderatorId: adminId,
      action: auditAction,
      reason: `Stream status set to ${body.status}`,
    });

    const enriched = await this.enrichStream(updated);
    emitToDarshanRoom(updated.id, "stream:status", {
      streamId: updated.id,
      stream: enriched,
    });

    logger.info(
      `[ADMIN DARSHAN] Stream ${updated.slug} status changed to ${body.status} by ${adminId}`,
    );
    return enriched;
  }

  async getMessagesAdmin(id: string, status?: ChatModerationStatus, cursor?: string, limit = 50) {
    const stream = await this.repository.findStreamByIdOrSlug(id, true);
    if (!stream) {
      throw new AppError("Darshan stream not found", 404);
    }

    const result = await this.repository.getMessages({
      streamId: stream.id,
      status,
      cursor,
      limit,
      includePrivateUserFields: true,
    });

    return {
      streamId: stream.id,
      messages: result.items.map((row) => ({
        ...formatPublicChatMessage(row),
        guestSessionId: row.guestSessionId,
        userEmail: (row.user as any)?.email || null,
        accountStatus: (row.user as any)?.accountStatus || null,
        deletedAt: row.deletedAt ? row.deletedAt.toISOString() : null,
      })),
      nextCursor: result.nextCursor,
      hasMore: result.hasMore,
    };
  }

  async moderateMessageAdmin(
    adminId: string,
    messageId: string,
    action: "DELETE_MESSAGE" | "HIDE_MESSAGE" | "RESTORE_MESSAGE",
    reason?: string,
  ) {
    const existing = await this.repository.findMessageById(messageId);
    if (!existing) {
      throw new AppError("Chat message not found", 404);
    }

    const newStatus =
      action === ModerationAction.DELETE_MESSAGE
        ? ChatModerationStatus.DELETED
        : action === ModerationAction.HIDE_MESSAGE
          ? ChatModerationStatus.HIDDEN
          : ChatModerationStatus.VISIBLE;

    const { updated, audit } = await this.repository.moderateMessageTx({
      messageId,
      streamId: existing.streamId,
      moderatorId: adminId,
      newStatus,
      action,
      reason,
    });

    emitToDarshanRoom(existing.streamId, "chat:moderated", {
      streamId: existing.streamId,
      messageId: updated.id,
      moderationStatus: updated.moderationStatus,
    });

    return {
      message: formatPublicChatMessage(updated),
      audit,
    };
  }

  async moderateParticipantAdmin(
    adminId: string,
    streamId: string,
    body: {
      targetUserId?: string;
      targetGuestSessionId?: string;
      action: "MUTE_USER" | "UNMUTE_USER" | "BLOCK_USER";
      durationMinutes?: number;
      reason?: string;
    },
  ) {
    const stream = await this.repository.findStreamByIdOrSlug(streamId, true);
    if (!stream) {
      throw new AppError("Darshan stream not found", 404);
    }

    if (body.targetUserId) {
      const targetUser = await this.repository.findUserById(body.targetUserId);
      if (!targetUser) {
        throw new AppError("Target user not found", 404);
      }
      if (targetUser.role === UserRole.ADMIN && body.action !== ModerationAction.UNMUTE_USER) {
        throw new AppError("Cannot mute or block an Admin account", 400);
      }
    }

    const actorKey = body.targetUserId
      ? `user:${body.targetUserId}`
      : `guest:${body.targetGuestSessionId}`;

    let expiresAt: Date | null = null;
    if (body.action === ModerationAction.MUTE_USER) {
      const minutes = body.durationMinutes || 15;
      expiresAt = new Date(Date.now() + minutes * 60 * 1000);
      await presenceService.setMuteCache(stream.id, actorKey, minutes * 60);
    } else if (body.action === ModerationAction.UNMUTE_USER) {
      await presenceService.clearMuteCache(stream.id, actorKey);
    } else if (body.action === ModerationAction.BLOCK_USER) {
      await presenceService.setMuteCache(stream.id, actorKey, 60 * 60 * 24 * 30);
      if (body.targetUserId) {
        await this.repository.blockUserAccount(body.targetUserId);
      }
    }

    const audit = await this.repository.createModerationRecord({
      streamId: stream.id,
      targetUserId: body.targetUserId || null,
      targetGuestSessionId: body.targetGuestSessionId || null,
      moderatorId: adminId,
      action: body.action,
      reason: body.reason || null,
      expiresAt,
    });

    return { audit };
  }

  async getModerationLogsAdmin(streamId?: string, limit = 50) {
    return this.repository.getModerationLogs(streamId, limit);
  }
}
