import { Request, Response } from "express";
import { LiveDarshanService } from "./liveDarshan.service";
import { sendSuccess } from "../../components/response";
import { RequestWithUser } from "../auth/auth.types";
import { AppError } from "../../common/errors";

export class LiveDarshanController {
  constructor(private readonly service: LiveDarshanService) {}

  private getAdminId(req: Request): string {
    const user = (req as RequestWithUser).user;
    if (!user?.id) {
      throw new AppError("Authentication required", 401);
    }
    return user.id;
  }

  // Public
  getPublicStreams = async (_req: Request, res: Response): Promise<void> => {
    const streams = await this.service.getPublicStreams();
    sendSuccess(res, "Live Darshan streams fetched successfully", { streams });
  };

  getFeaturedStream = async (_req: Request, res: Response): Promise<void> => {
    const stream = await this.service.getFeaturedStream();
    sendSuccess(res, "Featured Live Darshan stream fetched successfully", { stream });
  };

  getPublicStreamById = async (req: Request, res: Response): Promise<void> => {
    const stream = await this.service.getPublicStreamById(req.params.id);
    sendSuccess(res, "Live Darshan stream fetched successfully", { stream });
  };

  getPublicChatHistory = async (req: Request, res: Response): Promise<void> => {
    const { cursor, limit } = req.query as { cursor?: string; limit?: number };
    const result = await this.service.getPublicChatHistory(req.params.id, cursor, limit);
    sendSuccess(res, "Live chat history fetched successfully", result);
  };

  // Admin
  getAllStreamsAdmin = async (_req: Request, res: Response): Promise<void> => {
    const streams = await this.service.getAllStreamsAdmin();
    sendSuccess(res, "All Live Darshan streams fetched successfully", { streams });
  };

  createStreamAdmin = async (req: Request, res: Response): Promise<void> => {
    const adminId = this.getAdminId(req);
    const stream = await this.service.createStreamAdmin(adminId, req.body);
    sendSuccess(res, "Live Darshan stream created successfully", { stream }, 201);
  };

  updateStreamAdmin = async (req: Request, res: Response): Promise<void> => {
    const adminId = this.getAdminId(req);
    const stream = await this.service.updateStreamAdmin(adminId, req.params.id, req.body);
    sendSuccess(res, "Live Darshan stream updated successfully", { stream });
  };

  updateStreamStatusAdmin = async (req: Request, res: Response): Promise<void> => {
    const adminId = this.getAdminId(req);
    const stream = await this.service.updateStreamStatusAdmin(adminId, req.params.id, req.body);
    sendSuccess(res, "Live Darshan stream status updated successfully", { stream });
  };

  getMessagesAdmin = async (req: Request, res: Response): Promise<void> => {
    const { status, cursor, limit } = req.query as any;
    const result = await this.service.getMessagesAdmin(req.params.id, status, cursor, limit);
    sendSuccess(res, "Live chat messages fetched successfully", result);
  };

  moderateMessageAdmin = async (req: Request, res: Response): Promise<void> => {
    const adminId = this.getAdminId(req);
    const { action, reason } = req.body;
    const result = await this.service.moderateMessageAdmin(
      adminId,
      req.params.messageId,
      action,
      reason,
    );
    sendSuccess(res, "Chat message moderated successfully", result);
  };

  moderateParticipantAdmin = async (req: Request, res: Response): Promise<void> => {
    const adminId = this.getAdminId(req);
    const result = await this.service.moderateParticipantAdmin(adminId, req.params.id, req.body);
    sendSuccess(res, "Participant moderation applied successfully", result);
  };

  getModerationLogsAdmin = async (req: Request, res: Response): Promise<void> => {
    const { streamId, limit } = req.query as any;
    const logs = await this.service.getModerationLogsAdmin(streamId, limit);
    sendSuccess(res, "Moderation logs fetched successfully", { logs });
  };
}
