import { Router } from "express";
import { DonationController } from "./donation.controller";
import { DonationService } from "./donation.service";
import { DonationRepository } from "./donation.repository";
import { RazorpayService } from "../payments/razorpay.service";
import { prisma } from "../../prisma";
import { validateRequest } from "../../components/validation";
import { authenticate, authorize } from "../auth/auth.middleware";
import { UserRole } from "@prisma/client";
import {
  createDonationOrderSchema,
  verifyDonationPaymentSchema,
  getDonationParamsSchema,
  adminDonationQuerySchema,
} from "./donation.validator";

const router = Router();

const repository = new DonationRepository(prisma);
const razorpayService = new RazorpayService();
const service = new DonationService(repository, razorpayService);
const controller = new DonationController(service);

// ─── Public Donation Endpoints ──────────────────────────────────────────
router.post("/create-order", validateRequest(createDonationOrderSchema), controller.createOrder);
router.post("/verify", validateRequest(verifyDonationPaymentSchema), controller.verifyPayment);

// ─── Admin Endpoints (Authenticated + UserRole.ADMIN) ───────────────────
router.get("/admin/stats", authenticate, authorize([UserRole.ADMIN]), controller.getStats);
router.get(
  "/admin/all",
  authenticate,
  authorize([UserRole.ADMIN]),
  validateRequest(adminDonationQuerySchema),
  controller.getAll,
);
router.get(
  "/admin/:id",
  authenticate,
  authorize([UserRole.ADMIN]),
  validateRequest(getDonationParamsSchema),
  controller.getById,
);

// ─── Public Receipt Endpoint ─────────────────────────────────────────────
router.get("/:id", validateRequest(getDonationParamsSchema), controller.getById);

export default router;
