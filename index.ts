import fs from "fs";
import path from "path";
import express, { Request, Response } from "express";
import { GoogleGenAI } from "@google/genai";

const envPath = path.join(process.cwd(), ".env");
if (fs.existsSync(envPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envPath);
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(process.cwd(), "public")));

function getGeminiApiKey(): string {
  const key = (process.env.GEMINI_API_KEY || "").trim();
  if (!key) {
    throw new Error("GEMINI_API_KEY is not set");
  }
  return key;
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = getGeminiApiKey();
  return new GoogleGenAI({ apiKey });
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

app.get("/api/health", (_req: Request, res: Response) => {
  const rawKey = process.env.GEMINI_API_KEY ?? "";
  const trimmedKey = rawKey.trim();
  const hasKey = Boolean(trimmedKey);
  return res.json({
    ok: true,
    hasGeminiKey: hasKey,
    keyLength: trimmedKey.length,
    keyPrefix: trimmedKey ? trimmedKey.slice(0, 4) : null,
    hasWhitespaceOrNewline: /\s/.test(trimmedKey),
  });
});

app.post("/api/chat", async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as {
      message?: unknown;
      history?: unknown;
      systemInstruction?: unknown;
    };
    const { message, history = [], systemInstruction } = body;

    if (typeof message !== "string" || !message.trim()) {
      return res.status(400).json({
        error: "message is required",
        status: 400,
      });
    }

    const ai = getGeminiClient();

    const formattedHistory = Array.isArray(history)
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

    const contents = [
      ...formattedHistory,
      {
        role: "user",
        parts: [{ text: message.trim() }],
      },
    ];

    const trimmedSystemInstruction =
      typeof systemInstruction === "string" && systemInstruction.trim()
        ? systemInstruction.trim()
        : undefined;

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents,
      ...(trimmedSystemInstruction
        ? { config: { systemInstruction: trimmedSystemInstruction } }
        : {}),
    });

    const replyText = response.text ?? "";
    return res.json({
      reply: replyText,
      text: replyText,
    });
  } catch (err: unknown) {
    const status = extractStatusCode(err);
    const e = err as { message?: unknown };
    const message = typeof e?.message === "string" && e.message ? e.message : "Internal Server Error";
    console.error("[/api/chat] error:", err);
    return res.status(status).json({
      error: message,
      message,
      status,
    });
  }
});

app.post("/api/search", async (req: Request, res: Response) => {
  try {
    const body = (req.body || {}) as {
      query?: unknown;
      lat?: unknown;
      lon?: unknown;
      radius?: unknown;
      type?: unknown;
    };
    const { query, lat, lon, radius = 1000, type = "place" } = body;

    const hasQuery = typeof query === "string" && Boolean(query.trim());
    const hasCoords = typeof lat === "number" && typeof lon === "number";

    if (!hasQuery && !hasCoords) {
      return res.status(400).json({
        error: "query or coordinates (lat, lon) are required",
        status: 400,
      });
    }

    let stations: unknown[] = [];
    let places: Array<{
      id: unknown;
      name: string;
      lat: unknown;
      lon: unknown;
      tags: Record<string, unknown>;
    }> = [];

    if (hasCoords) {
      try {
        const stationUrl = `https://express.heartrails.com/api/json?method=getStations&x=${encodeURIComponent(
          String(lon)
        )}&y=${encodeURIComponent(String(lat))}`;
        const stationResp = await fetch(stationUrl);
        if (stationResp.ok) {
          const stationData = (await stationResp.json()) as {
            response?: { station?: unknown[] };
          };
          stations = stationData?.response?.station ?? [];
        }
      } catch (stationErr) {
        console.warn("[/api/search] HeartRails warning:", stationErr);
      }

      try {
        const safeRadius = Math.min(Math.max(Number(radius) || 1000, 100), 5000);
        const overpassQuery = `
          [out:json][timeout:10];
          (
            node["amenity"](around:${safeRadius},${lat},${lon});
            node["shop"](around:${safeRadius},${lat},${lon});
            node["tourism"](around:${safeRadius},${lat},${lon});
          );
          out body 20;
        `;
        const overpassResp = await fetch("https://overpass-api.de/api/interpreter", {
          method: "POST",
          headers: { "Content-Type": "text/plain;charset=UTF-8" },
          body: overpassQuery,
        });
        if (overpassResp.ok) {
          const overpassData = (await overpassResp.json()) as {
            elements?: Array<{
              id?: unknown;
              lat?: unknown;
              lon?: unknown;
              tags?: Record<string, unknown>;
            }>;
          };
          places = (overpassData?.elements ?? []).map((el) => {
            const tags = el.tags ?? {};
            const nameCandidate = tags.name ?? tags["name:ja"] ?? tags["name:en"];
            const name =
              typeof nameCandidate === "string" && nameCandidate.trim()
                ? nameCandidate
                : "名称不明";
            return {
              id: el.id,
              name,
              lat: el.lat,
              lon: el.lon,
              tags,
            };
          });
        }
      } catch (overpassErr) {
        console.warn("[/api/search] Overpass warning:", overpassErr);
      }
    }

    const ai = getGeminiClient();
    const promptText = [
      hasQuery ? `検索クエリ: ${String(query).trim()}` : "",
      hasCoords ? `座標: (${lat}, ${lon}), 半径: ${radius}m` : "",
      typeof type === "string" && type.trim() ? `種別: ${type.trim()}` : "",
      stations.length > 0 ? `周辺駅候補: ${JSON.stringify(stations.slice(0, 5))}` : "",
      places.length > 0 ? `周辺スポット候補: ${JSON.stringify(places.slice(0, 10))}` : "",
      "上記の情報をもとに、分かりやすく整理した案内を日本語で作成してください。",
    ]
      .filter(Boolean)
      .join("\n");

    const aiResponse = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [{ role: "user", parts: [{ text: promptText }] }],
    });

    return res.json({
      summary: aiResponse.text ?? "",
      stations,
      places,
    });
  } catch (err: unknown) {
    const status = extractStatusCode(err);
    const e = err as { message?: unknown };
    const message = typeof e?.message === "string" && e.message ? e.message : "Internal Server Error";
    console.error("[/api/search] error:", err);
    return res.status(status).json({
      error: message,
      message,
      status,
    });
  }
});

app.get("*", (_req: Request, res: Response) => {
  res.sendFile(path.join(process.cwd(), "public", "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`サーバー起動完了: http://0.0.0.0:${PORT}`);
});