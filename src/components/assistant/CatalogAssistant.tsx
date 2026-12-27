"use client";

import { useState, useRef, useEffect, FormEvent } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname } from "next/navigation";
import {
  Sparkles,
  X,
  Send,
  RotateCcw,
  ExternalLink,
  AlertCircle,
  Loader2,
} from "lucide-react";
import { useCartStore } from "@/store/cart";
import { useUIStore } from "@/store/ui";
import { ApiError } from "@/lib/api/apiError";
import { ProductImageFallback } from "@/components/product/ProductCard";
import { normalizeProductImageUrl } from "@/services/product.service";
import { askCatalogAssistant, type RagChatProduct } from "@/services/rag.service";

interface AssistantMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  products?: RagChatProduct[];
  isError?: boolean;
}

const STARTER_PROMPTS = [
  "Brass diya under ₹500",
  "Rudraksha mala",
  "मंदिर के लिए दिया चाहिए",
  "Mujhe pooja ke liye diya chahiye",
];

function ProductThumb({ src, alt }: { src: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);
  const resolvedSrc = !failed ? normalizeProductImageUrl(src) : "";

  return (
    <div
      style={{
        position: "relative",
        width: 52,
        height: 52,
        borderRadius: 10,
        overflow: "hidden",
        flexShrink: 0,
        backgroundColor: "var(--bg-wash)",
        border: "1px solid var(--border-100)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {resolvedSrc ? (
        <Image
          src={resolvedSrc}
          alt={alt}
          width={52}
          height={52}
          unoptimized
          onError={() => setFailed(true)}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
          }}
        />
      ) : (
        <ProductImageFallback iconSize={26} />
      )}
    </div>
  );
}

export function CatalogAssistant() {
  const pathname = usePathname();
  const isCartDrawerOpen = useCartStore((s) => s.drawerOpen);
  const isSearchOpen = useUIStore((s) => s.isSearchOpen);
  const isMobileMenuOpen = useUIStore((s) => s.isMobileMenuOpen);
  const isMegaMenuOpen = useUIStore((s) => s.isMegaMenuOpen);

  const [isOpen, setIsOpen] = useState(false);
  const [input, setInput] = useState("");
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const launcherRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const pendingRef = useRef(false);
  const msgIdRef = useRef(0);

  const isBlockedRoute =
    !pathname || pathname.startsWith("/admin") || pathname.startsWith("/checkout");
  const isOverlappingUI =
    isCartDrawerOpen || isSearchOpen || isMobileMenuOpen || isMegaMenuOpen;

  useEffect(() => {
    if (isOpen && !isBlockedRoute && !isOverlappingUI) {
      endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
    }
  }, [messages, isLoading, isOpen, isBlockedRoute, isOverlappingUI]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setIsOpen(false);
        setTimeout(() => launcherRef.current?.focus(), 20);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen]);

  const openAssistant = () => {
    setIsOpen(true);
    setTimeout(() => inputRef.current?.focus(), 40);
  };

  const closeAssistant = () => {
    setIsOpen(false);
    setTimeout(() => launcherRef.current?.focus(), 20);
  };

  const clearConversation = () => {
    if (pendingRef.current) return;
    setMessages([]);
    setInput("");
    setTimeout(() => inputRef.current?.focus(), 20);
  };

  const submitQuery = async (queryText: string) => {
    const trimmed = queryText.trim();
    if (!trimmed || pendingRef.current) return;

    pendingRef.current = true;
    setIsLoading(true);
    setInput("");

    const userMsg: AssistantMessage = {
      id: `user-${++msgIdRef.current}`,
      role: "user",
      text: trimmed,
    };
    setMessages((prev) => [...prev, userMsg]);

    try {
      const result = await askCatalogAssistant(trimmed);
      setMessages((prev) => [
        ...prev,
        {
          id: `assistant-${++msgIdRef.current}`,
          role: "assistant",
          text:
            result.answer ||
            "I could not find any matching products in the verified Ramanayam catalogue.",
          products: result.products,
        },
      ]);
    } catch (err: unknown) {
      const friendly = ApiError.getFriendlyMessage(err);
      setMessages((prev) => [
        ...prev,
        {
          id: `error-${++msgIdRef.current}`,
          role: "assistant",
          text: friendly,
          isError: true,
        },
      ]);
    } finally {
      pendingRef.current = false;
      setIsLoading(false);
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    void submitQuery(input);
  };

  if (isBlockedRoute || isOverlappingUI) {
    return null;
  }

  return (
    <>
      {isOpen && (
        <section
          id="ramanayam-catalog-assistant"
          role="dialog"
          aria-modal="false"
          aria-labelledby="catalog-assistant-title"
          className="catalog-assistant-panel"
          style={{
            position: "fixed",
            zIndex: 90,
            backgroundColor: "var(--bg-surface)",
            border: "1px solid var(--border-200)",
            borderRadius: "var(--card-radius)",
            boxShadow: "var(--shadow-lg)",
            display: "flex",
            flexDirection: "column",
            overflow: "hidden",
            color: "var(--text-100)",
            fontFamily: "var(--font-body)",
          }}
        >
          {/* Header */}
          <div
            style={{
              padding: "14px 16px",
              backgroundColor: "var(--bg-page)",
              borderBottom: "1px solid var(--border-100)",
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 12,
              flexShrink: 0,
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
              <div
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 999,
                  backgroundColor: "var(--saffron)",
                  color: "#FFFFFF",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <Sparkles size={16} />
              </div>
              <div style={{ minWidth: 0 }}>
                <h2
                  id="catalog-assistant-title"
                  style={{
                    fontFamily: "var(--font-display)",
                    fontSize: 19,
                    fontWeight: 600,
                    lineHeight: 1.15,
                    color: "var(--text-100)",
                    margin: 0,
                  }}
                >
                  Catalogue Assistant
                </h2>
                <p
                  style={{
                    fontSize: 11,
                    color: "var(--text-70)",
                    margin: "2px 0 0",
                    lineHeight: 1.2,
                  }}
                >
                  Single-question lookup · English, हिंदी &amp; Hinglish
                </p>
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={clearConversation}
                  disabled={isLoading}
                  aria-label="Clear assistant messages"
                  title="Clear"
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    border: "1px solid transparent",
                    background: "transparent",
                    color: "var(--text-70)",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: isLoading ? "not-allowed" : "pointer",
                    opacity: isLoading ? 0.5 : 1,
                  }}
                >
                  <RotateCcw size={15} />
                </button>
              )}
              <button
                type="button"
                onClick={closeAssistant}
                aria-label="Close Catalogue Assistant"
                title="Close"
                style={{
                  width: 32,
                  height: 32,
                  borderRadius: 8,
                  border: "1px solid transparent",
                  background: "transparent",
                  color: "var(--text-70)",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  cursor: "pointer",
                }}
              >
                <X size={17} />
              </button>
            </div>
          </div>

          {/* Messages */}
          <div
            aria-live="polite"
            style={{
              flex: 1,
              overflowY: "auto",
              padding: 16,
              backgroundColor: "var(--bg-surface)",
              display: "flex",
              flexDirection: "column",
              gap: 12,
            }}
          >
            {messages.length === 0 ? (
              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                <div
                  style={{
                    padding: "12px 14px",
                    borderRadius: 12,
                    backgroundColor: "var(--bg-page)",
                    border: "1px solid var(--border-100)",
                    fontSize: 13.5,
                    lineHeight: 1.5,
                    color: "var(--text-100)",
                  }}
                >
                  Namaste! Ask about any Ramayanam puja product, material, SKU, or budget in
                  English, हिंदी, or Hinglish. Each question is answered independently from live
                  catalogue records.
                </div>

                <div>
                  <p
                    style={{
                      fontSize: 11,
                      fontWeight: 600,
                      textTransform: "uppercase",
                      letterSpacing: "0.06em",
                      color: "var(--text-70)",
                      marginBottom: 8,
                    }}
                  >
                    Try asking
                  </p>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {STARTER_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        disabled={isLoading}
                        onClick={() => void submitQuery(prompt)}
                        style={{
                          padding: "6px 10px",
                          borderRadius: 999,
                          backgroundColor: "var(--bg-subtle)",
                          border: "1px solid var(--border-100)",
                          color: "var(--text-100)",
                          fontSize: 12,
                          cursor: isLoading ? "not-allowed" : "pointer",
                          textAlign: "left",
                          fontFamily: "var(--font-body)",
                        }}
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              messages.map((msg) => (
                <div
                  key={msg.id}
                  style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: msg.role === "user" ? "flex-end" : "flex-start",
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      maxWidth: "90%",
                      padding: "10px 13px",
                      borderRadius: 12,
                      fontSize: 13.5,
                      lineHeight: 1.5,
                      backgroundColor:
                        msg.role === "user"
                          ? "var(--maroon)"
                          : msg.isError
                            ? "rgba(220, 38, 38, 0.08)"
                            : "var(--bg-page)",
                      color:
                        msg.role === "user"
                          ? "#FFFFFF"
                          : msg.isError
                            ? "var(--red)"
                            : "var(--text-100)",
                      border:
                        msg.role === "user"
                          ? "none"
                          : msg.isError
                            ? "1px solid rgba(220, 38, 38, 0.25)"
                            : "1px solid var(--border-100)",
                      display: "flex",
                      alignItems: "flex-start",
                      gap: 8,
                    }}
                  >
                    {msg.isError && (
                      <AlertCircle size={16} style={{ flexShrink: 0, marginTop: 2 }} />
                    )}
                    <p style={{ margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                      {msg.text}
                    </p>
                  </div>

                  {msg.products && msg.products.length > 0 && (
                    <div
                      style={{
                        width: "100%",
                        display: "flex",
                        flexDirection: "column",
                        gap: 8,
                      }}
                    >
                      {msg.products.map((product) => (
                        <div
                          key={product.id}
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 10,
                            padding: 10,
                            borderRadius: 12,
                            backgroundColor: "var(--bg-surface)",
                            border: "1px solid var(--border-100)",
                            boxShadow: "var(--shadow-xs)",
                          }}
                        >
                          <ProductThumb src={product.primaryImage} alt={product.name} />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <p
                              style={{
                                margin: 0,
                                fontSize: 13,
                                fontWeight: 600,
                                color: "var(--text-100)",
                                lineHeight: 1.3,
                                overflow: "hidden",
                                textOverflow: "ellipsis",
                                whiteSpace: "nowrap",
                              }}
                              title={product.name}
                            >
                              {product.name}
                            </p>
                            <div
                              style={{
                                display: "flex",
                                alignItems: "center",
                                gap: 8,
                                marginTop: 3,
                                flexWrap: "wrap",
                              }}
                            >
                              <span
                                style={{
                                  fontSize: 13,
                                  fontWeight: 700,
                                  color: "var(--text-100)",
                                }}
                              >
                                {product.price !== null
                                  ? `₹${product.price.toLocaleString("en-IN")}`
                                  : "Price on product page"}
                              </span>
                              <span
                                style={{
                                  fontSize: 11,
                                  fontWeight: 600,
                                  color: product.inStock ? "var(--green)" : "var(--red)",
                                }}
                              >
                                {product.inStock ? "In Stock" : "Out of Stock"}
                              </span>
                            </div>
                          </div>
                          <Link
                            href={product.url}
                            onClick={() => setIsOpen(false)}
                            style={{
                              flexShrink: 0,
                              display: "inline-flex",
                              alignItems: "center",
                              gap: 4,
                              padding: "6px 10px",
                              borderRadius: 8,
                              backgroundColor: "var(--saffron-light)",
                              color: "var(--saffron-hover)",
                              fontSize: 12,
                              fontWeight: 600,
                              textDecoration: "none",
                              whiteSpace: "nowrap",
                            }}
                          >
                            View Product
                            <ExternalLink size={12} />
                          </Link>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))
            )}

            {isLoading && (
              <div
                style={{
                  alignSelf: "flex-start",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 8,
                  padding: "8px 12px",
                  borderRadius: 12,
                  backgroundColor: "var(--bg-page)",
                  border: "1px solid var(--border-100)",
                  fontSize: 13,
                  color: "var(--text-70)",
                }}
              >
                <Loader2 size={14} className="animate-spin" style={{ color: "var(--saffron)" }} />
                <span>Checking catalogue...</span>
              </div>
            )}

            <div ref={endRef} />
          </div>

          {/* Input Form */}
          <form
            onSubmit={handleSubmit}
            style={{
              padding: "10px 12px",
              borderTop: "1px solid var(--border-100)",
              backgroundColor: "var(--bg-page)",
              display: "flex",
              alignItems: "center",
              gap: 8,
              flexShrink: 0,
            }}
          >
            <input
              ref={inputRef}
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about puja items, SKUs, budget..."
              maxLength={500}
              disabled={isLoading}
              aria-label="Ask a product question"
              style={{
                flex: 1,
                minWidth: 0,
                height: 40,
                padding: "0 12px",
                borderRadius: 10,
                border: "1px solid var(--border-200)",
                backgroundColor: "var(--bg-surface)",
                color: "var(--text-100)",
                fontSize: 16,
                outline: "none",
                fontFamily: "var(--font-body)",
              }}
            />
            <button
              type="submit"
              disabled={isLoading || !input.trim()}
              aria-label="Send question"
              style={{
                width: 40,
                height: 40,
                borderRadius: 10,
                border: "none",
                backgroundColor:
                  isLoading || !input.trim() ? "var(--border-200)" : "var(--saffron)",
                color: "#FFFFFF",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                cursor: isLoading || !input.trim() ? "not-allowed" : "pointer",
                flexShrink: 0,
              }}
            >
              {isLoading ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
            </button>
          </form>
        </section>
      )}

      {/* Floating Launcher */}
      <button
        ref={launcherRef}
        type="button"
        onClick={isOpen ? closeAssistant : openAssistant}
        aria-expanded={isOpen}
        aria-controls="ramanayam-catalog-assistant"
        aria-label="Ask Ramayanam"
        className="catalog-assistant-launcher"
        style={{
          position: "fixed",
          zIndex: 90,
          backgroundColor: "var(--bg-surface)",
          color: "var(--text-100)",
          border: "1px solid var(--border-200)",
          boxShadow: "var(--shadow-md)",
          display: "inline-flex",
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          cursor: "pointer",
          fontFamily: "var(--font-body)",
          fontSize: 14,
          fontWeight: 600,
        }}
      >
        <span
          style={{
            width: 30,
            height: 30,
            borderRadius: 999,
            backgroundColor: "var(--saffron)",
            color: "#FFFFFF",
            display: "inline-flex",
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          {isOpen ? <X size={16} /> : <Sparkles size={16} />}
        </span>
        <span className="hidden sm:inline" style={{ paddingRight: 4 }}>
          Ask Ramayanam
        </span>
      </button>

      <style>{`
        .catalog-assistant-launcher {
          bottom: 24px;
          right: 24px;
          height: 46px;
          padding: 0 12px 0 8px;
          border-radius: 9999px;
          transition: transform 0.15s ease, box-shadow 0.15s ease;
        }
        .catalog-assistant-launcher:hover {
          transform: translateY(-1px);
          box-shadow: var(--shadow-lg);
        }
        .catalog-assistant-panel {
          bottom: 84px;
          right: 24px;
          width: 380px;
          max-width: calc(100vw - 32px);
          height: min(540px, calc(100vh - 112px));
        }
        @media (max-width: 639px) {
          .catalog-assistant-launcher {
            bottom: 16px;
            right: 16px;
            width: 48px;
            height: 48px;
            padding: 0;
          }
          .catalog-assistant-panel {
            left: 12px;
            right: 12px;
            bottom: 72px;
            width: auto;
            max-width: none;
            height: min(500px, calc(100dvh - 96px));
            max-height: calc(100dvh - 96px);
          }
        }
      `}</style>
    </>
  );
}
