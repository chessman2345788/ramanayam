import rateLimit from "express-rate-limit";
import { AppError } from "../errors";

const windowMs = process.env.RATE_LIMIT_WINDOW_MS
  ? parseInt(process.env.RATE_LIMIT_WINDOW_MS, 10)
  : 15 * 60 * 1000; // 15 minutes default

const max = process.env.RATE_LIMIT_MAX ? parseInt(process.env.RATE_LIMIT_MAX, 10) : 100; // 100 requests per windowMs default

export const rateLimiter = rateLimit({
  windowMs,
  max,
  standardHeaders: true, // Return rate limit info in the `RateLimit-*` headers
  legacyHeaders: false, // Disable the `X-RateLimit-*` headers
  handler: (_req, _res, next) => {
    next(new AppError("Too many requests from this IP, please try again later.", 429));
  },
});

const ragMax = process.env.RAG_RATE_LIMIT_MAX
  ? parseInt(process.env.RAG_RATE_LIMIT_MAX, 10)
  : process.env.RATE_LIMIT_MAX
    ? parseInt(process.env.RATE_LIMIT_MAX, 10)
    : 30;

export const ragRateLimiter = rateLimit({
  windowMs,
  max: Number.isFinite(ragMax) && ragMax > 0 ? ragMax : 30,
  standardHeaders: true,
  legacyHeaders: false,
  handler: (_req, _res, next) => {
    next(new AppError("Too many requests from this IP, please try again later.", 429));
  },
});
