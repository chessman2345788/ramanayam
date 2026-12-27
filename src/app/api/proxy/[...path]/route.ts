import { NextRequest } from "next/server";

/**
 * Server-side proxy for the backend API.
 * Bypasses CORS by making the request from the Next.js server
 * (no browser Origin header) instead of the client browser.
 * 
 * Proxies: /api/proxy/products → BACKEND_URL/products
 *          /api/proxy/categories → BACKEND_URL/categories
 *          etc.
 */

const BACKEND_URL = (
  process.env.BACKEND_API_URL ||
  process.env.NEXT_PUBLIC_API_URL ||
  "https://ramanayam.onrender.com/api/v1"
).replace(/\/+$/, "");

const ALLOWED_POST_PATHS = new Set(["rag/chat"]);
const GET_PROXY_TIMEOUT_MS = 10000;
const POST_PROXY_TIMEOUT_MS = 28000;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path } = await params;
  const backendPath = path.join("/");

  // Forward query string
  const { searchParams } = request.nextUrl;
  const queryString = searchParams.toString();
  const url = `${BACKEND_URL}/${backendPath}${queryString ? `?${queryString}` : ""}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), GET_PROXY_TIMEOUT_MS);

  try {
    const backendRes = await fetch(url, {
      method: "GET",
      headers: {
        "Content-Type": "application/json",
      },
      // No credentials needed for public endpoints
      cache: "no-store",
      signal: controller.signal,
    });

    const rawText = await backendRes.text();
    let data: unknown;
    try {
      data = rawText ? JSON.parse(rawText) : { success: backendRes.ok };
    } catch {
      data = { success: false, message: "Invalid response from backend server" };
    }

    return Response.json(data, {
      status: backendRes.status,
      headers: {
        "Cache-Control": backendRes.ok
          ? "public, s-maxage=60, stale-while-revalidate=120"
          : "no-store",
      },
    });
  } catch (error: unknown) {
    const isAbort = error instanceof Error && error.name === "AbortError";
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[API Proxy] Error fetching ${url}:`, message);
    return Response.json(
      { success: false, message: isAbort ? "Backend timed out" : "Backend unavailable" },
      { status: isAbort ? 504 : 502 }
    );
  } finally {
    clearTimeout(timer);
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> }
) {
  const { path } = await params;
  const backendPath = path.join("/");

  if (!ALLOWED_POST_PATHS.has(backendPath)) {
    return Response.json(
      { success: false, message: "Method not allowed for this proxy endpoint" },
      { status: 403 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { success: false, message: "Invalid JSON request body" },
      { status: 400 }
    );
  }

  const url = `${BACKEND_URL}/${backendPath}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), POST_PROXY_TIMEOUT_MS);

  const forwardHeaders: Record<string, string> = {
    "Content-Type": "application/json",
  };
  // Only trust platform-overwritten client IP on Vercel; never forward user-spoofed x-forwarded-for
  if (process.env.VERCEL === "1") {
    const vercelIp = request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim();
    if (vercelIp) {
      forwardHeaders["x-forwarded-for"] = vercelIp;
    }
  }

  try {
    const backendRes = await fetch(url, {
      method: "POST",
      headers: forwardHeaders,
      body: JSON.stringify(body),
      cache: "no-store",
      signal: controller.signal,
    });

    const rawText = await backendRes.text();
    let data: unknown;
    try {
      data = rawText ? JSON.parse(rawText) : { success: backendRes.ok };
    } catch {
      data = { success: false, message: "Invalid response from backend server" };
    }

    const responseHeaders = new Headers({
      "Cache-Control": "no-store",
    });
    const retryAfter = backendRes.headers.get("retry-after");
    if (retryAfter) responseHeaders.set("Retry-After", retryAfter);

    return Response.json(data, {
      status: backendRes.status,
      headers: responseHeaders,
    });
  } catch (error: unknown) {
    const isAbort = error instanceof Error && error.name === "AbortError";
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[API Proxy] POST ${url} failed:`, message);
    return Response.json(
      {
        success: false,
        message: isAbort
          ? "Assistant request timed out. Please try again."
          : "Assistant service is currently unavailable.",
      },
      { status: isAbort ? 504 : 502 }
    );
  } finally {
    clearTimeout(timer);
  }
}
