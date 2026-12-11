import { Request, Response } from "express";
import { DonationService } from "./donation.service";
import { sendSuccess } from "../../components/response";

export class DonationController {
  constructor(private service: DonationService) {}

  createOrder = async (req: Request, res: Response): Promise<void> => {
    const result = await this.service.createDonationOrder(req.body);
    sendSuccess(res, "Donation order created successfully", result, 201);
  };

  verifyPayment = async (req: Request, res: Response): Promise<void> => {
    const result = await this.service.verifyDonationPayment(req.body);
    sendSuccess(res, result.message, result);
  };

  getById = async (req: Request, res: Response): Promise<void> => {
    const donation = await this.service.getDonationById(req.params.id);
    sendSuccess(res, "Donation details fetched successfully", { donation });
  };

  getAll = async (req: Request, res: Response): Promise<void> => {
    const result = await this.service.getAllDonations(req.query);
    sendSuccess(res, "Donations fetched successfully", result);
  };

  getStats = async (_req: Request, res: Response): Promise<void> => {
    const stats = await this.service.getStats();
    sendSuccess(res, "Donation statistics fetched successfully", stats);
  };
}
