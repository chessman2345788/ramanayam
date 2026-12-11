import http from "http";
import app from "./app";
import { connectDatabase, prisma } from "./prisma";
import logger from "./components/logger";
import { createSocketServer, closeSocketServer } from "./realtime";

const PORT = process.env.PORT || 5000;

const startServer = async () => {
  // Establish database connection
  await connectDatabase();

  // Auto-seed official Ramanayam catalogue if empty or incomplete
  try {
    const productCount = await prisma.product.count();
    if (productCount < 20) {
      logger.info(
        `Database has only ${productCount} products. Seeding official Ramanayam catalogue...`,
      );
      const { seedCatalogue } = await import("./seeds/catalogue.seed");
      await seedCatalogue();
    }
  } catch (seedErr) {
    logger.warn("Automatic catalogue seed notice:", seedErr);
  }

  // Auto-seed default Live Darshan streams if none exist
  try {
    const streamCount = await prisma.liveStream.count();
    if (streamCount === 0) {
      logger.info("No Live Darshan streams found. Seeding default temple streams...");
      const { seedLiveDarshanStreams } = await import("./seeds/liveDarshan.seed");
      await seedLiveDarshanStreams();
    }
  } catch (darshanSeedErr) {
    logger.warn("Automatic Live Darshan seed notice:", darshanSeedErr);
  }

  const httpServer = http.createServer(app);
  await createSocketServer(httpServer);

  httpServer.listen(PORT, () => {
    logger.info(
      `Server (HTTP + Socket.IO) is running in ${process.env.NODE_ENV} mode on port ${PORT}`,
    );
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info(`Received ${signal}. Shutting down gracefully...`);

    const forceTimer = setTimeout(() => {
      logger.error("Could not close connections in time, forcefully shutting down");
      process.exit(1);
    }, 10000);

    try {
      await closeSocketServer();
      await new Promise<void>((resolve) => {
        httpServer.close(() => {
          logger.info("HTTP server closed.");
          resolve();
        });
      });
      await prisma.$disconnect();
      logger.info("Database connection closed.");
      clearTimeout(forceTimer);
      process.exit(0);
    } catch (err) {
      logger.error("Error during graceful shutdown:", err);
      clearTimeout(forceTimer);
      process.exit(1);
    }
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
};

// Handle uncaught exceptions
process.on("uncaughtException", (error) => {
  logger.error("Uncaught Exception! Process is exiting...", error);
  process.exit(1);
});

// Handle unhandled rejections
process.on("unhandledRejection", (reason) => {
  logger.error("Unhandled Rejection! Process is exiting...", reason);
  process.exit(1);
});

startServer();
