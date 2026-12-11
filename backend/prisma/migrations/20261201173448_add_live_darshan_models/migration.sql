-- CreateEnum
CREATE TYPE "LiveStreamStatus" AS ENUM ('OFFLINE', 'SCHEDULED', 'LIVE', 'ENDED');

-- CreateEnum
CREATE TYPE "ChatModerationStatus" AS ENUM ('VISIBLE', 'HIDDEN', 'DELETED');

-- CreateEnum
CREATE TYPE "ModerationAction" AS ENUM ('DELETE_MESSAGE', 'HIDE_MESSAGE', 'RESTORE_MESSAGE', 'MUTE_USER', 'UNMUTE_USER', 'BLOCK_USER', 'STREAM_START', 'STREAM_STOP', 'STREAM_UPDATE');

-- CreateTable
CREATE TABLE "live_streams" (
    "id" UUID NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "temple_name" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "deity" TEXT NOT NULL,
    "current_aarti" TEXT,
    "description" TEXT,
    "thumbnail_url" TEXT,
    "playback_id" TEXT,
    "stream_url" TEXT,
    "status" "LiveStreamStatus" NOT NULL DEFAULT 'OFFLINE',
    "scheduled_at" TIMESTAMP(3),
    "started_at" TIMESTAMP(3),
    "ended_at" TIMESTAMP(3),
    "aarti_schedule" JSONB DEFAULT '[]',
    "is_featured" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "live_streams_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "live_chat_messages" (
    "id" UUID NOT NULL,
    "stream_id" UUID NOT NULL,
    "user_id" UUID,
    "guest_name" TEXT,
    "guest_session_id" TEXT,
    "client_message_id" TEXT,
    "message" TEXT NOT NULL,
    "moderation_status" "ChatModerationStatus" NOT NULL DEFAULT 'VISIBLE',
    "deleted_by_id" UUID,
    "deleted_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "live_chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_moderations" (
    "id" UUID NOT NULL,
    "stream_id" UUID NOT NULL,
    "message_id" UUID,
    "target_user_id" UUID,
    "target_guest_session_id" TEXT,
    "moderator_id" UUID NOT NULL,
    "action" "ModerationAction" NOT NULL,
    "reason" TEXT,
    "expires_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_moderations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "live_viewer_sessions" (
    "id" UUID NOT NULL,
    "stream_id" UUID NOT NULL,
    "user_id" UUID,
    "anonymous_session_id" TEXT NOT NULL,
    "socket_id" TEXT,
    "joined_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_heartbeat_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "left_at" TIMESTAMP(3),

    CONSTRAINT "live_viewer_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "live_streams_slug_key" ON "live_streams"("slug");

-- CreateIndex
CREATE INDEX "live_streams_slug_idx" ON "live_streams"("slug");

-- CreateIndex
CREATE INDEX "live_streams_status_idx" ON "live_streams"("status");

-- CreateIndex
CREATE INDEX "live_streams_is_featured_is_active_idx" ON "live_streams"("is_featured", "is_active");

-- CreateIndex
CREATE INDEX "live_chat_messages_stream_id_created_at_idx" ON "live_chat_messages"("stream_id", "created_at");

-- CreateIndex
CREATE INDEX "live_chat_messages_stream_id_moderation_status_created_at_idx" ON "live_chat_messages"("stream_id", "moderation_status", "created_at");

-- CreateIndex
CREATE INDEX "live_chat_messages_user_id_idx" ON "live_chat_messages"("user_id");

-- CreateIndex
CREATE INDEX "live_chat_messages_guest_session_id_idx" ON "live_chat_messages"("guest_session_id");

-- CreateIndex
CREATE UNIQUE INDEX "live_chat_messages_stream_id_client_message_id_key" ON "live_chat_messages"("stream_id", "client_message_id");

-- CreateIndex
CREATE INDEX "chat_moderations_stream_id_created_at_idx" ON "chat_moderations"("stream_id", "created_at");

-- CreateIndex
CREATE INDEX "chat_moderations_message_id_idx" ON "chat_moderations"("message_id");

-- CreateIndex
CREATE INDEX "chat_moderations_target_user_id_expires_at_idx" ON "chat_moderations"("target_user_id", "expires_at");

-- CreateIndex
CREATE INDEX "chat_moderations_target_guest_session_id_expires_at_idx" ON "chat_moderations"("target_guest_session_id", "expires_at");

-- CreateIndex
CREATE INDEX "chat_moderations_moderator_id_idx" ON "chat_moderations"("moderator_id");

-- CreateIndex
CREATE INDEX "live_viewer_sessions_stream_id_left_at_idx" ON "live_viewer_sessions"("stream_id", "left_at");

-- CreateIndex
CREATE INDEX "live_viewer_sessions_user_id_idx" ON "live_viewer_sessions"("user_id");

-- CreateIndex
CREATE INDEX "live_viewer_sessions_anonymous_session_id_idx" ON "live_viewer_sessions"("anonymous_session_id");

-- AddForeignKey
ALTER TABLE "live_chat_messages" ADD CONSTRAINT "live_chat_messages_stream_id_fkey" FOREIGN KEY ("stream_id") REFERENCES "live_streams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_chat_messages" ADD CONSTRAINT "live_chat_messages_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_chat_messages" ADD CONSTRAINT "live_chat_messages_deleted_by_id_fkey" FOREIGN KEY ("deleted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_moderations" ADD CONSTRAINT "chat_moderations_stream_id_fkey" FOREIGN KEY ("stream_id") REFERENCES "live_streams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_moderations" ADD CONSTRAINT "chat_moderations_message_id_fkey" FOREIGN KEY ("message_id") REFERENCES "live_chat_messages"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_moderations" ADD CONSTRAINT "chat_moderations_target_user_id_fkey" FOREIGN KEY ("target_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_moderations" ADD CONSTRAINT "chat_moderations_moderator_id_fkey" FOREIGN KEY ("moderator_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_viewer_sessions" ADD CONSTRAINT "live_viewer_sessions_stream_id_fkey" FOREIGN KEY ("stream_id") REFERENCES "live_streams"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_viewer_sessions" ADD CONSTRAINT "live_viewer_sessions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
