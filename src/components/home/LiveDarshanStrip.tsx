"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { motion } from "framer-motion";
import { ArrowRight } from "lucide-react";
import { LiveDarshanService } from "@/services/liveDarshan.service";
import type { LiveDarshan } from "@/types/products";

export function LiveDarshanStrip() {
  const [stream, setStream] = useState<LiveDarshan | null>(null);

  useEffect(() => {
    let cancelled = false;
    LiveDarshanService.fetchFeaturedStream()
      .then((data) => {
        if (!cancelled && data) setStream(data);
      })
      .catch(() => {
        // Keep fallback offline/scheduled state
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const isLive = Boolean(stream?.isLive);
  const statusLabel = isLive ? "Live Now" : stream?.status || "Scheduled";
  const title = stream?.title || "Kashi Vishwanath Morning Aarti";
  const viewerCount = stream?.viewerCount ?? 0;

  return (
    <div
      style={{
        height: 52,
        background: "var(--maroon)",
        display: "flex",
        alignItems: "center",
      }}
    >
      <div
        className="container"
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <motion.span
            animate={isLive ? { opacity: [1, 0.3, 1] } : { opacity: 1 }}
            transition={isLive ? { duration: 1.2, repeat: Infinity } : undefined}
            style={{
              width: 7,
              height: 7,
              borderRadius: "50%",
              background: isLive ? "#FCA5A5" : "#FCD34D",
              display: "block",
            }}
          />
          <span
            style={{
              fontSize: 11,
              fontWeight: 700,
              letterSpacing: "0.12em",
              color: isLive ? "#FCA5A5" : "#FDE68A",
              textTransform: "uppercase",
            }}
          >
            {statusLabel}
          </span>
          <span
            style={{
              width: 1,
              height: 14,
              background: "rgba(255,255,255,0.2)",
            }}
          />
          <span style={{ fontSize: 13, color: "rgba(245,230,208,0.9)" }}>
            {title}
          </span>
        </div>

        <Link
          href="/live-darshan"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            fontSize: 12,
            color: "rgba(245,230,208,0.8)",
            textDecoration: "none",
          }}
        >
          <span style={{ fontSize: 11, color: "rgba(245,230,208,0.5)" }} className="hidden sm:inline">
            {viewerCount.toLocaleString()} watching
          </span>
          <span style={{ marginLeft: 12 }}>Watch</span>
          <ArrowRight size={14} />
        </Link>
      </div>
    </div>
  );
}
