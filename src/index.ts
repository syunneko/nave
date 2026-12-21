import express, { Request, Response } from "express";
import path from "path";
import {
  classifyElement,
  detectSpecialKind,
  MAX_SPOKEN_SPOTS,
  parseCategories,
  prioritizeSpots,
  selectSpokenSpots,
  SpotItem,
} from "./searchConfig";

type CharacterId = "koi" | "navi";

interface ChatTurn {
  role: "user" | "model";
  text: string;
}

const app = express();
const PORT = Number(process.env.PORT) || 3000;

const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || "").trim();
const GEMINI_MODEL = (process.env.GEMINI_MODEL || "gemini-2.5-flash").trim();

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

const placesCache = new Map<string, { expiresAt: number; spots: SpotItem[] }>();
const tileCache = new Map<string, { expiresAt: number; buf: Buffer }>();

app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(process.cwd(), "public")));

function normalizeCharacterId(input: unknown): CharacterId {
  return input === "navi" ? "navi" : "koi";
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

function buildOverpassQuery(lat: number, lon: number, radiusMeters: number): string {
  return `
[out:json][timeout:8];
(
  node["railway"="station"](around:${radiusMeters},${lat},${lon});
  node["highway"="bus_stop"](around:${radiusMeters},${lat},${lon});
  nwr["amenity"~"restaurant|cafe|fast_food|convenience|pharmacy|bank"](around:${radiusMeters},${lat},${lon});
  nwr["shop"](around:${radiusMeters},${lat},${lon});
);
out center 80;
`.trim();
}

async function fetchNearbySpots(lat: number, lon: number, radiusMeters = 900): Promise<SpotItem[]> {
  const cacheKey = `${lat.toFixed(3)},${lon.toFixed(3)},${radiusMeters}`;
  const cached = placesCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.spots;
  }

  const query = buildOverpassQuery(lat, lon, radiusMeters);
  const body = `data=${encodeURIComponent(query)}`;
  let lastError: unknown = null;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
          "User-Agent": "KoiNavi/1.0 (Render)",
        },
        body,
        signal: AbortSignal.timeout(6500),
      });

      if (!res.ok) {
        lastError = new Error(`Overpass ${endpoint} HTTP ${res.status}`);
        continue;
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
      const seen = new Set<string>();

      for (const el of data.elements ?? []) {
        const tags = el.tags ?? {};
        const info = classifyElement(tags);
        const name = (tags["name:ja"] || tags.name || "").trim();
        const spotLat = el.lat ?? el.center?.lat;
        const spotLon = el.lon ?? el.center?.lon;
        if (!info || !name || typeof spotLat !== "number" || typeof spotLon !== "number") continue;

        const dedupKey = `${info.category}:${name}:${spotLat.toFixed(4)},${spotLon.toFixed(4)}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);

        spots.push({
          id: String(el.id),
          name,
          category: info.category,
          categoryLabel: info.label,
          lat: spotLat,
          lon: spotLon,
          distanceMeters: calcDistanceMeters(lat, lon, spotLat, spotLon),
          isCafe: info.isCafe,
          isConvenience: info.isConvenience,
          isSupermarket: info.isSupermarket,
          isPharmacy: info.isPharmacy,
          isClothing: info.isClothing,
        });
      }

      spots.sort((a, b) => a.distanceMeters - b.distanceMeters);
      const sliced = spots.slice(0, 40);
      placesCache.set(cacheKey, { expiresAt: Date.now() + 5 * 60 * 1000, spots: sliced });
      return sliced;
    } catch (err) {
      lastError = err;
    }
  }

  if (cached) {
    return cached.spots;
  }
  throw lastError instanceof Error ? lastError : new Error("All Overpass mirrors failed");
}

function buildGeminiHeaders(apiKey: string): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "x-goog-api-key": apiKey.trim(),
  };
}

async function callGeminiDirect(
  message: string,
  history: ChatTurn[],
  coords: { lat: number; lon: number } | null,
  spokenSpots: SpotItem[],
  characterId: CharacterId
): Promise<string> {
  if (!GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not configured");
  }

  const personaLines =
    characterId === "navi"
      ? [
          "あなたは『Koi Navi』の案内キャラクター『案内ナビくん』じゃ。",
          "明るく親しみやすいナビゲート口調（「〜だよ」「〜だね」「〜しよう！」）で、短くテンポよく案内せよ。",
        ]
      : [
          "あなたは『Koi Navi』の威厳ある長老の錦鯉じゃ。",
          "語尾は「〜じゃ」「〜ぞ」「〜うむ」など落ち着いた長老口調にしつつ、簡潔で分かりやすく案内せよ。",
        ];

  const systemInstruction = [
    ...personaLines,
    "キャラとして説明・案内するお店や施設は、必ず2つまでに絞ること。",
    "距離は音声読み上げで誤読されないよう「約120メートル」のように表記し、「m」と略さないこと。",
    "渡された説明候補から質問に合うものを優先して教え、周辺候補が空の場合は無理に店名を捏造しないこと。",
  ].join("\n");

  const contextNote = coords
    ? `現在地: lat=${coords.lat}, lon=${coords.lon}\n説明候補（最大2件）: ${
        spokenSpots.length > 0
          ? spokenSpots
              .map((s) => `${s.name}(${s.categoryLabel}, 約${s.distanceMeters}メートル)`)
              .join(" / ")
          : "なし（今回の質問に合う候補なし、または未検索）"
      }`
    : "現在地: 未取得";

  const contents = [
    ...history.slice(-8).map((turn) => ({
      role: turn.role === "model" ? "model" : "user",
      parts: [{ text: turn.text }],
    })),
    {
      role: "user",
      parts: [{ text: `${contextNote}\n\n質問: ${message}` }],
    },
  ];

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    GEMINI_MODEL
  )}:generateContent`;

  const res = await fetch(url, {
    method: "POST",
    headers: buildGeminiHeaders(GEMINI_API_KEY),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemInstruction }] },
      contents,
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 320,
      },
    }),
    signal: AbortSignal.timeout(15000),
  });

  const rawText = await res.text();
  if (!res.ok) {
    throw new Error(`Gemini HTTP ${res.status}: ${rawText.slice(0, 400)}`);
  }

  const parsed = JSON.parse(rawText) as {
    candidates?: Array<{
      content?: { parts?: Array<{ text?: string }> };
    }>;
  };

  const reply = parsed.candidates?.[0]?.content?.parts
    ?.map((p) => p.text || "")
    .join("")
    .trim();

  if (!reply) {
    throw new Error("Gemini returned empty response");
  }
  return reply;
}

function buildFallbackReply(
  message: string,
  spokenSpots: SpotItem[],
  characterId: CharacterId,
  coords: { lat: number; lon: number } | null
): string {
  if (spokenSpots.length === 0) {
    if (!coords) {
      return characterId === "navi"
        ? "まだGPSで現在地を読み込めていないよ。位置情報を許可するか、右上の📍ボタンで取得してみてね。"
        : "うむ、まだGPSで現在地が読み込めておらぬぞ。位置情報を確かめるか、右上の📍を押してしばらく待ってくれ。";
    }
    const kind = detectSpecialKind(message);
    if (kind) {
      const labelMap = {
        cafe: "コーヒー屋やカフェ",
        convenience: "コンビニ",
        supermarket: "スーパー",
        pharmacy: "薬局やドラッグストア",
        clothing: "服屋やアパレル",
        udon: "うどん屋",
        soba: "そば屋",
        ramen: "ラーメン屋",
        burger: "ハンバーガー屋",
      } as const;
      const label = labelMap[kind];
      return characterId === "navi"
        ? `近くで${label}が見つからなかったよ。少し範囲を広げるか、別のジャンルも聞いてみてね。`
        : `うむ、このあたりでは${label}が見つからぬのう。別の条件でも尋ねてみるがよい。`;
    }
    return characterId === "navi"
      ? "まだ周辺を調べ切れていないみたいだよ。少し待つか、右上の📍ボタンで再検索してみてね。"
      : "うむ、まだ周辺を調べ切れておらぬようじゃ。少し待つか、右上の📍でもう一度調べてみてくれ。";
  }

  const summary = spokenSpots
    .slice(0, MAX_SPOKEN_SPOTS)
    .map((s) => `${s.name}（${s.categoryLabel}・約${s.distanceMeters}メートル）`)
    .join("、");

  return characterId === "navi"
    ? `近くのおすすめを2つ見つけたよ：${summary}。`
    : `うむ、話に合うところを2つ挙げるなら ${summary} じゃな。`;
}

app.get("/api/health", (_req: Request, res: Response) => {
  res.json({
    ok: true,
    model: GEMINI_MODEL,
    hasGeminiKey: Boolean(GEMINI_API_KEY),
    keyLength: GEMINI_API_KEY.length,
    startsWithAQ: GEMINI_API_KEY.startsWith("AQ."),
    authHeader: "x-goog-api-key",
    cacheEntries: placesCache.size,
    tileCacheEntries: tileCache.size,
  });
});

app.get("/api/places", async (req: Request, res: Response) => {
  const lat = Number(req.query.lat);
  const lon = Number(req.query.lon);
  const radius = Math.min(Math.max(Number(req.query.radius) || 900, 200), 3000);
  const categories = parseCategories(req.query.categories);

  if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
    return res.status(400).json({ error: "lat and lon are required" });
  }

  const radii = radius === 900 ? [900, 500] : [radius];
  for (const r of radii) {
    try {
      const all = await fetchNearbySpots(lat, lon, r);
      const spots =
        categories.length > 0 ? all.filter((s) => categories.includes(s.category)) : all;
      if (spots.length > 0 || r === radii[radii.length - 1]) {
        return res.json({ spots, radius: r, categories, degraded: false });
      }
    } catch (err) {
      console.warn(`[/api/places] radius=${r} failed:`, err);
    }
  }

  return res.json({
    spots: [],
    radius,
    categories,
    degraded: true,
    warning: "Overpass API temporarily unavailable",
  });
});

app.get("/api/route", async (req: Request, res: Response) => {
  const fromLat = Number(req.query.fromLat);
  const fromLon = Number(req.query.fromLon);
  const toLat = Number(req.query.toLat);
  const toLon = Number(req.query.toLon);

  if (
    !Number.isFinite(fromLat) ||
    !Number.isFinite(fromLon) ||
    !Number.isFinite(toLat) ||
    !Number.isFinite(toLon)
  ) {
    return res.status(400).json({ error: "fromLat, fromLon, toLat, toLon are required" });
  }

  try {
    const url =
      `https://router.project-osrm.org/route/v1/foot/` +
      `${fromLon},${fromLat};${toLon},${toLat}?overview=full&geometries=geojson`;
    const r = await fetch(url, { signal: AbortSignal.timeout(7000) });
    if (!r.ok) {
      return res.status(502).json({ error: `OSRM HTTP ${r.status}` });
    }
    const data = (await r.json()) as {
      routes?: Array<{
        distance: number;
        duration: number;
        geometry: { coordinates: Array<[number, number]> };
      }>;
    };
    const route = data.routes?.[0];
    if (!route) {
      return res.status(404).json({ error: "route not found" });
    }
    return res.json({
      distanceMeters: Math.round(route.distance),
      durationSeconds: Math.round(route.duration),
      coords: route.geometry.coordinates.map(([lon, lat]) => [lat, lon]),
    });
  } catch (err) {
    console.warn("[/api/route] failed:", err);
    return res.status(502).json({ error: "route service unavailable" });
  }
});

app.get("/api/tile/:z/:x/:y.png", async (req: Request, res: Response) => {
  const z = Number(req.params.z);
  const x = Number(req.params.x);
  const y = Number(req.params.y);

  if (
    !Number.isInteger(z) ||
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    z < 0 ||
    z > 19
  ) {
    return res.status(400).send("invalid tile");
  }

  const key = `${z}/${x}/${y}`;
  const cached = tileCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    res.setHeader("Content-Type", "image/png");
    res.setHeader("Cache-Control", "public, max-age=86400");
    return res.send(cached.buf);
  }

  const mirrors = [
    `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    `https://a.tile.openstreetmap.org/${z}/${x}/${y}.png`,
    `https://b.tile.openstreetmap.org/${z}/${x}/${y}.png`,
  ];

  for (const url of mirrors) {
    try {
      const r = await fetch(url, {
        headers: {
          "User-Agent": "KoiNavi/1.0 (Render)",
          Accept: "image/png,image/*;q=0.8,*/*;q=0.5",
        },
        signal: AbortSignal.timeout(6000),
      });
      if (!r.ok) continue;

      const arr = await r.arrayBuffer();
      const buf = Buffer.from(arr);
      if (buf.length < 200) continue;

      tileCache.set(key, { expiresAt: Date.now() + 24 * 60 * 60 * 1000, buf });
      if (tileCache.size > 300) {
        const oldestKey = tileCache.keys().next().value;
        if (oldestKey) tileCache.delete(oldestKey);
      }

      res.setHeader("Content-Type", "image/png");
      res.setHeader("Cache-Control", "public, max-age=86400");
      return res.send(buf);
    } catch {
      // 次ミラーへ
    }
  }

  return res.status(502).send("tile unavailable");
});

app.post("/api/chat", async (req: Request, res: Response) => {
  const body = (req.body || {}) as {
    message?: string;
    history?: ChatTurn[];
    coords?: { lat?: number; lon?: number } | null;
    categories?: unknown;
    spots?: SpotItem[];
    characterId?: unknown;
  };

  const message = String(body.message || "").trim();
  if (!message) {
    return res.status(400).json({ error: "message is required" });
  }

  const characterId = normalizeCharacterId(body.characterId);

  const coords =
    body.coords &&
    typeof body.coords.lat === "number" &&
    typeof body.coords.lon === "number" &&
    Number.isFinite(body.coords.lat) &&
    Number.isFinite(body.coords.lon)
      ? { lat: body.coords.lat, lon: body.coords.lon }
      : null;

  const requestedCategories = parseCategories(body.categories);
  let spots: SpotItem[] = Array.isArray(body.spots) ? body.spots : [];

  if (spots.length === 0 && coords && requestedCategories.length > 0) {
    try {
      const fetched = await fetchNearbySpots(coords.lat, coords.lon, 900);
      spots = fetched.filter((s) => requestedCategories.includes(s.category));
    } catch {
      spots = [];
    }
  }

  const orderedSpots = prioritizeSpots(message, spots);
  const spokenSpots = selectSpokenSpots(message, orderedSpots);

  try {
    const reply = await callGeminiDirect(
      message,
      Array.isArray(body.history) ? body.history : [],
      coords,
      spokenSpots,
      characterId
    );
    return res.json({
      source: "gemini",
      reply,
      spots: orderedSpots,
      spokenSpots,
    });
  } catch (err) {
    console.warn("[/api/chat] Gemini fallback:", err);
    return res.json({
      source: "fallback",
      reply: buildFallbackReply(message, spokenSpots, characterId, coords),
      spots: orderedSpots,
      spokenSpots,
    });
  }
});

app.get("*", (_req: Request, res: Response) => {
  res.sendFile(path.join(process.cwd(), "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(`Koi Navi listening on http://localhost:${PORT}`);
});