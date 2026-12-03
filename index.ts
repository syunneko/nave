import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

interface RouteLeg {
  mode: "flight" | "train" | "bus" | "walk";
  lineName: string;
  durationMinutes: number;
  boardAt: string;
  alightAt: string;
  note?: string | undefined;
}

interface RouteCandidate {
  routeId: string;
  summary: string;
  durationMinutes: number;
  fareYen: number;
  transfers: number;
  legs: RouteLeg[];
}

interface NearbyStop {
  kind: "station" | "bus_stop";
  name: string;
  distanceMeters: number;
  operator?: string | undefined;
}

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

function normalizeMode(raw: unknown): RouteLeg["mode"] {
  if (raw === "flight" || raw === "train" || raw === "bus" || raw === "walk") {
    return raw;
  }
  return "train";
}

function normalizeCandidate(raw: unknown, fallbackId: string): RouteCandidate | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const rawLegs = Array.isArray(obj.legs) ? obj.legs : [];
  const legs: RouteLeg[] = rawLegs.map((item) => {
    const leg = (item && typeof item === "object"
      ? item
      : {}) as Record<string, unknown>;
    return {
      mode: normalizeMode(leg.mode),
      lineName:
        typeof leg.lineName === "string" && leg.lineName ? leg.lineName : "移動",
      durationMinutes:
        typeof leg.durationMinutes === "number" && Number.isFinite(leg.durationMinutes)
          ? leg.durationMinutes
          : 15,
      boardAt: typeof leg.boardAt === "string" ? leg.boardAt : "出発地点",
      alightAt: typeof leg.alightAt === "string" ? leg.alightAt : "到着地点",
      note: typeof leg.note === "string" ? leg.note : undefined,
    };
  });

  return {
    routeId:
      typeof obj.routeId === "string" && obj.routeId ? obj.routeId : fallbackId,
    summary:
      typeof obj.summary === "string" && obj.summary ? obj.summary : "おすすめ経路",
    durationMinutes:
      typeof obj.durationMinutes === "number" && Number.isFinite(obj.durationMinutes)
        ? obj.durationMinutes
        : 30,
    fareYen:
      typeof obj.fareYen === "number" && Number.isFinite(obj.fareYen)
        ? obj.fareYen
        : 500,
    transfers:
      typeof obj.transfers === "number" && Number.isFinite(obj.transfers)
        ? obj.transfers
        : 1,
    legs,
  };
}

function calcDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

async function queryOverpassEndpoint(
  endpoint: string,
  query: string
): Promise<{ stations: NearbyStop[]; busStops: NearbyStop[] } | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });

    if (!res.ok) return null;
    return (await res.json()) as unknown as {
      elements?: Array<{
        lat?: number;
        lon?: number;
        center?: { lat?: number; lon?: number };
        tags?: Record<string, string>;
      }>;
    } as unknown as { stations: NearbyStop[]; busStops: NearbyStop[] };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchNearbyStopsFromOverpass(
  lat: number,
  lng: number,
  radiusMeters = 1200
): Promise<{ stations: NearbyStop[]; busStops: NearbyStop[] }> {
  const query = `
[out:json][timeout:8];
(
  nwr(around:${radiusMeters},${lat},${lng})["railway"~"station|halt|subway_entrance|tram_stop"];
  nwr(around:${radiusMeters},${lat},${lng})["highway"="bus_stop"];
  nwr(around:${radiusMeters},${lat},${lng})["public_transport"="platform"]["bus"="yes"];
);
out center tags;
`.trim();

  let rawData: {
    elements?: Array<{
      lat?: number;
      lon?: number;
      center?: { lat?: number; lon?: number };
      tags?: Record<string, string>;
    }>;
  } | null = null;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    const attempt = await queryOverpassEndpoint(endpoint, query);
    if (attempt && Array.isArray((attempt as { elements?: unknown }).elements)) {
      rawData = attempt as unknown as {
        elements?: Array<{
          lat?: number;
          lon?: number;
          center?: { lat?: number; lon?: number };
          tags?: Record<string, string>;
        }>;
      };
      break;
    }
  }

  if (!rawData) {
    return { stations: [], busStops: [] };
  }

  const elements = Array.isArray(rawData.elements) ? rawData.elements : [];
  const stationMap = new Map<string, NearbyStop>();
  const busMap = new Map<string, NearbyStop>();

  for (const el of elements) {
    const tags = el.tags || {};
    const name = (tags["name:ja"] || tags.name || "").trim();
    if (!name) continue;

    const elLat = typeof el.lat === "number" ? el.lat : el.center?.lat;
    const elLon = typeof el.lon === "number" ? el.lon : el.center?.lon;
    if (typeof elLat !== "number" || typeof elLon !== "number") continue;

    const distanceMeters = calcDistanceMeters(lat, lng, elLat, elLon);
    const operator = (tags.operator || tags.network || "").trim() || undefined;
    const isStation = Boolean(
      tags.railway &&
        /station|halt|subway_entrance|tram_stop/.test(tags.railway)
    );

    if (isStation) {
      const prev = stationMap.get(name);
      if (!prev || distanceMeters < prev.distanceMeters) {
        stationMap.set(name, {
          kind: "station",
          name,
          distanceMeters,
          operator,
        });
      }
    } else {
      const prev = busMap.get(name);
      if (!prev || distanceMeters < prev.distanceMeters) {
        busMap.set(name, {
          kind: "bus_stop",
          name,
          distanceMeters,
          operator,
        });
      }
    }
  }

  const stations = [...stationMap.values()]
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, 5);
  const busStops = [...busMap.values()]
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, 5);

  return { stations, busStops };
}

function buildFallbackRoutes(
  origin: string,
  destination: string,
  includeFlight: boolean,
  preference: "shortest" | "cheapest"
): { candidates: RouteCandidate[]; bestRouteId: string } {
  const fromLabel = origin || "現在地";
  const toLabel = destination || "目的地";

  const mainRoute: RouteCandidate = {
    routeId: "A",
    summary: `${fromLabel}から${toLabel}への電車・徒歩ルート`,
    durationMinutes: 42,
    fareYen: 580,
    transfers: 1,
    legs: [
      {
        mode: "walk",
        lineName: "徒歩移動",
        durationMinutes: 8,
        boardAt: fromLabel,
        alightAt: `${fromLabel}の最寄り駅`,
        note: "案内表示を確認しながら駅へ向かいます。",
      },
      {
        mode: "train",
        lineName: "主要路線（直通・乗換案内）",
        durationMinutes: 34,
        boardAt: `${fromLabel}の最寄り駅`,
        alightAt: toLabel,
        note: "到着ホームと出口番号を確認して進みます。",
      },
    ],
  };

  const busAlt: RouteCandidate = {
    routeId: "B",
    summary: `${fromLabel}から${toLabel}への路線バス活用ルート`,
    durationMinutes: 50,
    fareYen: 440,
    transfers: 1,
    legs: [
      {
        mode: "bus",
        lineName: "路線バス",
        durationMinutes: 38,
        boardAt: `${fromLabel}近くのバス停`,
        alightAt: `${toLabel}周辺バス停`,
        note: "道路混雑により所要時間が前後する場合があります。",
      },
      {
        mode: "walk",
        lineName: "徒歩移動",
        durationMinutes: 12,
        boardAt: `${toLabel}周辺バス停`,
        alightAt: toLabel,
        note: undefined,
      },
    ],
  };

  const flightAlt: RouteCandidate = {
    routeId: "B",
    summary: `${fromLabel}から${toLabel}への空路・空港連絡ルート`,
    durationMinutes: 75,
    fareYen: 14800,
    transfers: 2,
    legs: [
      {
        mode: "train",
        lineName: "空港アクセス線",
        durationMinutes: 25,
        boardAt: fromLabel,
        alightAt: "最寄り空港",
        note: undefined,
      },
      {
        mode: "flight",
        lineName: "国内線フライト",
        durationMinutes: 50,
        boardAt: "最寄り空港",
        alightAt: `${toLabel}の最寄り空港・駅`,
        note: "搭乗手続きの余裕時間をご確認ください。",
      },
    ],
  };

  const list: RouteCandidate[] = includeFlight
    ? [mainRoute, flightAlt]
    : [mainRoute, busAlt];

  const sorted = [...list].sort((a, b) =>
    preference === "cheapest"
      ? a.fareYen - b.fareYen
      : a.durationMinutes - b.durationMinutes
  );

  return {
    candidates: list,
    bestRouteId: sorted[0]?.routeId ?? "A",
  };
}

app.post("/api/nearby", async (req, res) => {
  const { lat, lng, radiusMeters = 1200 } = (req.body || {}) as {
    lat?: number;
    lng?: number;
    radiusMeters?: number;
  };

  if (
    typeof lat !== "number" ||
    typeof lng !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    res.status(400).json({ error: "有効な緯度・経度を指定してください。" });
    return;
  }

  const safeRadius =
    typeof radiusMeters === "number" && Number.isFinite(radiusMeters)
      ? Math.max(300, Math.min(3000, Math.round(radiusMeters)))
      : 1200;

  const result = await fetchNearbyStopsFromOverpass(lat, lng, safeRadius);
  res.json(result);
});

app.post("/api/chat", async (req, res) => {
  const {
    message,
    history = [],
    activeRouteSummary = "",
    originCoords = null,
    destinationHint = "",
    nearbyStops = null,
  } = (req.body || {}) as {
    message?: string;
    history?: Array<{ role: "user" | "assistant"; text: string }>;
    activeRouteSummary?: string;
    originCoords?: [number, number] | null;
    destinationHint?: string;
    nearbyStops?: {
      stations?: NearbyStop[];
      busStops?: NearbyStop[];
    } | null;
  };

  const cleanMessage = (message || "").trim();
  if (!cleanMessage) {
    res.status(400).json({ error: "メッセージが空です" });
    return;
  }

  const destText = destinationHint.trim();
  const coordsText =
    Array.isArray(originCoords) && originCoords.length === 2
      ? `緯度 ${originCoords[0]}, 経度 ${originCoords[1]}`
      : "";

  const stationSummary = Array.isArray(nearbyStops?.stations)
    ? nearbyStops.stations
        .map(
          (s) =>
            `${s.name}（約${s.distanceMeters}m${
              s.operator ? `・${s.operator}` : ""
            }）`
        )
        .join("、")
    : "";

  const busSummary = Array.isArray(nearbyStops?.busStops)
    ? nearbyStops.busStops
        .map(
          (b) =>
            `${b.name}（約${b.distanceMeters}m${
              b.operator ? `・${b.operator}` : ""
            }）`
        )
        .join("、")
    : "";

  const fallbackReply =
    stationSummary || busSummary
      ? `ピピッ♪ GPSから近くの乗り場を調べたよロボ！${
          stationSummary ? `近くの駅：${stationSummary}。` : ""
        }${busSummary ? `近くのバス停：${busSummary}。` : ""}${
          destText
            ? `${destText}へ行くなら、この近くの駅やバス停から乗れる路線を確認しようね♪`
            : "行きたい場所を教えてくれれば、乗れるバスや電車も案内するよ♪"
        }`
      : destText
      ? `ピピッ♪ 近くの駅やバス停を確認して、${destText}へ向かう電車やバスの候補を調べたよロボ。出発地の最寄り駅・バス停から路線を確認して、案内画面で詳しく検索するのもおすすめだよ♪`
      : "ピピッ♪ 近くの駅やバス停を探すときは、現在地や周辺エリアから最寄りの駅・バス停を確認して、行きたい場所への電車やバスを案内するよロボ。行きたい場所があれば教えてね♪";

  const effectiveApiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!effectiveApiKey) {
    res.json({ reply: fallbackReply });
    return;
  }

  try {
    const ai = new GoogleGenAI({ apiKey: effectiveApiKey });
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        ...(Array.isArray(history) ? history.slice(-8) : []).map((turn) => ({
          role:
            turn.role === "assistant" ? ("model" as const) : ("user" as const),
          parts: [{ text: turn.text }],
        })),
        {
          role: "user" as const,
          parts: [
            {
              text: [
                cleanMessage,
                coordsText ? `（測位座標: ${coordsText}）` : "",
                stationSummary ? `（GPS周辺駅: ${stationSummary}）` : "",
                busSummary ? `（GPS周辺バス停: ${busSummary}）` : "",
                destText ? `（行きたい場所・目的地候補: ${destText}）` : "",
              ]
                .filter(Boolean)
                .join(" "),
            },
          ],
        },
      ],
      config: {
        systemInstruction: [
          "あなたは明るく親しみやすい案内ロボット『ナビロボ』です。",
          "語尾は『〜だロボ』『〜だよ』『〜ね♪』などを自然に使い、音声読み上げでも聞き取りやすい日本語で返答してください。",
          "GPS周辺駅・GPS周辺バス停のデータが渡されている場合は、具体的な駅名・バス停名と距離（約〇m）を優先して伝えてください。",
          "駅・バス停リストが空でも現在地住所や座標・出発地がある場合は、その周辺にある代表的な駅・バス停や路線の目安を案内してください。",
          "行きたい場所（目的地候補）が指定されている場合は、その近くの駅・バス停から乗れる電車・バスの路線や乗り継ぎの考え方・目安時間を案内してください。目的地がまだ決まっていない場合は『どこに行きたいか教えてね♪』と促してください。",
          activeRouteSummary ? `現在の案内状況：${activeRouteSummary}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        maxOutputTokens: 420,
        temperature: 0.4,
      },
    });

    const reply = (response.text || "").trim() || fallbackReply;
    res.json({ reply });
  } catch (err) {
    console.warn("チャットフォールバック:", err);
    res.json({ reply: fallbackReply });
  }
});

app.post("/api/search", async (req, res) => {
  const {
    origin = "",
    destination = "",
    includeFlight = true,
    preference = "shortest",
    userNote = "",
  } = (req.body || {}) as {
    origin?: string;
    destination?: string;
    includeFlight?: boolean;
    preference?: "shortest" | "cheapest";
    userNote?: string;
    originCoords?: [number, number] | null;
  };

  const cleanDest = destination.trim();
  if (!cleanDest) {
    res.status(400).json({ error: "目的地を入力してください。" });
    return;
  }

  const cleanOrigin = origin.trim() || "現在地";
  const prefNormalized: "shortest" | "cheapest" =
    preference === "cheapest" ? "cheapest" : "shortest";
  const fallback = buildFallbackRoutes(
    cleanOrigin,
    cleanDest,
    Boolean(includeFlight),
    prefNormalized
  );

  const effectiveApiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!effectiveApiKey) {
    res.json(fallback);
    return;
  }

  try {
    const ai = new GoogleGenAI({ apiKey: effectiveApiKey });
    const prompt = [
      `出発地: ${cleanOrigin}`,
      `目的地: ${cleanDest}`,
      `飛行機利用: ${includeFlight ? "許可" : "不可"}`,
      `優先条件: ${prefNormalized === "cheapest" ? "最安優先" : "最短時間優先"}`,
      userNote ? `要望・メモ: ${userNote}` : "",
      "日本の公共交通機関（電車・バス・徒歩・必要なら飛行機）を使った現実的な経路候補を1〜2件作成してください。",
      "必ず以下のJSON形式のみを出力してください（Markdownのコードブロックは不要）：",
      '{"bestRouteId":"A","candidates":[{"routeId":"A","summary":"概要","durationMinutes":30,"fareYen":500,"transfers":1,"legs":[{"mode":"train","lineName":"路線名","durationMinutes":30,"boardAt":"乗車地","alightAt":"降車地","note":"補足"}]}]}',
      'mode は "flight" | "train" | "bus" | "walk" のいずれかにしてください。',
    ]
      .filter(Boolean)
      .join("\n");

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        temperature: 0.3,
        maxOutputTokens: 1200,
      },
    });

    const rawText = (response.text || "").trim();
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    const parsed = jsonMatch
      ? (JSON.parse(jsonMatch[0]) as Record<string, unknown>)
      : null;

    if (parsed && Array.isArray(parsed.candidates) && parsed.candidates.length > 0) {
      const normalized = parsed.candidates
        .map((c, idx) => normalizeCandidate(c, idx === 0 ? "A" : "B"))
        .filter((c): c is RouteCandidate => c !== null);

      const firstCandidate = normalized[0];
      if (firstCandidate) {
        const bestRouteId =
          typeof parsed.bestRouteId === "string" && parsed.bestRouteId
            ? parsed.bestRouteId
            : firstCandidate.routeId;

        res.json({
          candidates: normalized,
          bestRouteId,
        });
        return;
      }
    }

    res.json(fallback);
  } catch (err) {
    console.warn("経路検索フォールバック:", err);
    res.json(fallback);
  }
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`サーバー起動完了: http://0.0.0.0:${PORT}`);
});