import fs from "fs";
import path from "path";
import express, { Request, Response } from "express";

const envPath = path.join(process.cwd(), ".env");
if (fs.existsSync(envPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envPath);
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const GEMINI_MODEL = "gemini-2.5-flash";
const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(process.cwd(), "public")));

function normalizeApiKey(raw: string | undefined): string {
  return String(raw ?? "")
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .trim();
}

function getGeminiApiKey(): string {
  const key = normalizeApiKey(process.env.GEMINI_API_KEY);
  if (!key) {
    throw new Error("GEMINI_API_KEY is not set");
  }
  return key;
}

type GeminiContent = {
  role: "user" | "model";
  parts: Array<{ text: string }>;
};

async function callGeminiGenerateContent(params: {
  contents: GeminiContent[];
  systemInstruction?: string;
}): Promise<string> {
  const apiKey = getGeminiApiKey();

  const payload: {
    contents: GeminiContent[];
    systemInstruction?: { parts: Array<{ text: string }> };
  } = {
    contents: params.contents,
  };

  if (params.systemInstruction && params.systemInstruction.trim()) {
    payload.systemInstruction = {
      parts: [{ text: params.systemInstruction.trim() }],
    };
  }

  const res = await fetch(GEMINI_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify(payload),
  });

  const rawText = await res.text();
  let parsed: {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
    error?: { message?: string };
  } | null = null;

  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch {
    parsed = null;
  }

  if (!res.ok) {
    const err = new Error(rawText || `HTTP ${res.status}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  const parts = parsed?.candidates?.[0]?.content?.parts ?? [];
  return parts
    .map((p) => (typeof p?.text === "string" ? p.text : ""))
    .join("");
}

function extractStatusCode(err: unknown): number {
  const e = err as { status?: unknown; statusCode?: unknown };
  if (typeof e?.status === "number" && e.status >= 400 && e.status < 600) {
    return e.status;
  }
  if (typeof e?.statusCode === "number" && e.statusCode >= 400 && e.statusCode < 600) {
    return e.statusCode;
  }
  return 500;
}

// ヘルスチェック
app.get("/api/health", (_req: Request, res: Response) => {
  const rawKey = process.env.GEMINI_API_KEY ?? "";
  const normalizedKey = normalizeApiKey(rawKey);
  const hasKey = Boolean(normalizedKey);
  return res.json({
    ok: true,
    hasGeminiKey: hasKey,
    keyLength: normalizedKey.length,
    keyPrefix: normalizedKey ? normalizedKey.slice(0, 6) : null,
    startsWithAIza: normalizedKey.startsWith("AIza"),
    hadQuotesOrWhitespace: rawKey !== normalizedKey,
  });
});

// チャットAPI
app.post("/api/chat", async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as {
      message?: unknown;
      history?: unknown;
      systemInstruction?: unknown;
    };
    const { message, history = [], systemInstruction } = body;

    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({ error: "message is required", status: 400 });
    }

    const formattedHistory: GeminiContent[] = Array.isArray(history)
      ? history
          .filter(
            (item): item is { role?: string; text?: string; content?: string } =>
              Boolean(item) &&
              (typeof (item as { text?: unknown }).text === "string" ||
                typeof (item as { content?: unknown }).content === "string")
          )
          .map((item) => ({
            role: item.role === "model" || item.role === "assistant" ? "model" : "user",
            parts: [{ text: String(item.text ?? item.content ?? "") }],
          }))
      : [];

    const contents: GeminiContent[] = [
      ...formattedHistory,
      { role: "user", parts: [{ text: message.trim() }] },
    ];

    const trimmedSystemInstruction =
      typeof systemInstruction === "string" && systemInstruction.trim()
        ? systemInstruction.trim()
        : "あなたは威厳がありつつも親しみやすい赤黒の錦鯉キャラクターです。威勢よく回答してください。";

    const replyText = await callGeminiGenerateContent({
      contents,
      systemInstruction: trimmedSystemInstruction,
    });

    return res.json({ reply: replyText, text: replyText });
  } catch (err: unknown) {
    const status = extractStatusCode(err);
    const e = err as { message?: unknown };
    const message = typeof e?.message === "string" && e.message ? e.message : "Internal Server Error";
    console.error("[/api/chat] error:", err);
    return res.status(status).json({ error: message, message, status });
  }
});

// 検索API
app.post("/api/search", async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as { query?: unknown };
    const { query } = body;

    if (typeof query !== "string" || !query.trim()) {
      return res.status(400).json({ error: "query is required", status: 400 });
    }

    const summary = await callGeminiGenerateContent({
      contents: [
        {
          role: "user",
          parts: [
            {
              text: `検索クエリ: ${query.trim()}\nこのトピックについてわかりやすく解説してください。`,
            },
          ],
        },
      ],
    });

    return res.json({ summary });
  } catch (err: unknown) {
    const status = extractStatusCode(err);
    const e = err as { message?: unknown };
    const message = typeof e?.message === "string" && e.message ? e.message : "Internal Server Error";
    console.error("[/api/search] error:", err);
    return res.status(status).json({ error: message, message, status });
  }
});

// フロントエンドSPAのフォールバック
app.get("*", (_req: Request, res: Response) => {
  res.sendFile(path.join(process.cwd(), "public", "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`サーバー起動完了: http://0.0.0.0:${PORT}`);
});