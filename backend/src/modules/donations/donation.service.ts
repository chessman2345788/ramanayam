import { DonationRepository } from "./donation.repository";
import { RazorpayService } from "../payments/razorpay.service";
import { AppError } from "../../common/errors";
import { PaymentStatus, DonationPurpose } from "@prisma/client";

export class DonationService {
  constructor(
    private repository: DonationRepository,
    private razorpayService: RazorpayService,
  ) {}

  async createDonationOrder(payload: {
    donorName: string;
    email: string;
    phone: string;
    amount: number; // in paise (e.g. 50000 = ₹500)
    currency?: string;
    purpose?: DonationPurpose;
    message?: string;
  }) {
    const {
      donorName,
      email,
      phone,
      amount,
      currency = "INR",
      purpose = "GENERAL",
      message,
    } = payload;

    if (!amount || !Number.isInteger(amount) || amount < 100) {
      throw new AppError("Donation amount must be an integer and at least 100 paise (₹1)", 400);
    }

    const receipt = `don_${Date.now()}_${Math.floor(Math.random() * 1000)}`;

    const razorpayOrder = await this.razorpayService.createRazorpayOrder({
      amount,
      currency,
      receipt,
      notes: {
        donorName,
        purpose,
        type: "TEMPLE_DONATION",
      },
    });

    const amountInRupees = amount / 100;

    const donation = await this.repository.create({
      donorName,
      email,
      phone,
      amount: amountInRupees,
      currency,
      purpose,
      message,
      razorpayOrderId: razorpayOrder.id,
      status: PaymentStatus.PENDING,
    });

    return {
      donationId: donation.id,
      razorpayOrderId: razorpayOrder.id,
      amount: razorpayOrder.amount,
      currency: razorpayOrder.currency,
      key_id: process.env.RAZORPAY_KEY_ID || "",
    };
  }

  async verifyDonationPayment(payload: {
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
    donationId: string;
  }) {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, donationId } = payload;

    const donation = await this.repository.findById(donationId);
    if (!donation) {
      throw new AppError("Donation record not found", 404);
    }

    if (donation.status === PaymentStatus.SUCCESS) {
      return {
        success: true,
        message: "Donation already verified successfully",
        donation,
      };
    }

    // Verify cryptographic signature
    const isValid = this.razorpayService.verifyPaymentSignature({
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    });

    if (!isValid) {
      await this.repository.updatePaymentFailed(donationId, razorpay_payment_id);
      throw new AppError("Payment verification failed. Invalid signature.", 400);
    }

    const updatedDonation = await this.repository.updatePaymentSuccess(
      donationId,
      razorpay_payment_id,
      razorpay_signature,
    );

    return {
      success: true,
      message: "May the divine blessings be upon you. Donation verified successfully.",
      donation: updatedDonation,
    };
  }

  async getDonationById(id: string) {
    const donation = await this.repository.findById(id);
    if (!donation) {
      throw new AppError("Donation not found", 404);
    }
    return donation;
  }

  async getAllDonations(query: {
    page?: number;
    limit?: number;
    status?: PaymentStatus;
    purpose?: DonationPurpose;
    search?: string;
  }) {
    const page = Number(query.page) || 1;
    const limit = Number(query.limit) || 20;

    return this.repository.findAll({
      page,
      limit,
      status: query.status,
      purpose: query.purpose,
      search: query.search,
    });
  }

  async getStats() {
    return this.repository.getStats();
  }
}
