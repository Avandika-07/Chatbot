import { Ollama } from "ollama";
import fs from "node:fs";
import path from "node:path";

export const runtime = "nodejs";

type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

function getOllamaApiKey() {
  const direct = process.env.OLLAMA_API_KEY;
  if (direct) return direct;

  // Fallback: some setups accidentally use "OLLAMA_API-KEY" in .env.local, which
  // Next/Node won't expose via process.env because hyphens aren't valid env var names.
  try {
    const envPath = path.join(process.cwd(), ".env.local");
    if (!fs.existsSync(envPath)) return undefined;
    const text = fs.readFileSync(envPath, "utf8");
    const m = text.match(
      /^[\uFEFF\s]*(OLLAMA_API_KEY|OLLAMA_API-KEY)\s*=\s*(.+)\s*$/m,
    );
    if (!m) return undefined;
    return m[2]?.trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
  } catch {
    return undefined;
  }
}

export async function POST(req: Request) {
  const apiKey = getOllamaApiKey();
  if (!apiKey) {
    return new Response(
      "Missing OLLAMA_API_KEY. Put it in .env.local (server-side only).",
      { status: 500 },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return new Response("Invalid JSON body.", { status: 400 });
  }

  const { messages, model } = (body ?? {}) as {
    messages?: ChatMessage[];
    model?: string;
  };

  if (!Array.isArray(messages) || messages.length === 0) {
    return new Response("Body must include `messages` array.", { status: 400 });
  }

  const safeModel = model?.trim() ? model.trim() : "gpt-oss:120b";

  const ollama = new Ollama({
    host: "https://ollama.com",
    headers: { Authorization: `Bearer ${apiKey}` },
  });

  const response = await ollama.chat({
    model: safeModel,
    messages,
    stream: true,
  });

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const encoder = new TextEncoder();
      let accumulatedContent = "";
      
      try {
        for await (const part of response) {
          // Extract content from the response part
          let chunk: string | undefined;
          
          // Primary: extract from message.content (standard Ollama format)
          if (part?.message?.content) {
            chunk = part.message.content;
          } else if ((part as any)?.content) {
            // Fallback for different response structures
            chunk = (part as any).content;
          }
          
          // Only process string content
          if (!chunk || typeof chunk !== "string") {
            continue;
          }
          
          // Accumulate chunks to detect complete JSON objects
          accumulatedContent += chunk;
          const trimmed = accumulatedContent.trim();
          
          // Check if accumulated content forms a complete JSON response object
          if (
            trimmed.startsWith("{") &&
            trimmed.endsWith("}") &&
            (trimmed.includes('"model"') || trimmed.includes('"messages"'))
          ) {
            // Try to parse and extract just the content
            try {
              const parsed = JSON.parse(trimmed);
              
              // Extract content from various possible structures
              let extractedContent: string | undefined;
              
              if (parsed.messages?.[0]?.content) {
                extractedContent = parsed.messages[0].content;
              } else if (parsed.message?.content) {
                extractedContent = parsed.message.content;
              } else if (parsed.content) {
                extractedContent = parsed.content;
              }
              
              // Only send if we found actual content
              if (extractedContent && typeof extractedContent === "string" && extractedContent.trim()) {
                controller.enqueue(encoder.encode(extractedContent));
                accumulatedContent = ""; // Reset accumulator
              } else {
                // No content found, skip this JSON
                accumulatedContent = "";
              }
            } catch (parseError) {
              // Not complete JSON yet, or parsing failed - check if it's partial JSON
              // If it looks like we're building JSON, wait for more chunks
              if (trimmed.startsWith("{") && !trimmed.endsWith("}")) {
                // Partial JSON, continue accumulating
                continue;
              } else {
                // Not JSON, send accumulated content as-is and reset
                if (accumulatedContent.trim() && !accumulatedContent.trim().startsWith("{")) {
                  controller.enqueue(encoder.encode(accumulatedContent));
                }
                accumulatedContent = "";
              }
            }
          } else if (trimmed && !trimmed.startsWith("{")) {
            // Not JSON, send content as-is
            controller.enqueue(encoder.encode(accumulatedContent));
            accumulatedContent = "";
          }
          // If it starts with { but isn't complete yet, continue accumulating
        }
        
        // Handle any remaining accumulated content
        if (accumulatedContent.trim()) {
          const trimmed = accumulatedContent.trim();
          // Final check for JSON
          if (
            trimmed.startsWith("{") &&
            trimmed.endsWith("}") &&
            (trimmed.includes('"model"') || trimmed.includes('"messages"'))
          ) {
            try {
              const parsed = JSON.parse(trimmed);
              const extractedContent =
                parsed.messages?.[0]?.content ||
                parsed.message?.content ||
                parsed.content;
              if (extractedContent && typeof extractedContent === "string") {
                controller.enqueue(encoder.encode(extractedContent));
              }
            } catch {
              // Ignore parse errors
            }
          } else if (!trimmed.startsWith("{")) {
            controller.enqueue(encoder.encode(accumulatedContent));
          }
        }
      } catch (e) {
        controller.enqueue(
          encoder.encode(
            `\n\n[stream error] ${
              e instanceof Error ? e.message : "Unknown error"
            }`,
          ),
        );
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
    },
  });
}

