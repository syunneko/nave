import "dotenv/config";
import path from "path";
import express, { Request, Response } from "express";
import { GoogleGenAI } from "@google/genai";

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

function extractStatusCode(err: any): number {
  if (typeof err?.status === "number" && err.status >= 400 && err.status < 600) {
    return err.status;
  }
  if (typeof err?.statusCode === "number" && err.statusCode >= 400 && err.statusCode < 600) {
    return err.statusCode;
  }
  return 500;
}

app.get("/api/health", (_req: Request, res: Response) => {
  const hasKey = Boolean((process.env.GEMINI_API_KEY || "").trim());
  return res.json({
    ok: true,
    hasGeminiKey: hasKey,
    keyPrefix: hasKey ? (process.env.GEMINI_API_KEY || "").trim().slice(0, 3) : null,
  });
});

app.post("/api/chat", async (req: Request, res: Response) => {
  try {
    const { message, history = [], systemInstruction } = req.body || {};

    if (!message || typeof message !== "string" || !message.trim()) {
      return res.status(400).json({
        error: "message is required",
        status: 400,
      });
    }

    const ai = getGeminiClient();

    const formattedHistory = Array.isArray(history)
      ? history
          .filter((item) => item && (typeof item.text === "string" || typeof item.content === "string"))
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

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents,
      config:
        typeof systemInstruction === "string" && systemInstruction.trim()
          ? { systemInstruction: systemInstruction.trim() }
          : undefined,
    });

    return res.json({
      reply: response.text ?? "",
      text: response.text ?? "",
    });
  } catch (err: any) {
    const status = extractStatusCode(err);
    const message = err?.message || "Internal Server Error";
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
    const { query, lat, lon, radius = 1000, type = "place" } = req.body || {};

    if (!query && (typeof lat !== "number" || typeof lon !== "number")) {
      return res.status(400).json({
        error: "query or coordinates (lat, lon) are required",
        status: 400,
      });
    }

    let stations: any[] = [];
    let places: any[] = [];

    if (typeof lat === "number" && typeof lon === "number") {
      try {
        const stationUrl = `https://express.heartrails.com/api/json?method=getStations&x=${encodeURIComponent(
          String(lon)
        )}&y=${encodeURIComponent(String(lat))}`;
        const stationResp = await fetch(stationUrl);
        if (stationResp.ok) {
          const stationData: any = await stationResp.json();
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
          const overpassData: any = await overpassResp.json();
          places = (overpassData?.elements ?? []).map((el: any) => ({
            id: el.id,
            name: el.tags?.name || el.tags?.["name:ja"] || el.tags?.["name:en"] || "名称不明",
            lat: el.lat,
            lon: el.lon,
            tags: el.tags || {},
          }));
        }
      } catch (overpassErr) {
        console.warn("[/api/search] Overpass warning:", overpassErr);
      }
    }

    const ai = getGeminiClient();
    const promptText = [
      query ? `検索クエリ: ${String(query)}` : "",
      typeof lat === "number" && typeof lon === "number" ? `座標: (${lat}, ${lon}), 半径: ${radius}m` : "",
      type ? `種別: ${String(type)}` : "",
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
  } catch (err: any) {
    const status = extractStatusCode(err);
    const message = err?.message || "Internal Server Error";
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

app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});