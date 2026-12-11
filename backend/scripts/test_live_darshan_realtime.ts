import "dotenv/config";
import assert from "assert";
import http from "http";
import crypto from "crypto";
import { io as createClientSocket, Socket as ClientSocket } from "socket.io-client";
import { UserRole, AccountStatus } from "@prisma/client";
import app from "../src/app";
import { prisma } from "../src/prisma";
import { seedLiveDarshanStreams } from "../src/seeds/liveDarshan.seed";
import { createSocketServer, closeSocketServer, getRedisStatus } from "../src/realtime";
import { generateAccessToken } from "../src/modules/auth/auth.utils";

function waitForEvent<T = any>(
  socket: ClientSocket,
  event: string,
  predicate?: (data: T) => boolean,
  timeoutMs = 5000,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Timed out waiting for event '${event}'`));
    }, timeoutMs);
    const handler = (data: T) => {
      if (predicate && !predicate(data)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(data);
    };
    socket.on(event, handler);
  });
}

function connectClient(
  url: string,
  auth: Record<string, unknown>,
): Promise<ClientSocket> {
  return new Promise((resolve, reject) => {
    const client = createClientSocket(url, {
      transports: ["websocket"],
      forceNew: true,
      reconnection: false,
      auth,
    });
    const timer = setTimeout(() => {
      client.disconnect();
      reject(new Error("Timed out connecting socket"));
    }, 5000);
    client.once("connect", () => {
      clearTimeout(timer);
      resolve(client);
    });
    client.once("connect_error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

async function run() {
  console.log("=== Live Darshan Real-Time Integration Test Suite ===");

  // 1. Seed streams and ensure test users exist
  await seedLiveDarshanStreams();

  const suffix = crypto.randomBytes(4).toString("hex");
  const testCustomer = await prisma.user.create({
    data: {
      firstName: "Arjun",
      lastName: "Devotee",
      email: `test_customer_${suffix}@ramayanam.test`,
      passwordHash: "not-used-in-jwt-test",
      role: UserRole.CUSTOMER,
      accountStatus: AccountStatus.ACTIVE,
    },
  });

  const testAdmin = await prisma.user.create({
    data: {
      firstName: "Mandir",
      lastName: "Admin",
      email: `test_admin_${suffix}@ramayanam.test`,
      passwordHash: "not-used-in-jwt-test",
      role: UserRole.ADMIN,
      accountStatus: AccountStatus.ACTIVE,
    },
  });

  const customerToken = generateAccessToken({ id: testCustomer.id, role: testCustomer.role });
  const adminToken = generateAccessToken({ id: testAdmin.id, role: testAdmin.role });

  // Configure unreachable Redis briefly if REDIS_ENABLED isn't already true to verify outage resilience
  const prevRedisEnabled = process.env.REDIS_ENABLED;
  const prevRedisPort = process.env.REDIS_PORT;
  if (prevRedisEnabled !== "true") {
    process.env.REDIS_ENABLED = "true";
    process.env.REDIS_HOST = "127.0.0.1";
    process.env.REDIS_PORT = "6399"; // Closed port to test graceful outage handling
  }

  const httpServer = http.createServer(app);
  await createSocketServer(httpServer);

  await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
  const addr = httpServer.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  console.log(`Test HTTP + Socket.IO server listening on ${baseUrl}`);

  const redisStatus = getRedisStatus();
  console.log("Redis status during test:", redisStatus);
  assert.ok(
    redisStatus.mode === "redis" || redisStatus.mode === "memory-fallback",
    "Expected redis or graceful memory-fallback mode",
  );

  const createdMessageIds: string[] = [];
  const sockets: ClientSocket[] = [];

  try {
    // 2. HTTP Public Endpoints
    const streamsRes = await fetch(`${baseUrl}/api/v1/live-darshan/streams`);
    assert.strictEqual(streamsRes.status, 200, "GET /streams should return 200");
    const streamsBody: any = await streamsRes.json();
    const streams = streamsBody.data.streams;
    assert.ok(streams.length >= 3, "Expected at least 3 seeded streams");

    const kashi = streams.find((s: any) => s.slug === "kashi-vishwanath");
    const tirupati = streams.find((s: any) => s.slug === "tirupati-balaji");
    assert.ok(kashi && tirupati, "Expected Kashi and Tirupati streams");
    console.log("PASS: Public streams API returned seeded temple streams.");

    // 3. Health endpoint
    const healthRes = await fetch(`${baseUrl}/health`);
    const healthBody: any = await healthRes.json();
    assert.strictEqual(healthBody.realtime.socketIo, "UP");
    console.log("PASS: /health reports Socket.IO UP and Redis mode.");

    // 4. Reject invalid JWT
    let authRejected = false;
    try {
      await connectClient(baseUrl, { token: "invalid.jwt.token" });
    } catch (err: any) {
      authRejected = err.message.includes("UNAUTHORIZED");
    }
    assert.ok(authRejected, "Invalid JWT must be rejected on Socket.IO handshake");
    console.log("PASS: Invalid JWT rejected by Socket.IO auth middleware.");

    // 5. Connect Customer (2 tabs) + Guest
    const c1 = await connectClient(baseUrl, { token: customerToken });
    const c2SameUserTab2 = await connectClient(baseUrl, { token: customerToken });
    const g1 = await connectClient(baseUrl, {
      guestSessionId: `guest_test_${suffix}_1`,
      guestName: "Meera Guest",
    });
    sockets.push(c1, c2SameUserTab2, g1);

    // Join Kashi room
    const historyP1 = waitForEvent(c1, "chat:history");
    const joinAck1: any = await new Promise((res) =>
      c1.emit("darshan:join", { streamId: kashi.id }, res),
    );
    assert.strictEqual(joinAck1.success, true);
    assert.strictEqual(joinAck1.viewerCount, 1);
    await historyP1;

    // 2nd tab of SAME customer should NOT double-count unique viewers!
    const joinAck2: any = await new Promise((res) =>
      c2SameUserTab2.emit("darshan:join", { streamId: kashi.id }, res),
    );
    assert.strictEqual(joinAck2.success, true);
    assert.strictEqual(joinAck2.viewerCount, 1, "Multi-tab same user should still count as 1 unique viewer");

    // Guest joins Kashi -> viewer count becomes 2
    const viewerUpdateForC1 = waitForEvent<{ streamId: string; viewerCount: number }>(
      c1,
      "viewer:update",
      (d) => d.viewerCount === 2,
    );
    const joinAckGuest: any = await new Promise((res) =>
      g1.emit("darshan:join", { streamId: kashi.id }, res),
    );
    assert.strictEqual(joinAckGuest.success, true);
    assert.strictEqual(joinAckGuest.viewerCount, 2);
    const vu = await viewerUpdateForC1;
    assert.strictEqual(vu.viewerCount, 2);
    console.log("PASS: Multi-tab deduplication & multi-user viewer counts accurate.");

    // 6. Invalid room join
    const badJoinAck: any = await new Promise((res) =>
      c1.emit("darshan:join", { streamId: "nonexistent-stream-slug" }, res),
    );
    assert.strictEqual(badJoinAck.success, false);
    console.log("PASS: Nonexistent stream join rejected.");

    // 7. Real-time chat + PostgreSQL persistence + duplicate clientMessageId
    const clientMsgId = `dedup-${suffix}-1`;
    const guestReceivesMsg = waitForEvent<any>(g1, "chat:new");
    const sendAck: any = await new Promise((res) =>
      c1.emit(
        "chat:send",
        { streamId: kashi.id, message: "Har Har Mahadev 🙏", clientMessageId: clientMsgId },
        res,
      ),
    );
    assert.strictEqual(sendAck.success, true);
    const persistedMsg = sendAck.message;
    createdMessageIds.push(persistedMsg.id);
    assert.strictEqual(persistedMsg.author, "Arjun Devotee");
    assert.strictEqual((persistedMsg as any).email, undefined, "Private user email must never be broadcast");

    const broadcasted = await guestReceivesMsg;
    assert.strictEqual(broadcasted.id, persistedMsg.id);
    assert.strictEqual(broadcasted.message, "Har Har Mahadev 🙏");

    // Verify in PostgreSQL
    const dbMsg = await prisma.liveChatMessage.findUnique({ where: { id: persistedMsg.id } });
    assert.ok(dbMsg && dbMsg.message === "Har Har Mahadev 🙏");

    // Duplicate clientMessageId
    const dupAck: any = await new Promise((res) =>
      c1.emit(
        "chat:send",
        { streamId: kashi.id, message: "Har Har Mahadev 🙏", clientMessageId: clientMsgId },
        res,
      ),
    );
    assert.strictEqual(dupAck.success, true);
    assert.strictEqual(dupAck.duplicate, true);
    assert.strictEqual(dupAck.message.id, persistedMsg.id);
    console.log("PASS: Chat persistence, broadcast, privacy, and duplicate prevention verified.");

    // 8. Empty and oversized message validation
    const emptyAck: any = await new Promise((res) =>
      c1.emit("chat:send", { streamId: kashi.id, message: "    " }, res),
    );
    assert.strictEqual(emptyAck.success, false);

    const longAck: any = await new Promise((res) =>
      c1.emit("chat:send", { streamId: kashi.id, message: "a".repeat(600) }, res),
    );
    assert.strictEqual(longAck.success, false);
    console.log("PASS: Empty and oversized messages rejected.");

    // 9. Typing indicator & Reactions
    const typingSeen = waitForEvent<any>(g1, "chat:typing");
    c1.emit("chat:typing", { streamId: kashi.id, isTyping: true });
    const typingPayload = await typingSeen;
    assert.strictEqual(typingPayload.isTyping, true);
    assert.strictEqual(typingPayload.displayName, "Arjun Devotee");

    const reactionSeen = waitForEvent<any>(c1, "reaction:update");
    const reactAck: any = await new Promise((res) =>
      g1.emit("reaction:send", { streamId: kashi.id, reaction: "🙏" }, res),
    );
    assert.strictEqual(reactAck.success, true);
    const reactPayload = await reactionSeen;
    assert.ok(reactPayload.counts["🙏"] >= 1);
    console.log("PASS: Typing indicators & reactions broadcast accurately.");

    // 10. Separate streams maintain separate rooms/chats
    await new Promise((res) => g1.emit("darshan:join", { streamId: tirupati.id }, res));
    // g1 automatically left Kashi, so viewerCount in Kashi drops to 1
    await new Promise((r) => setTimeout(r, 100));
    let c1SawTirupatiMsg = false;
    c1.once("chat:new", () => {
      c1SawTirupatiMsg = true;
    });
    const tirupatiAck: any = await new Promise((res) =>
      g1.emit("chat:send", { streamId: tirupati.id, message: "Govinda Govinda 🙏" }, res),
    );
    assert.strictEqual(tirupatiAck.success, true);
    createdMessageIds.push(tirupatiAck.message.id);
    await new Promise((r) => setTimeout(r, 150));
    assert.strictEqual(c1SawTirupatiMsg, false, "Kashi viewer must NOT receive Tirupati chat");
    console.log("PASS: Stream room isolation verified.");

    // 11. Rate limiting (guest sends > 5 messages in 10s)
    let rateLimited = false;
    for (let i = 0; i < 6; i++) {
      const ack: any = await new Promise((res) =>
        g1.emit("chat:send", { streamId: tirupati.id, message: `Om Namo ${i}` }, res),
      );
      if (ack.success && ack.message?.id) {
        createdMessageIds.push(ack.message.id);
      } else if (!ack.success) {
        rateLimited = true;
      }
    }
    assert.ok(rateLimited, "Rate limiter should block excessive chat bursts");
    console.log("PASS: Per-user rate limiting enforced.");

    // 12. Admin RBAC & Moderation & Stream Status
    const unauthAdminRes = await fetch(`${baseUrl}/api/v1/live-darshan/admin/streams`);
    assert.strictEqual(unauthAdminRes.status, 401);

    const custAdminRes = await fetch(`${baseUrl}/api/v1/live-darshan/admin/streams`, {
      headers: { Authorization: `Bearer ${customerToken}` },
    });
    assert.strictEqual(custAdminRes.status, 403);

    // Admin updates stream status -> c1 receives stream:status live
    const statusLiveP = waitForEvent<any>(c1, "stream:status");
    const goLiveRes = await fetch(`${baseUrl}/api/v1/live-darshan/admin/streams/${kashi.id}/status`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: "LIVE" }),
    });
    assert.strictEqual(goLiveRes.status, 200);
    const liveEvent = await statusLiveP;
    assert.strictEqual(liveEvent.stream.status, "LIVE");

    // Restore stream status back to SCHEDULED so test doesn't leave fake LIVE state
    await fetch(`${baseUrl}/api/v1/live-darshan/admin/streams/${kashi.id}/status`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${adminToken}`,
      },
      body: JSON.stringify({ status: "SCHEDULED" }),
    });

    // Admin deletes message -> c1 receives chat:moderated live
    const modEventP = waitForEvent<any>(c1, "chat:moderated");
    const delRes = await fetch(
      `${baseUrl}/api/v1/live-darshan/admin/messages/${persistedMsg.id}/moderate`,
      {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action: "DELETE_MESSAGE", reason: "Integration test cleanup" }),
      },
    );
    assert.strictEqual(delRes.status, 200);
    const modEvent = await modEventP;
    assert.strictEqual(modEvent.messageId, persistedMsg.id);
    assert.strictEqual(modEvent.moderationStatus, "DELETED");

    // Admin mutes customer -> customer cannot send chat
    const muteRes = await fetch(
      `${baseUrl}/api/v1/live-darshan/admin/streams/${kashi.id}/participants/moderate`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          targetUserId: testCustomer.id,
          action: "MUTE_USER",
          durationMinutes: 5,
          reason: "Test mute",
        }),
      },
    );
    assert.strictEqual(muteRes.status, 200);

    const mutedSendAck: any = await new Promise((res) =>
      c1.emit("chat:send", { streamId: kashi.id, message: "Should be blocked" }, res),
    );
    assert.strictEqual(mutedSendAck.success, false);
    console.log("PASS: Admin RBAC, live stream status broadcast, message deletion, and mute enforcement verified.");

    // 13. Cursor-based pagination
    const histRes = await fetch(
      `${baseUrl}/api/v1/live-darshan/streams/${tirupati.id}/messages?limit=2`,
    );
    assert.strictEqual(histRes.status, 200);
    const histBody: any = await histRes.json();
    assert.strictEqual(histBody.data.messages.length, 2);
    assert.strictEqual(histBody.data.hasMore, true);
    assert.ok(histBody.data.nextCursor);
    console.log("PASS: Cursor-based chat pagination verified.");

    // 14. Reconnection & tab disconnect viewer count
    c2SameUserTab2.disconnect();
    await new Promise((r) => setTimeout(r, 100));
    // c1 is still connected so viewer count remains 1
    const hbRes = await fetch(`${baseUrl}/api/v1/live-darshan/streams/${kashi.id}`);
    const hbBody: any = await hbRes.json();
    assert.strictEqual(hbBody.data.stream.viewerCount, 1);

    c1.disconnect();
    await new Promise((r) => setTimeout(r, 100));
    const afterLeaveRes = await fetch(`${baseUrl}/api/v1/live-darshan/streams/${kashi.id}`);
    const afterLeaveBody: any = await afterLeaveRes.json();
    assert.strictEqual(afterLeaveBody.data.stream.viewerCount, 0);
    console.log("PASS: Disconnect & viewer cleanup verified.");

    console.log("=== ALL LIVE DARSHAN REAL-TIME INTEGRATION TESTS PASSED ===");
  } finally {
    for (const s of sockets) {
      if (s.connected) s.disconnect();
    }

    await closeSocketServer();
    await new Promise<void>((resolve) => httpServer.close(() => resolve()));

    // Clean up test DB records
    await prisma.chatModeration.deleteMany({
      where: {
        OR: [
          { moderatorId: testAdmin.id },
          { targetUserId: testCustomer.id },
          ...(createdMessageIds.length > 0 ? [{ messageId: { in: createdMessageIds } }] : []),
        ],
      },
    });
    if (createdMessageIds.length > 0) {
      await prisma.liveChatMessage.deleteMany({ where: { id: { in: createdMessageIds } } });
    }
    await prisma.liveViewerSession.deleteMany({
      where: {
        OR: [
          { userId: testCustomer.id },
          { anonymousSessionId: `guest_test_${suffix}_1` },
        ],
      },
    });
    await prisma.user.deleteMany({ where: { id: { in: [testCustomer.id, testAdmin.id] } } });

    process.env.REDIS_ENABLED = prevRedisEnabled;
    if (prevRedisPort) process.env.REDIS_PORT = prevRedisPort;
    await prisma.$disconnect();
  }
}

run().catch((err) => {
  console.error("TEST SUITE FAILED:", err);
  process.exit(1);
});
