import { PrismaClient, PaymentStatus, DonationPurpose } from "@prisma/client";

export class DonationRepository {
  constructor(private prisma: PrismaClient) {}

  async create(data: {
    donorName: string;
    email: string;
    phone: string;
    amount: number;
    currency: string;
    purpose: DonationPurpose;
    message?: string;
    razorpayOrderId: string;
    status: PaymentStatus;
  }) {
    return this.prisma.donation.create({
      data: {
        donorName: data.donorName,
        email: data.email,
        phone: data.phone,
        amount: data.amount,
        currency: data.currency,
        purpose: data.purpose,
        message: data.message || null,
        razorpayOrderId: data.razorpayOrderId,
        status: data.status,
      },
    });
  }

  async findById(id: string) {
    return this.prisma.donation.findUnique({
      where: { id },
    });
  }

  async findByRazorpayOrderId(razorpayOrderId: string) {
    return this.prisma.donation.findUnique({
      where: { razorpayOrderId },
    });
  }

  async updatePaymentSuccess(id: string, razorpayPaymentId: string, razorpaySignature: string) {
    return this.prisma.donation.update({
      where: { id },
      data: {
        razorpayPaymentId,
        razorpaySignature,
        status: PaymentStatus.SUCCESS,
      },
    });
  }

  async updatePaymentFailed(id: string, razorpayPaymentId?: string) {
    return this.prisma.donation.update({
      where: { id },
      data: {
        status: PaymentStatus.FAILED,
        ...(razorpayPaymentId ? { razorpayPaymentId } : {}),
      },
    });
  }

  async findAll(params: {
    page: number;
    limit: number;
    status?: PaymentStatus;
    purpose?: DonationPurpose;
    search?: string;
  }) {
    const { page, limit, status, purpose, search } = params;
    const skip = (page - 1) * limit;

    const whereClause: any = {};

    if (status) {
      whereClause.status = status;
    }

    if (purpose) {
      whereClause.purpose = purpose;
    }

    if (search) {
      whereClause.OR = [
        { donorName: { contains: search, mode: "insensitive" } },
        { email: { contains: search, mode: "insensitive" } },
        { phone: { contains: search } },
        { razorpayOrderId: { contains: search, mode: "insensitive" } },
        { razorpayPaymentId: { contains: search, mode: "insensitive" } },
      ];
    }

    const [data, total] = await Promise.all([
      this.prisma.donation.findMany({
        where: whereClause,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.donation.count({ where: whereClause }),
    ]);

    return { data, total, page, limit, totalPages: Math.ceil(total / limit) };
  }

  async getStats() {
    const [totalDonations, successfulDonations, todayDonations, totalAmountResult] =
      await Promise.all([
        this.prisma.donation.count(),
        this.prisma.donation.count({ where: { status: PaymentStatus.SUCCESS } }),
        this.prisma.donation.count({
          where: {
            status: PaymentStatus.SUCCESS,
            createdAt: {
              gte: new Date(new Date().setHours(0, 0, 0, 0)),
            },
          },
        }),
        this.prisma.donation.aggregate({
          _sum: { amount: true },
          where: { status: PaymentStatus.SUCCESS },
        }),
      ]);

    return {
      totalDonations,
      successfulDonations,
      todayDonations,
      totalAmount: totalAmountResult._sum.amount || 0,
    };
  }
}
