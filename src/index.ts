import fs from "fs";
import path from "path";
import express, { Request, Response } from "express";

const envPath = path.join(process.cwd(), ".env");
if (fs.existsSync(envPath) && typeof process.loadEnvFile === "function") {
  process.loadEnvFile(envPath);
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";
const GEMINI_ENDPOINT = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(process.cwd(), "public")));

type SpotCategory = "station" | "bus_stop" | "clothes" | "yakiniku";

interface SpotItem {
  id: string;
  name: string;
  category: SpotCategory;
  categoryLabel: string;
  lat: number;
  lon: number;
  distanceMeters: number;
}

interface ChatHistoryItem {
  role?: string;
  text?: string;
  content?: string;
}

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

function calcDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function detectCategoriesFromMessage(message: string): SpotCategory[] {
  const text = message.toLowerCase();
  const categories: SpotCategory[] = [];
  if (/駅|電車|地下鉄|鉄道/.test(text)) categories.push("station");
  if (/バス|停留所|バス停/.test(text)) categories.push("bus_stop");
  if (/服|洋服|アパレル|ファッション|衣料/.test(text)) categories.push("clothes");
  if (/焼肉|焼き肉|肉|ホルモン/.test(text)) categories.push("yakiniku");
  return categories.length > 0 ? categories : ["station", "bus_stop", "clothes", "yakiniku"];
}

function buildOverpassQuery(lat: number, lon: number, radiusMeters: number): string {
  return `
[out:json][timeout:12];
(
  node["railway"="station"](around:${radiusMeters},${lat},${lon});
  node["highway"="bus_stop"](around:${radiusMeters},${lat},${lon});
  node["shop"="clothes"](around:${radiusMeters},${lat},${lon});
  way["shop"="clothes"](around:${radiusMeters},${lat},${lon});
  node["amenity"="restaurant"]["cuisine"~"yakiniku|bbq|barbecue",i](around:${radiusMeters},${lat},${lon});
  way["amenity"="restaurant"]["cuisine"~"yakiniku|bbq|barbecue",i](around:${radiusMeters},${lat},${lon});
);
out center 40;
`.trim();
}

function classifyElement(tags: Record<string, string>): { category: SpotCategory; label: string } | null {
  if (tags.railway === "station") return { category: "station", label: "駅" };
  if (tags.highway === "bus_stop") return { category: "bus_stop", label: "バス停" };
  if (tags.shop === "clothes") return { category: "clothes", label: "服屋" };
  if (tags.amenity === "restaurant" && /yakiniku|bbq|barbecue/i.test(tags.cuisine || "")) {
    return { category: "yakiniku", label: "焼肉屋" };
  }
  return null;
}

async function fetchNearbySpots(lat: number, lon: number, radiusMeters = 900): Promise<SpotItem[]> {
  const query = buildOverpassQuery(lat, lon, radiusMeters);
  const res = await fetch("https://overpass-api.de/api/interpreter", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body: `data=${encodeURIComponent(query)}`,
  });

  if (!res.ok) {
    throw new Error(`Overpass HTTP ${res.status}`);
  }

  const data = (await res.json()) as {
    elements?: Array<{
      id: number;
      lat?: number;
      lon?: number;
      center?: { lat: number; lon: number };
      tags?: Record<string, string>;
    }>;
  };

  const spots: SpotItem[] = [];
  for (const el of data.elements ?? []) {
    const tags = el.tags ?? {};
    const info = classifyElement(tags);
    const name = tags["name:ja"] || tags.name;
    const spotLat = el.lat ?? el.center?.lat;
    const spotLon = el.lon ?? el.center?.lon;
    if (!info || !name || typeof spotLat !== "number" || typeof spotLon !== "number") continue;

    spots.push({
      id: String(el.id),
      name,
      category: info.category,
      categoryLabel: info.label,
      lat: spotLat,
      lon: spotLon,
      distanceMeters: calcDistanceMeters(lat, lon, spotLat, spotLon),
    });
  }

  spots.sort((a, b) => a.distanceMeters - b.distanceMeters);
  return spots.slice(0, 32);
}

async function callGeminiDirect(params: {
  contents: Array<{ role: "user" | "model"; parts: Array<{ text: string }> }>;
  systemInstruction: string;
}): Promise<{ ok: boolean; status: number; text: string; rawError?: string }> {
  const apiKey = getGeminiApiKey();
  const mode = (process.env.GEMINI_AUTH_MODE || "auto").toLowerCase();

  const headersList: Array<Record<string, string>> =
    mode === "bearer"
      ? [{ "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` }]
      : mode === "header"
        ? [{ "Content-Type": "application/json", "x-goog-api-key": apiKey }]
        : [
            { "Content-Type": "application/json", "x-goog-api-key": apiKey },
            { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
          ];

  let lastStatus = 401;
  let lastRaw = "";

  for (const headers of headersList) {
    const res = await fetch(GEMINI_ENDPOINT, {
      method: "POST",
      headers,
      body: JSON.stringify({
        contents: params.contents,
        systemInstruction: { parts: [{ text: params.systemInstruction }] },
      }),
    });

    const rawText = await res.text();
    lastStatus = res.status;
    lastRaw = rawText;

    if (res.ok) {
      const parsed = JSON.parse(rawText) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = (parsed.candidates?.[0]?.content?.parts ?? [])
        .map((p) => p.text ?? "")
        .join("")
        .trim();
      return { ok: true, status: 200, text };
    }

    if (!rawText.includes("ACCESS_TOKEN_TYPE_UNSUPPORTED")) {
      break;
    }
  }

  return { ok: false, status: lastStatus, text: "", rawError: lastRaw };
}

function buildFallbackKoiReply(message: string, spots: SpotItem[]): string {
  const categories = detectCategoriesFromMessage(message);
  const filtered = spots.filter((s) => categories.includes(s.category)).slice(0, 6);

  if (filtered.length === 0) {
    return "うむ、Geminiの認証（AQキー）が401で弾かれておるが、現在地周辺の該当スポットは見つからなかったぞ。少し範囲を広げて再度申すがよい。";
  }

  const lines = filtered.map(
    (s) => `・[${s.categoryLabel}] ${s.name}（約${s.distanceMeters}m）`
  );
  return [
    "うむ、Gemini側が401で弾かれておるため、地図データから直接案内するぞ！",
    ...lines,
  ].join("\n");
}

app.get("/api/health", (_req: Request, res: Response) => {
  const rawKey = process.env.GEMINI_API_KEY ?? "";
  const key = normalizeApiKey(rawKey);
  res.json({
    ok: true,
    hasGeminiKey: Boolean(key),
    keyLength: key.length,
    keyPrefix: key ? key.slice(0, 4) : null,
    startsWithAQ: key.startsWith("AQ."),
    startsWithAIza: key.startsWith("AIza"),
    authMode: process.env.GEMINI_AUTH_MODE || "auto",
  });
});

app.get("/api/places", async (req: Request, res: Response) => {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  const radius = Math.min(Math.max(Number(req.query.radius) || 900, 200), 3000);

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return res.status(400).json({ error: "lat and lon are required" });
  }

  try {
    const spots = await fetchNearbySpots(lat, lon, radius);
    return res.json({ spots });
  } catch (err) {
    console.error("[/api/places]", err);
    return res.status(502).json({ error: "Failed to fetch nearby places" });
  }
});

app.post("/api/chat", async (req: Request, res: Response) => {
  const body = (req.body || {}) as {
    message?: unknown;
    history?: ChatHistoryItem[];
    coords?: { lat?: number; lon?: number } | null;
    spots?: SpotItem[];
  };

  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) {
    return res.status(400).json({ error: "message is required" });
  }

  let spots: SpotItem[] = Array.isArray(body.spots) ? body.spots : [];
  if (
    spots.length === 0 &&
    body.coords &&
    typeof body.coords.lat === "number" &&
    typeof body.coords.lon === "number"
  ) {
    try {
      spots = await fetchNearbySpots(body.coords.lat, body.coords.lon, 900);
    } catch {
      spots = [];
    }
  }

  const spotSummary =
    spots.length > 0
      ? spots
          .slice(0, 18)
          .map((s) => `${s.categoryLabel}:${s.name}(${s.distanceMeters}m)`)
          .join(", ")
      : "位置情報未取得";

  const history = Array.isArray(body.history)
    ? body.history
        .filter((h) => typeof (h.text ?? h.content) === "string")
        .slice(-8)
        .map((h) => ({
          role: (h.role === "model" ? "model" : "user") as "user" | "model",
          parts: [{ text: String(h.text ?? h.content) }],
        }))
    : [];

  const systemInstruction = [
    "あなたは威厳がありつつも親しみやすい赤黒の錦鯉キャラクターです。威勢よく短めに答えてください。",
    "ユーザーの現在地周辺の駅・バス停・服屋・焼肉屋を優先して案内してください。",
    `周辺データ: ${spotSummary}`,
  ].join("\n");

  try {
    const gem = await callGeminiDirect({
      contents: [...history, { role: "user", parts: [{ text: message }] }],
      systemInstruction,
    });

    if (gem.ok && gem.text) {
      return res.json({ reply: gem.text, source: "gemini", spots });
    }

    const fallbackReply = buildFallbackKoiReply(message, spots);
    return res.json({
      reply: fallbackReply,
      source: "fallback_overpass",
      geminiStatus: gem.status,
      geminiError: gem.rawError,
      spots,
    });
  } catch (err) {
    const fallbackReply = buildFallbackKoiReply(message, spots);
    return res.json({
      reply: fallbackReply,
      source: "fallback_error",
      error: err instanceof Error ? err.message : "Unknown error",
      spots,
    });
  }
});

app.get("*", (_req: Request, res: Response) => {
  res.sendFile(path.join(process.cwd(), "public", "index.html"));
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Koi Spot Guide running on http://0.0.0.0:${PORT}`);
});