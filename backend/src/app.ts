import express, { Express, Request, Response } from "express";
import helmet from "helmet";
import cors from "cors";
import compression from "compression";
import cookieParser from "cookie-parser";
import "express-async-errors";
import logger from "./components/logger";

import morganMiddleware from "./common/middleware/morgan";
import { rateLimiter } from "./common/middleware/rateLimiter";
import { errorHandler } from "./common/middleware/errorHandler";
import { notFoundHandler } from "./common/middleware/notFoundHandler";
import apiRouter from "./routes";
import { getSocketServer } from "./realtime";

// ─── Validate critical secrets at startup ────────────────────────────
if (!process.env.COOKIE_SECRET) {
  logger.warn("⚠  COOKIE_SECRET is not set. Set a strong secret in .env for production.");
}

const app: Express = express();

// Trust reverse proxy hops only when deployed behind a trusted proxy (never allow arbitrary spoofing locally)
const rawTrustProxy = process.env.TRUST_PROXY;
const trustProxy =
  rawTrustProxy !== undefined
    ? rawTrustProxy === "true"
      ? true
      : rawTrustProxy === "false"
        ? false
        : /^\d+$/.test(rawTrustProxy)
          ? Number(rawTrustProxy)
          : rawTrustProxy
    : process.env.NODE_ENV === "production"
      ? 1
      : false;
app.set("trust proxy", trustProxy);

// ─── Helmet – hardened security headers ─────────────────────────────
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "https:"],
        connectSrc:
          process.env.NODE_ENV === "production"
            ? ["'self'", "https://ramayanam.in", "wss:"]
            : ["'self'", "http://localhost:5000", "ws://localhost:5000"],
        fontSrc: ["'self'"],
        objectSrc: ["'none'"],
        mediaSrc: ["'self'", "https:"],
        frameSrc: ["'none'"],
      },
    },
    hsts: {
      maxAge: 31536000, // 1 year
      includeSubDomains: true,
      preload: true,
    },
    referrerPolicy: { policy: "strict-origin-when-cross-origin" },
    xContentTypeOptions: true,
    xDnsPrefetchControl: { allow: false },
    xFrameOptions: { action: "deny" },
    xXssProtection: false, // Disabled – rely on CSP instead (legacy header has known bypass issues)
  }),
);

// ─── CORS ─────────────────────────────────────────────────────────────
const allowedOrigins = (
  process.env.CORS_ALLOWED_ORIGINS ||
  process.env.CORS_ORIGIN ||
  "http://localhost:3000"
)
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (like mobile apps, curl, server-to-server, or health checks)
      if (!origin) {
        return callback(null, true);
      }
      if (allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      callback(new Error(`CORS: Origin '${origin}' is not allowed`));
    },
    credentials: true,
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"],
    maxAge: 86400, // Cache preflight for 24 h
  }),
);

// ─── Compression ─────────────────────────────────────────────────────
app.use(compression());

app.use(
  express.json({
    limit: "50kb",
    verify: (req: Request, _res: Response, buf: Buffer) => {
      (req as any).rawBody = buf;
    },
  }),
);
app.use(express.urlencoded({ extended: true, limit: "50kb" }));
app.use(cookieParser(process.env.COOKIE_SECRET || "__fallback_cookie_secret__"));

// ─── Request Logging ──────────────────────────────────────────────────
app.use(morganMiddleware);

// ─── Global Rate Limiting ─────────────────────────────────────────────
app.use(rateLimiter);

// ─── Static Uploads (served with no directory listing) ───────────────
app.use(
  "/uploads",
  express.static("uploads", {
    dotfiles: "deny",
    index: false, // Disable directory listing
  }),
);

// ─── System Routes ────────────────────────────────────────────────────
app.get("/", (_req: Request, res: Response) => {
  res.status(200).json({
    success: true,
    message: "Welcome to Ramanayam Temple E-commerce and Services API Framework",
    timestamp: new Date().toISOString(),
  });
});

app.get("/health", (_req: Request, res: Response) => {
  const isProduction = process.env.NODE_ENV === "production";
  const socketReady = Boolean(getSocketServer());
  res.status(200).json({
    success: true,
    status: "UP",
    uptime: process.uptime(),
    realtime: {
      socketIo: socketReady ? "UP" : "DOWN",
    },
    // Do NOT expose memory details in production (information leakage)
    ...(isProduction ? {} : { memoryUsage: process.memoryUsage() }),
    timestamp: new Date().toISOString(),
  });
});

// ─── API Routes ───────────────────────────────────────────────────────
app.use("/api/v1", apiRouter);
app.use("/api", apiRouter);

// ─── 404 Handler ─────────────────────────────────────────────────────
app.use(notFoundHandler);

// ─── Global Error Handler ─────────────────────────────────────────────
app.use(errorHandler);

export default app;
