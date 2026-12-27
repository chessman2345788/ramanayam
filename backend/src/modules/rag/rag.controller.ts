import { Request, Response } from "express";
import { sendSuccess } from "../../components/response";
import { RagService } from "./rag.service";

export class RagController {
  constructor(private getService: () => RagService) {}

  getStatus = async (_req: Request, res: Response): Promise<void> => {
    const status = await this.getService().getStatus();
    sendSuccess(res, "RAG status fetched successfully", status);
  };

  verify = async (_req: Request, res: Response): Promise<void> => {
    const result = await this.getService().verifyConnectivity();
    sendSuccess(res, "RAG provider and storage verified successfully", result);
  };

  ingest = async (req: Request, res: Response): Promise<void> => {
    const result = await this.getService().ingestPublishedProducts(req.body);
    sendSuccess(res, "RAG product ingestion completed", result);
  };

  search = async (req: Request, res: Response): Promise<void> => {
    const result = await this.getService().search(req.body);
    sendSuccess(res, "Search completed successfully", result);
  };

  chat = async (req: Request, res: Response): Promise<void> => {
    const result = await this.getService().chat(req.body);
    sendSuccess(res, "Chat response generated successfully", result);
  };
}
