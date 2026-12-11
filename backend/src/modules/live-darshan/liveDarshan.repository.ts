import {
  ChatModerationStatus,
  LiveStream,
  LiveStreamStatus,
  ModerationAction,
  Prisma,
  PrismaClient,
} from "@prisma/client";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export class LiveDarshanRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async findActiveStreams(): Promise<LiveStream[]> {
    return this.prisma.liveStream.findMany({
      where: { isActive: true },
      orderBy: [{ isFeatured: "desc" }, { createdAt: "asc" }],
    });
  }

  async findFeaturedStream(): Promise<LiveStream | null> {
    const liveOrFeatured = await this.prisma.liveStream.findFirst({
      where: { isActive: true },
      orderBy: [{ status: "asc" }, { isFeatured: "desc" }, { createdAt: "asc" }],
    });

    // Prefer an actually LIVE stream first, otherwise featured, otherwise first active
    const liveStream = await this.prisma.liveStream.findFirst({
      where: { isActive: true, status: LiveStreamStatus.LIVE },
      orderBy: [{ isFeatured: "desc" }, { startedAt: "desc" }],
    });
    if (liveStream) return liveStream;

    const featured = await this.prisma.liveStream.findFirst({
      where: { isActive: true, isFeatured: true },
      orderBy: { createdAt: "asc" },
    });
    return featured || liveOrFeatured;
  }

  async findStreamByIdOrSlug(
    idOrSlug: string,
    includeInactive = false,
  ): Promise<LiveStream | null> {
    const trimmed = idOrSlug.trim();
    const activeFilter = includeInactive ? {} : { isActive: true };
    if (UUID_REGEX.test(trimmed)) {
      return this.prisma.liveStream.findFirst({
        where: { OR: [{ id: trimmed }, { slug: trimmed }], ...activeFilter },
      });
    }
    return this.prisma.liveStream.findFirst({
      where: { slug: trimmed, ...activeFilter },
    });
  }

  async findAllStreamsAdmin(): Promise<LiveStream[]> {
    return this.prisma.liveStream.findMany({
      orderBy: [{ isFeatured: "desc" }, { createdAt: "asc" }],
    });
  }

  async createStream(data: Prisma.LiveStreamCreateInput): Promise<LiveStream> {
    return this.prisma.liveStream.create({ data });
  }

  async updateStream(id: string, data: Prisma.LiveStreamUpdateInput): Promise<LiveStream> {
    return this.prisma.liveStream.update({
      where: { id },
      data,
    });
  }

  async clearFeaturedExcept(streamId: string): Promise<void> {
    await this.prisma.liveStream.updateMany({
      where: { id: { not: streamId }, isFeatured: true },
      data: { isFeatured: false },
    });
  }

  async getMessages(params: {
    streamId: string;
    status?: ChatModerationStatus;
    cursor?: string;
    limit: number;
    includePrivateUserFields?: boolean;
  }) {
    const { streamId, status, cursor, limit, includePrivateUserFields } = params;

    const rows = await this.prisma.liveChatMessage.findMany({
      where: {
        streamId,
        ...(status ? { moderationStatus: status } : {}),
      },
      orderBy: { createdAt: "desc" },
      take: limit + 1,
      ...(cursor
        ? {
            cursor: { id: cursor },
            skip: 1,
          }
        : {}),
      include: {
        user: {
          select: {
            id: true,
            firstName: true,
            lastName: true,
            role: true,
            profileImage: true,
            ...(includePrivateUserFields ? { email: true, accountStatus: true } : {}),
          },
        },
      },
    });

    const hasMore = rows.length > limit;
    const items = hasMore ? rows.slice(0, limit) : rows;
    const nextCursor = hasMore ? items[items.length - 1]?.id || null : null;

    return {
      items: items.reverse(),
      nextCursor,
      hasMore,
    };
  }

  async findMessageById(messageId: string) {
    return this.prisma.liveChatMessage.findUnique({
      where: { id: messageId },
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
  }

  async moderateMessageTx(params: {
    messageId: string;
    streamId: string;
    moderatorId: string;
    newStatus: ChatModerationStatus;
    action: ModerationAction;
    reason?: string;
  }) {
    const { messageId, streamId, moderatorId, newStatus, action, reason } = params;

    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.liveChatMessage.update({
        where: { id: messageId },
        data: {
          moderationStatus: newStatus,
          deletedById: newStatus === ChatModerationStatus.VISIBLE ? null : moderatorId,
          deletedAt: newStatus === ChatModerationStatus.VISIBLE ? null : new Date(),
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

      const audit = await tx.chatModeration.create({
        data: {
          streamId,
          messageId,
          targetUserId: updated.userId,
          targetGuestSessionId: updated.guestSessionId,
          moderatorId,
          action,
          reason: reason || null,
        },
      });

      return { updated, audit };
    });
  }

  async createModerationRecord(data: {
    streamId: string;
    messageId?: string | null;
    targetUserId?: string | null;
    targetGuestSessionId?: string | null;
    moderatorId: string;
    action: ModerationAction;
    reason?: string | null;
    expiresAt?: Date | null;
  }) {
    return this.prisma.chatModeration.create({
      data: {
        streamId: data.streamId,
        messageId: data.messageId || null,
        targetUserId: data.targetUserId || null,
        targetGuestSessionId: data.targetGuestSessionId || null,
        moderatorId: data.moderatorId,
        action: data.action,
        reason: data.reason || null,
        expiresAt: data.expiresAt || null,
      },
    });
  }

  async getModerationLogs(streamId?: string, limit = 50) {
    return this.prisma.chatModeration.findMany({
      where: streamId ? { streamId } : {},
      orderBy: { createdAt: "desc" },
      take: limit,
      include: {
        stream: { select: { id: true, slug: true, templeName: true, title: true } },
        moderator: { select: { id: true, firstName: true, lastName: true, email: true } },
        targetUser: { select: { id: true, firstName: true, lastName: true, email: true } },
        message: { select: { id: true, message: true, moderationStatus: true } },
      },
    });
  }

  async findUserById(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, role: true, accountStatus: true },
    });
  }

  async blockUserAccount(userId: string) {
    return this.prisma.user.update({
      where: { id: userId },
      data: { accountStatus: "BLOCKED" },
      select: { id: true, accountStatus: true },
    });
  }
}
