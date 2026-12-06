-- Add PhonePe payment fields to Order (additive; existing rows get NULLs).
ALTER TABLE "Order" ADD COLUMN "phonepeMerchantOrderId" TEXT;
ALTER TABLE "Order" ADD COLUMN "phonepeTransactionId" TEXT;

-- One order per PhonePe merchant-order id. NULLs are allowed many times in a Postgres unique index.
CREATE UNIQUE INDEX "Order_phonepeMerchantOrderId_key" ON "Order"("phonepeMerchantOrderId");
