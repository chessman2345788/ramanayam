import { Router } from "express";
import { UserRole } from "@prisma/client";
import { prisma } from "../../prisma";
import { authenticate, authorize } from "../auth/auth.middleware";
import { validateRequest } from "../../components/validation";
import { LiveDarshanRepository } from "./liveDarshan.repository";
import { LiveDarshanService } from "./liveDarshan.service";
import { LiveDarshanController } from "./liveDarshan.controller";
import {
  adminChatMessagesQuerySchema,
  chatHistoryQuerySchema,
  createStreamSchema,
  moderateMessageSchema,
  moderateParticipantSchema,
  moderationLogsQuerySchema,
  streamIdParamsSchema,
  updateStreamSchema,
  updateStreamStatusSchema,
} from "./liveDarshan.validator";

const router = Router();

const repository = new LiveDarshanRepository(prisma);
const service = new LiveDarshanService(repository);
const controller = new LiveDarshanController(service);

// ─── Public Storefront Routes ────────────────────────────────────────────
router.get("/streams", controller.getPublicStreams);
router.get("/streams/featured", controller.getFeaturedStream);
router.get("/streams/:id", validateRequest(streamIdParamsSchema), controller.getPublicStreamById);
router.get(
  "/streams/:id/messages",
  validateRequest(chatHistoryQuerySchema),
  controller.getPublicChatHistory,
);

// ─── Admin Routes (Strict Server-Side RBAC) ──────────────────────────────
router.get(
  "/admin/streams",
  authenticate,
  authorize([UserRole.ADMIN]),
  controller.getAllStreamsAdmin,
);
router.post(
  "/admin/streams",
  authenticate,
  authorize([UserRole.ADMIN]),
  validateRequest(createStreamSchema),
  controller.createStreamAdmin,
);
router.patch(
  "/admin/streams/:id",
  authenticate,
  authorize([UserRole.ADMIN]),
  validateRequest(updateStreamSchema),
  controller.updateStreamAdmin,
);
router.patch(
  "/admin/streams/:id/status",
  authenticate,
  authorize([UserRole.ADMIN]),
  validateRequest(updateStreamStatusSchema),
  controller.updateStreamStatusAdmin,
);
router.get(
  "/admin/streams/:id/messages",
  authenticate,
  authorize([UserRole.ADMIN]),
  validateRequest(adminChatMessagesQuerySchema),
  controller.getMessagesAdmin,
);
router.patch(
  "/admin/messages/:messageId/moderate",
  authenticate,
  authorize([UserRole.ADMIN]),
  validateRequest(moderateMessageSchema),
  controller.moderateMessageAdmin,
);
router.post(
  "/admin/streams/:id/participants/moderate",
  authenticate,
  authorize([UserRole.ADMIN]),
  validateRequest(moderateParticipantSchema),
  controller.moderateParticipantAdmin,
);
router.get(
  "/admin/moderation-logs",
  authenticate,
  authorize([UserRole.ADMIN]),
  validateRequest(moderationLogsQuerySchema),
  controller.getModerationLogsAdmin,
);

export default router;
