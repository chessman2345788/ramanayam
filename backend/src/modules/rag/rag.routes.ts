import { Router } from "express";
import { UserRole } from "@prisma/client";
import { prisma } from "../../prisma";
import { authenticate, authorize } from "../auth/auth.middleware";
import { ragRateLimiter } from "../../common/middleware/rateLimiter";
import { validateRequest } from "../../components/validation";
import { createEmbeddingProvider } from "./providers";
import { RagRepository } from "./rag.repository";
import { RagService } from "./rag.service";
import { RagController } from "./rag.controller";
import { chatRagSchema, ingestRagSchema, searchRagSchema } from "./rag.validator";

const router = Router();

let cachedService: RagService | null = null;
const getService = (): RagService => {
  if (!cachedService) {
    const repository = new RagRepository(prisma);
    const provider = createEmbeddingProvider();
    cachedService = new RagService(repository, provider);
  }
  return cachedService;
};

const controller = new RagController(getService);

// Public hybrid / semantic / keyword product retrieval and grounded chat
router.post("/search", ragRateLimiter, validateRequest(searchRagSchema), controller.search);
router.post("/chat", ragRateLimiter, validateRequest(chatRagSchema), controller.chat);

// Admin-only ingestion & diagnostics
router.get("/status", authenticate, authorize([UserRole.ADMIN]), controller.getStatus);

router.post("/verify", authenticate, authorize([UserRole.ADMIN]), controller.verify);

router.post(
  "/ingest",
  authenticate,
  authorize([UserRole.ADMIN]),
  validateRequest(ingestRagSchema),
  controller.ingest,
);

export default router;
