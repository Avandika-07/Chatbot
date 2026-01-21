"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type ChatMessage = { role: "user" | "assistant" | "system"; content: string };

function cx(...classes: Array<string | false | null | undefined>) {
  return classes.filter(Boolean).join(" ");
}

export default function Home() {
  const [model, setModel] = useState("gpt-oss:120b");
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: "assistant",
      content:
        "Hi! Ask me anything — I’ll stream answers from your Ollama Cloud model.",
    },
  ]);

  const scrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    scrollRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages.length]);

  const canSend = useMemo(
    () => input.trim().length > 0 && !isStreaming,
    [input, isStreaming],
  );

  async function send() {
    if (!canSend) return;
    const content = input.trim();
    setInput("");

    setIsStreaming(true);
    setMessages((prev) => [
      ...prev,
      { role: "user", content },
      { role: "assistant", content: "" },
    ]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          messages: [...messages, { role: "user", content }],
        }),
      });

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(text || `Request failed (${res.status}).`);
      }
      if (!res.body) throw new Error("No response body (stream not supported).");

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let assistantText = "";

      // Helper function to extract content from JSON if present
      function extractContent(text: string): string {
        const trimmed = text.trim();
        // Check if the entire text is a JSON object
        if (
          trimmed.startsWith("{") &&
          trimmed.includes("}") &&
          (trimmed.includes('"model"') || trimmed.includes('"messages"'))
        ) {
          try {
            const parsed = JSON.parse(trimmed);
            // Extract content from various possible structures
            if (parsed.messages?.[0]?.content) {
              return parsed.messages[0].content;
            } else if (parsed.message?.content) {
              return parsed.message.content;
            } else if (parsed.content) {
              return parsed.content;
            }
          } catch {
            // Not valid JSON or parsing failed, return as-is
          }
        }
        return text;
      }

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        assistantText += decoder.decode(value, { stream: true });
        
        // Extract content, filtering out JSON structures
        const displayText = extractContent(assistantText);
        
        setMessages((prev) => {
          const next = [...prev];
          const lastIdx = next.length - 1;
          if (lastIdx >= 0 && next[lastIdx]?.role === "assistant") {
            next[lastIdx] = { role: "assistant", content: displayText };
          }
          return next;
        });
      }
    } catch (e) {
      const err = e instanceof Error ? e.message : "Unknown error";
      setMessages((prev) => {
        const next = [...prev];
        const lastIdx = next.length - 1;
        const msg = `Sorry — I couldn’t reach Ollama Cloud.\n\n${err}`;
        if (lastIdx >= 0 && next[lastIdx]?.role === "assistant") {
          next[lastIdx] = { role: "assistant", content: msg };
        } else {
          next.push({ role: "assistant", content: msg });
        }
        return next;
      });
    } finally {
      setIsStreaming(false);
    }
  }

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-50">
      <div className="mx-auto flex min-h-screen w-full max-w-4xl flex-col px-4 py-6">
        <header className="flex items-center justify-between gap-3 pb-4">
          <div className="flex flex-col">
            <h1 className="text-lg font-semibold leading-tight">
              Ollama Cloud Chat
            </h1>
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              Streaming responses from your model via server-side API key
            </p>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs text-zinc-600 dark:text-zinc-400">
              Model
            </label>
            <input
              value={model}
              onChange={(e) => setModel(e.target.value)}
              className="w-[180px] rounded-lg border border-zinc-200 bg-white px-3 py-2 text-sm shadow-sm outline-none ring-0 transition focus:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-900 dark:focus:border-zinc-600"
              placeholder="gpt-oss:120b"
            />
          </div>
        </header>

        <main className="flex-1 overflow-hidden rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="h-full overflow-y-auto p-4">
            <div className="space-y-3">
              {messages.map((m, idx) => (
                <div
                  key={idx}
                  className={cx(
                    "flex",
                    m.role === "user" ? "justify-end" : "justify-start",
                  )}
                >
                  <div
                    className={cx(
                      "max-w-[85%] whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-6",
                      m.role === "user"
                        ? "bg-zinc-900 text-white dark:bg-zinc-50 dark:text-zinc-900"
                        : "bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-50",
                    )}
                  >
                    {m.content || (m.role === "assistant" && isStreaming ? "…" : "")}
                  </div>
                </div>
              ))}
              <div ref={scrollRef} />
            </div>
          </div>
        </main>

        <footer className="pt-4">
          <div className="rounded-2xl border border-zinc-200 bg-white p-3 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <div className="flex items-end gap-3">
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void send();
                  }
                }}
                rows={2}
                placeholder="Type a message… (Enter to send, Shift+Enter for newline)"
                className="max-h-40 min-h-[44px] flex-1 resize-y rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm leading-6 outline-none transition focus:border-zinc-400 dark:border-zinc-800 dark:bg-zinc-950 dark:focus:border-zinc-600"
              />

              <button
                onClick={() => void send()}
                disabled={!canSend}
                className={cx(
                  "inline-flex h-[44px] items-center justify-center rounded-xl px-4 text-sm font-medium transition",
                  canSend
                    ? "bg-zinc-900 text-white hover:bg-zinc-800 dark:bg-zinc-50 dark:text-zinc-900 dark:hover:bg-white"
                    : "cursor-not-allowed bg-zinc-200 text-zinc-500 dark:bg-zinc-800 dark:text-zinc-400",
                )}
              >
                {isStreaming ? "Streaming…" : "Send"}
              </button>
            </div>
          </div>

          <p className="pt-3 text-xs text-zinc-500 dark:text-zinc-500">
            Tip: Your API key stays server-side in <code>.env.local</code>. The
            browser only talks to <code>/api/chat</code>.
          </p>
        </footer>
      </div>
    </div>
  );
}
