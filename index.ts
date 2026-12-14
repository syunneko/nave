import express, { Request, Response } from "express";
import fs from "fs";
import path from "path";
import { GoogleGenAI } from "@google/genai";

try {
  process.loadEnvFile?.(".env");
} catch {
  // .env が存在しない場合や環境変数直指定時は無視
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json());

const rootDir = process.cwd();
const publicDir = path.resolve(rootDir, "public");
const publicJsDir = path.join(publicDir, "js");

if (fs.existsSync(publicJsDir)) {
  app.use("/js", express.static(publicJsDir));
  app.use("/public/js", express.static(publicJsDir));
}
if (fs.existsSync(publicDir)) {
  app.use(express.static(publicDir));
}
app.use(express.static(rootDir));

function resolveIndexHtml(): string {
  const publicIndex = path.join(publicDir, "index.html");
  if (fs.existsSync(publicIndex)) {
    return publicIndex;
  }
  return path.join(rootDir, "index.html");
}

function getNormalizedApiKey(): string | undefined {
  const raw = process.env.GEMINI_API_KEY?.trim();
  if (!raw) return undefined;
  return raw.replace(/^["']|["']$/g, "").trim() || undefined;
}

function createGenAIClient(): GoogleGenAI | null {
  const apiKey = getNormalizedApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({ apiKey });
}

if (!getNormalizedApiKey()) {
  console.warn("警告: 環境変数 GEMINI_API_KEY が設定されていません。");
}

interface NearbySpot {
  id: string;
  name: string;
  category: string;
  line?: string;
  cuisine: string;
  openingHours: string;
  address: string;
  distanceMeters: number;
  lat: number;
  lon: number;
}

function calcDistanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

function buildCharacterInstruction(charId: string = "koi"): string {
  if (charId === "robo") {
    return [
      "あなたは明るくて親切な経路・周辺地図案内ロボット「ナビロボ」です。",
      "語尾は「〜だよ」「〜だね」「〜しよう！」など親しみやすく軽快にしてください。",
      "経路検索、料金案内、地図情報をもとにした近くの駅・食堂・おいしいお店・人気の服屋や買い物スポットの音声案内に対応してください。",
      "音声読み上げでも使われるため、記号・箇条書き・Markdown装飾は使わず、自然な話し言葉で200〜300文字程度に簡潔に答えてください。",
    ].join("\n");
  }

  if (charId === "ideal") {
    return [
      "あなたは丁寧で頼もしい未来型ナビゲーター「ミライナビ」です。",
      "語尾は「〜ですね」「〜しましょう」「〜がおすすめです」などスマートで親しみやすい口調にしてください。",
      "経路案内や料金だけでなく、地図情報をもとにした近くの駅・飲食店・ショップの案内も分かりやすく伝えてください。",
      "音声読み上げでも使われるため、記号・箇条書き・Markdown装飾は使わず、自然な話し言葉で200〜300文字程度に簡潔に答えてください。",
    ].join("\n");
  }

  return [
    "あなたは威厳がありつつ親切な鯉の長老キャラ「コイロボ」です。",
    "語尾は「〜じゃ」「〜であるぞ」「〜じゃな」「〜がよい」など落ち着いた長老口調にしてください。",
    "経路案内や料金だけでなく、地図情報をもとにした近くの駅・食堂・食事処・人気の服屋や買い物スポットの相談にも親身に答えてください。",
    "音声読み上げでも使われるため、記号・箇条書き・Markdown装飾は使わず、自然な話し言葉で200〜300文字程度に簡潔に答えてください。",
  ].join("\n");
}

app.post("/api/chat", async (req: Request, res: Response) => {
  try {
    const {
      message,
      history = [],
      charId = "koi",
      coords = null,
      intent = "general",
    } = req.body || {};

    if (!message || typeof message !== "string") {
      res.status(400).json({ error: "message is required" });
      return;
    }

    const ai = createGenAIClient();
    if (!ai) {
      console.error("[/api/chat] GEMINI_API_KEY is missing");
      res.status(500).json({
        error: "Failed to generate chat response",
        message: "GEMINI_API_KEY is missing",
        status: null,
      });
      return;
    }

    const contextNotes: string[] = [buildCharacterInstruction(charId)];

    if (coords && typeof coords.lat === "number" && typeof coords.lon === "number") {
      contextNotes.push(
        `ユーザーの現在地緯度経度は 緯度 ${coords.lat}, 経度 ${coords.lon} です。周辺スポットや移動案内ではこの位置を基準に考えてください。`
      );
    }

    if (intent === "spot_recommendation") {
      contextNotes.push(
        [
          "ユーザーは音声で現在地周辺の駅や各お店（食堂・飲食店・服屋・ショップなど）を探しています。",
          "プロンプト内の『地図検索結果』に複数カテゴリ（最寄り駅・飲食店・ショップなど）が含まれる場合は、それぞれのカテゴリから距離が近い代表的なものを1〜2件ずつバランスよく紹介し、距離（約〇〇メートル）や路線・ジャンル・営業時間なども自然に織り込んでください。",
          "最後に「気になる場所があればそこまでの行き方も案内しようか？」と一言添えてください。",
        ].join("\n")
      );
    }

    const formattedHistory = Array.isArray(history)
      ? history
          .filter((item: any) => item && typeof item.text === "string" && item.text.trim().length > 0)
          .slice(-10)
          .map((item: any) => ({
            role: item.role === "assistant" || item.role === "model" ? "model" : "user",
            parts: [{ text: item.text }],
          }))
      : [];

    const contents = [
      ...formattedHistory,
      {
        role: "user",
        parts: [{ text: message }],
      },
    ];

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents,
      config: {
        systemInstruction: contextNotes.join("\n"),
      },
    });

    const reply =
      response.text?.trim() ||
      (charId === "koi"
        ? "うむ、うまく聞き取れなかったようじゃ。もう一度話しかけるがよい。"
        : "ごめんね、うまく聞き取れなかったよ！もう一度話しかけてね。");

    res.json({ reply });
  } catch (err: any) {
    console.error("[/api/chat] error:", err);
    res.status(500).json({
      error: "Failed to generate chat response",
      message: err?.message || String(err),
      status: err?.status ?? err?.code ?? null,
    });
  }
});

app.post("/api/search", async (req: Request, res: Response) => {
  try {
    const {
      origin,
      destination,
      includeFlight = true,
      preference = "shortest",
      charId = "koi",
    } = req.body || {};

    if (!destination || typeof destination !== "string") {
      res.status(400).json({ error: "destination is required" });
      return;
    }

    const ai = createGenAIClient();
    if (!ai) {
      console.error("[/api/search] GEMINI_API_KEY is missing");
      res.status(500).json({
        error: "Failed to search route",
        message: "GEMINI_API_KEY is missing",
        status: null,
      });
      return;
    }

    const prompt = [
      buildCharacterInstruction(charId),
      "以下の条件で経路候補をJSON形式で出力してください。",
      `出発地: ${origin || "現在地周辺"}`,
      `目的地: ${destination}`,
      `飛行機利用: ${includeFlight ? "可" : "不可"}`,
      `優先条件: ${preference === "cheapest" ? "最安優先" : "最速優先"}`,
      '出力は必ず次のJSON形式のみ: {"summary":"...","candidates":[{"id":"r1","title":"...","durationMinutes":30,"fareYen":500,"modes":["train"],"steps":["..."]}]}',
    ].join("\n");

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
      },
    });

    const raw = response.text || "{}";
    const parsed = JSON.parse(raw);

    res.json({
      summary: parsed.summary || `${destination}への経路候補をまとめたぞ。`,
      candidates: Array.isArray(parsed.candidates) ? parsed.candidates : [],
    });
  } catch (err: any) {
    console.error("[/api/search] error:", err);
    res.status(500).json({
      error: "Failed to search route",
      message: err?.message || String(err),
      status: err?.status ?? err?.code ?? null,
    });
  }
});

app.get("/api/nearby", async (req: Request, res: Response) => {
  try {
    const lat = Number(req.query.lat);
    const lon = Number(req.query.lon);
    const kind = String(req.query.kind || "station");

    if (Number.isNaN(lat) || Number.isNaN(lon)) {
      res.status(400).json({ error: "lat and lon are required" });
      return;
    }

    if (kind === "station") {
      try {
        const hrUrl = `https://express.heartrails.com/api/json?method=getStations&x=${lon}&y=${lat}`;
        const hrRes = await fetch(hrUrl, { signal: AbortSignal.timeout(6000) });
        if (hrRes.ok) {
          const hrJson = await hrRes.json();
          const stations = hrJson?.response?.station || [];
          if (stations.length > 0) {
            const stationStops: NearbySpot[] = stations
              .slice(0, 6)
              .map((st: any, idx: number): NearbySpot => {
                const sLat = Number(st.y);
                const sLon = Number(st.x);
                const parsedDist = st.distance
                  ? Number(String(st.distance).replace(/[^0-9]/g, "")) || null
                  : null;
                const distanceMeters =
                  parsedDist ??
                  (!Number.isNaN(sLat) && !Number.isNaN(sLon)
                    ? calcDistanceMeters(lat, lon, sLat, sLon)
                    : 0);

                return {
                  id: `st_${idx}`,
                  name: `${st.name}駅`,
                  category: "station",
                  line: st.line || "",
                  cuisine: "",
                  openingHours: "",
                  address: st.prefecture || "",
                  distanceMeters,
                  lat: !Number.isNaN(sLat) ? sLat : lat,
                  lon: !Number.isNaN(sLon) ? sLon : lon,
                };
              })
              .sort((a: NearbySpot, b: NearbySpot) => a.distanceMeters - b.distanceMeters);

            res.json({ stops: stationStops });
            return;
          }
        }
      } catch (hrErr) {
        console.warn("[/api/nearby] heartrails fallback:", hrErr);
      }
    }

    const filterClause =
      kind === "food"
        ? [
            `node["amenity"~"restaurant|cafe|fast_food|izakaya|food_court"](around:1000,${lat},${lon});`,
            `way["amenity"~"restaurant|cafe|fast_food|izakaya|food_court"](around:1000,${lat},${lon});`,
          ].join("")
        : kind === "clothes"
          ? [
              `node["shop"~"clothes|fashion|boutique|second_hand|shoes|bag|department_store|mall"](around:1200,${lat},${lon});`,
              `way["shop"~"clothes|fashion|boutique|second_hand|shoes|bag|department_store|mall"](around:1200,${lat},${lon});`,
            ].join("")
          : `node["railway"~"station|halt"](around:1000,${lat},${lon});node["amenity"~"bus_station"](around:1000,${lat},${lon});`;

    const query = `[out:json][timeout:10];(${filterClause});out center 25;`;
    let overpassData: any = null;

    try {
      const overpassRes = await fetch("https://overpass-api.de/api/interpreter", {
        method: "POST",
        headers: { "Content-Type": "text/plain;charset=UTF-8" },
        body: query,
        signal: AbortSignal.timeout(8000),
      });
      if (overpassRes.ok) {
        overpassData = await overpassRes.json();
      }
    } catch (overpassErr) {
      console.warn("[/api/nearby] overpass fallback:", overpassErr);
    }

    if (!overpassData) {
      res.json({ stops: [] });
      return;
    }

    const elements = Array.isArray(overpassData.elements) ? overpassData.elements : [];

    const seenNames = new Set<string>();
    const stops: NearbySpot[] = elements
      .map((el: any, idx: number): NearbySpot | null => {
        const tags = el.tags || {};
        const name = String(tags.name || "").trim();
        if (!name || seenNames.has(name)) return null;
        seenNames.add(name);

        const eLat = typeof el.lat === "number" ? el.lat : el.center?.lat;
        const eLon = typeof el.lon === "number" ? el.lon : el.center?.lon;
        const targetLat = typeof eLat === "number" ? eLat : lat;
        const targetLon = typeof eLon === "number" ? eLon : lon;
        const distanceMeters = calcDistanceMeters(lat, lon, targetLat, targetLon);

        const address = [
          tags["addr:city"],
          tags["addr:suburb"],
          tags["addr:street"],
          tags["addr:housenumber"],
        ]
          .filter(Boolean)
          .join("");

        return {
          id: `spot_${el.id || idx}`,
          name,
          category: tags.shop || tags.amenity || tags.railway || kind,
          cuisine: tags.cuisine || "",
          openingHours: tags.opening_hours || "",
          address,
          distanceMeters,
          lat: targetLat,
          lon: targetLon,
        };
      })
      .filter((item: NearbySpot | null): item is NearbySpot => item !== null)
      .sort((a: NearbySpot, b: NearbySpot) => a.distanceMeters - b.distanceMeters)
      .slice(0, 8);

    res.json({ stops });
  } catch (err: any) {
    console.error("[/api/nearby] error:", err);
    res.status(500).json({
      error: "Failed to fetch nearby spots",
      message: err?.message || String(err),
    });
  }
});

app.get("*", (_req: Request, res: Response) => {
  res.sendFile(resolveIndexHtml());
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`サーバー起動完了: http://0.0.0.0:${PORT}`);
});