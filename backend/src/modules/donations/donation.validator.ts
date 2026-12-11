import { z } from "zod";
import { PaymentStatus } from "@prisma/client";

const VALID_PURPOSES = [
  "TEMPLE_SEVA",
  "AARTI_SEVA",
  "ANNADANAM",
  "SEND_PRASAD",
  "GENERAL",
] as const;

export const createDonationOrderSchema = z.object({
  body: z.object({
    donorName: z.string().min(2, "Donor name must be at least 2 characters").max(100),
    email: z.string().email("Invalid email address"),
    phone: z.string().min(10, "Phone number must be at least 10 digits").max(15),
    amount: z
      .number()
      .int()
      .min(100, "Minimum donation is ₹1 (100 paise)")
      .max(10000000, "Maximum donation is ₹1,00,000"),
    currency: z.string().optional().default("INR"),
    purpose: z.enum(VALID_PURPOSES).optional().default("GENERAL"),
    message: z.string().max(500).optional(),
  }),
});

export const verifyDonationPaymentSchema = z.object({
  body: z.object({
    razorpay_order_id: z.string().min(1, "Razorpay order ID is required"),
    razorpay_payment_id: z.string().min(1, "Razorpay payment ID is required"),
    razorpay_signature: z.string().min(1, "Razorpay signature is required"),
    donationId: z.string().uuid("Invalid donation ID"),
  }),
});

export const getDonationParamsSchema = z.object({
  params: z.object({
    id: z.string().min(1, "Donation ID is required"),
  }),
});

export const adminDonationQuerySchema = z.object({
  query: z.object({
    page: z
      .string()
      .optional()
      .transform((val) => (val ? parseInt(val, 10) : 1)),
    limit: z
      .string()
      .optional()
      .transform((val) => (val ? parseInt(val, 10) : 20)),
    status: z.nativeEnum(PaymentStatus).optional(),
    purpose: z.enum(VALID_PURPOSES).optional(),
    search: z.string().optional(),
  }),
});
