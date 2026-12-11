-- CreateEnum
CREATE TYPE "DonationPurpose" AS ENUM ('TEMPLE_SEVA', 'AARTI_SEVA', 'ANNADANAM', 'SEND_PRASAD', 'GENERAL');

-- CreateTable
CREATE TABLE "donations" (
    "id" UUID NOT NULL,
    "donor_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "phone" TEXT NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'INR',
    "purpose" "DonationPurpose" NOT NULL DEFAULT 'GENERAL',
    "message" TEXT,
    "razorpay_order_id" TEXT,
    "razorpay_payment_id" TEXT,
    "razorpay_signature" TEXT,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "donations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "donations_razorpay_order_id_key" ON "donations"("razorpay_order_id");

-- CreateIndex
CREATE INDEX "donations_status_idx" ON "donations"("status");

-- CreateIndex
CREATE INDEX "donations_purpose_idx" ON "donations"("purpose");

-- CreateIndex
CREATE INDEX "donations_email_idx" ON "donations"("email");

-- CreateIndex
CREATE INDEX "donations_razorpay_order_id_idx" ON "donations"("razorpay_order_id");

-- CreateIndex
CREATE INDEX "donations_created_at_idx" ON "donations"("created_at");
