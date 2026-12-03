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
  walkMinutes: number;
  boardBufferMinutes: number;
  estimatedReachMinutes: number;
  estimatedArrivalTimeJst: string;
  upcomingDeparturesJst: string[];
  operator?: string | undefined;
}

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

function getNowJstMinutesOfDay(date = new Date()): {
  timeText: string;
  minutesOfDay: number;
} {
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  const minutesOfDay = hour * 60 + minute;

  return {
    timeText: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    minutesOfDay,
  };
}

function formatMinutesOfDayToTime(totalMinutes: number): string {
  const wrapped = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function estimateUpcomingDepartures(
  kind: "station" | "bus_stop",
  nowMinutesOfDay: number,
  reachMinutes: number
): string[] {
  const earliestBoardMinutes = nowMinutesOfDay + reachMinutes;
  const headway = kind === "station" ? 8 : 12;
  const firstDeparture = Math.ceil(earliestBoardMinutes / headway) * headway;

  return [
    formatMinutesOfDayToTime(firstDeparture),
    formatMinutesOfDayToTime(firstDeparture + headway),
    formatMinutesOfDayToTime(firstDeparture + headway * 2),
  ];
}

function enrichNearbyStop(
  base: {
    kind: "station" | "bus_stop";
    name: string;
    distanceMeters: number;
    operator?: string | undefined;
  },
  nowMinutesOfDay: number
): NearbyStop {
  const walkMinutes = Math.max(1, Math.ceil(base.distanceMeters / 75));
  const boardBufferMinutes = base.kind === "station" ? 3 : 2;
  const estimatedReachMinutes = walkMinutes + boardBufferMinutes;
  const estimatedArrivalTimeJst = formatMinutesOfDayToTime(
    nowMinutesOfDay + estimatedReachMinutes
  );
  const upcomingDeparturesJst = estimateUpcomingDepartures(
    base.kind,
    nowMinutesOfDay,
    estimatedReachMinutes
  );

  return {
    ...base,
    walkMinutes,
    boardBufferMinutes,
    estimatedReachMinutes,
    estimatedArrivalTimeJst,
    upcomingDeparturesJst,
  };
}

function normalizeMode(raw: unknown): RouteLeg["mode"] {
  if (raw === "flight" || raw === "train" || raw === "bus" || raw === "walk") {
    return raw;
  }
  return "train";
}

function sanitizeVaguePlaceName(
  rawName: string,
  nearestStationName?: string,
  nearestBusStopName?: string
): string {
  const cleaned = rawName.trim();
  if (/最寄り駅|最寄駅|近くの駅/.test(cleaned) && nearestStationName) {
    return nearestStationName;
  }
  if (/最寄りバス停|近くのバス停|周辺バス停/.test(cleaned) && nearestBusStopName) {
    return nearestBusStopName;
  }
  return cleaned;
}

function normalizeCandidate(
  raw: unknown,
  fallbackId: string,
  nearestStationName?: string,
  nearestBusStopName?: string
): RouteCandidate | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const rawLegs = Array.isArray(obj.legs) ? obj.legs : [];
  const legs: RouteLeg[] = rawLegs.map((item) => {
    const leg = (item && typeof item === "object"
      ? item
      : {}) as Record<string, unknown>;
    const rawBoard =
      typeof leg.boardAt === "string" && leg.boardAt ? leg.boardAt : "出発地点";
    const rawAlight =
      typeof leg.alightAt === "string" && leg.alightAt ? leg.alightAt : "到着地点";

    return {
      mode: normalizeMode(leg.mode),
      lineName:
        typeof leg.lineName === "string" && leg.lineName ? leg.lineName : "移動",
      durationMinutes:
        typeof leg.durationMinutes === "number" && Number.isFinite(leg.durationMinutes)
          ? leg.durationMinutes
          : 15,
      boardAt: sanitizeVaguePlaceName(
        rawBoard,
        nearestStationName,
        nearestBusStopName
      ),
      alightAt: sanitizeVaguePlaceName(
        rawAlight,
        nearestStationName,
        nearestBusStopName
      ),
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
): Promise<unknown | null> {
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
    return (await res.json()) as unknown;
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
): Promise<{
  currentTimeJst: string;
  stations: NearbyStop[];
  busStops: NearbyStop[];
}> {
  const { timeText, minutesOfDay } = getNowJstMinutesOfDay();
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
    if (
      attempt &&
      typeof attempt === "object" &&
      Array.isArray((attempt as { elements?: unknown }).elements)
    ) {
      rawData = attempt as {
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
    return { currentTimeJst: timeText, stations: [], busStops: [] };
  }

  const elements = Array.isArray(rawData.elements) ? rawData.elements : [];
  const stationMap = new Map<
    string,
    {
      kind: "station";
      name: string;
      distanceMeters: number;
      operator?: string | undefined;
    }
  >();
  const busMap = new Map<
    string,
    {
      kind: "bus_stop";
      name: string;
      distanceMeters: number;
      operator?: string | undefined;
    }
  >();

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
    .slice(0, 5)
    .map((s) => enrichNearbyStop(s, minutesOfDay));

  const busStops = [...busMap.values()]
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, 5)
    .map((b) => enrichNearbyStop(b, minutesOfDay));

  return { currentTimeJst: timeText, stations, busStops };
}

function guessConcreteStationFromOriginText(origin: string): {
  stationName: string;
  lineName: string;
  busStopName: string;
} {
  if (/六本松/.test(origin)) {
    return {
      stationName: "六本松駅",
      lineName: "福岡市地下鉄七隈線",
      busStopName: "六本松バス停",
    };
  }
  if (/別府/.test(origin)) {
    return {
      stationName: "別府駅",
      lineName: "福岡市地下鉄七隈線",
      busStopName: "別府駅前バス停",
    };
  }
  if (/桜坂/.test(origin)) {
    return {
      stationName: "桜坂駅",
      lineName: "福岡市地下鉄七隈線",
      busStopName: "桜坂バス停",
    };
  }
  if (/薬院/.test(origin)) {
    return {
      stationName: "薬院駅",
      lineName: "福岡市地下鉄七隈線・西鉄天神大牟田線",
      busStopName: "薬院駅前バス停",
    };
  }
  if (/天神/.test(origin)) {
    return {
      stationName: "天神駅",
      lineName: "福岡市地下鉄空港線",
      busStopName: "天神バスセンター前",
    };
  }
  if (/駅$/.test(origin)) {
    return {
      stationName: origin,
      lineName: "最寄り路線",
      busStopName: `${origin}前バス停`,
    };
  }
  return {
    stationName: `${origin}駅`,
    lineName: "対象エリアの鉄道路線",
    busStopName: `${origin}バス停`,
  };
}

function buildFallbackRoutes(
  origin: string,
  destination: string,
  includeFlight: boolean,
  preference: "shortest" | "cheapest",
  nearbyStops?: {
    currentTimeJst?: string;
    stations?: NearbyStop[];
    busStops?: NearbyStop[];
  } | null
): { candidates: RouteCandidate[]; bestRouteId: string } {
  const fromLabel = origin || "現在地";
  const toLabel = destination || "目的地";

  const topStation = nearbyStops?.stations?.[0];
  const topBus = nearbyStops?.busStops?.[0];
  const guessed = guessConcreteStationFromOriginText(fromLabel);

  const concreteStation = topStation?.name || guessed.stationName;
  const concreteWalkMin = topStation?.walkMinutes ?? 5;
  const concreteLine = topStation?.operator
    ? `${topStation.operator}（${concreteStation}発）`
    : guessed.lineName;
  const nextDepText =
    topStation?.upcomingDeparturesJst?.length
      ? `（次の発車目安: ${topStation.upcomingDeparturesJst.slice(0, 2).join(" / ")}）`
      : "";

  const concreteBusStop = topBus?.name || guessed.busStopName;
  const concreteBusWalkMin = topBus?.walkMinutes ?? 4;

  const mainRoute: RouteCandidate = {
    routeId: "A",
    summary: `${concreteStation}から${toLabel}への電車ルート`,
    durationMinutes: concreteWalkMin + 18,
    fareYen: 260,
    transfers: 0,
    legs: [
      {
        mode: "walk",
        lineName: "徒歩移動",
        durationMinutes: concreteWalkMin,
        boardAt: fromLabel,
        alightAt: concreteStation,
        note: `${concreteStation}の改札・ホームへ向かいます${nextDepText}。`,
      },
      {
        mode: "train",
        lineName: concreteLine,
        durationMinutes: 18,
        boardAt: concreteStation,
        alightAt: toLabel,
        note: `${toLabel}の到着ホームと出口案内を確認してください。`,
      },
    ],
  };

  const busAlt: RouteCandidate = {
    routeId: "B",
    summary: `${concreteBusStop}から${toLabel}への路線バスルート`,
    durationMinutes: concreteBusWalkMin + 26,
    fareYen: 260,
    transfers: 0,
    legs: [
      {
        mode: "walk",
        lineName: "徒歩移動",
        durationMinutes: concreteBusWalkMin,
        boardAt: fromLabel,
        alightAt: concreteBusStop,
        note: `${concreteBusStop}の乗り場へ向かいます。`,
      },
      {
        mode: "bus",
        lineName: "路線バス",
        durationMinutes: 26,
        boardAt: concreteBusStop,
        alightAt: toLabel,
        note: "行先表示を確認して乗車してください。",
      },
    ],
  };

  const flightAlt: RouteCandidate = {
    routeId: "B",
    summary: `${concreteStation}経由の空路ルート`,
    durationMinutes: 75,
    fareYen: 14800,
    transfers: 2,
    legs: [
      {
        mode: "train",
        lineName: concreteLine,
        durationMinutes: 25,
        boardAt: concreteStation,
        alightAt: "最寄り空港駅",
        note: undefined,
      },
      {
        mode: "flight",
        lineName: "国内線フライト",
        durationMinutes: 50,
        boardAt: "出発空港",
        alightAt: toLabel,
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
      currentTimeJst?: string;
      stations?: NearbyStop[];
      busStops?: NearbyStop[];
    } | null;
  };

  const cleanMessage = (message || "").trim();
  if (!cleanMessage) {
    res.status(400).json({ error: "メッセージが空です" });
    return;
  }

  const { timeText: nowJst } = getNowJstMinutesOfDay();
  const currentTimeLabel = nearbyStops?.currentTimeJst || nowJst;
  const destText = destinationHint.trim();
  const coordsText =
    Array.isArray(originCoords) && originCoords.length === 2
      ? `緯度 ${originCoords[0]}, 経度 ${originCoords[1]}`
      : "";

  const stationSummary = Array.isArray(nearbyStops?.stations)
    ? nearbyStops.stations
        .map(
          (s) =>
            `${s.name}（約${s.distanceMeters}m・徒歩約${s.walkMinutes}分・乗り場到達見込み${
              s.estimatedArrivalTimeJst
            }・間に合う発車目安 ${s.upcomingDeparturesJst.join(" / ")}${
              s.operator ? `・${s.operator}` : ""
            }）`
        )
        .join("、")
    : "";

  const busSummary = Array.isArray(nearbyStops?.busStops)
    ? nearbyStops.busStops
        .map(
          (b) =>
            `${b.name}（約${b.distanceMeters}m・徒歩約${b.walkMinutes}分・バス停着見込み${
              b.estimatedArrivalTimeJst
            }・間に合う発車目安 ${b.upcomingDeparturesJst.join(" / ")}${
              b.operator ? `・${b.operator}` : ""
            }）`
        )
        .join("、")
    : "";

  const fallbackReply =
    stationSummary || busSummary
      ? `ピピッ♪ いま（${currentTimeLabel}）から行ける近くの乗り場を調べたよロボ！${
          stationSummary ? `近くの駅：${stationSummary}。` : ""
        }${busSummary ? `近くのバス停：${busSummary}。` : ""}${
          destText
            ? `${destText}へ行くなら、この到着見込み時刻に合わせて乗れる電車・バスを確認しようね♪`
            : "行きたい方面を教えてくれれば、どの電車・バスに乗るとスムーズかも案内するよ♪"
        }`
      : destText
      ? `ピピッ♪ いま（${currentTimeLabel}）から${destText}へ向かうなら、具体的な駅名・バス停からの徒歩時間と発車時刻を確認して動くのがおすすめだロボ。`
      : `ピピッ♪ いま（${currentTimeLabel}）から近くの駅やバス停までの移動時間と、間に合う電車・バスの時刻を案内するよロボ。行きたい場所があれば教えてね♪`;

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
                `（現在時刻: ${currentTimeLabel}）`,
                coordsText ? `（測位座標: ${coordsText}）` : "",
                stationSummary ? `（GPS周辺駅と到着・発車目安: ${stationSummary}）` : "",
                busSummary ? `（GPS周辺バス停と到着・発車目安: ${busSummary}）` : "",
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
          "『最寄り駅』『近くの駅』のような抽象表現だけで終わらせず、必ず『六本松駅』『博多駅』のような実在する具体的な駅名・バス停名・路線名を挙げてください。",
          "現在時刻と各駅・バス停の『徒歩約〇分』『乗り場到達見込み〇〇:〇〇』『間に合う発車目安』が渡されている場合は、『現在地から駅までの時間』と『今（〇〇:〇〇）から間に合う電車の時刻目安』を必ず伝えてください。",
          activeRouteSummary ? `現在の案内状況：${activeRouteSummary}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        maxOutputTokens: 460,
        temperature: 0.35,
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
    originCoords = null,
    nearbyStops = null,
  } = (req.body || {}) as {
    origin?: string;
    destination?: string;
    includeFlight?: boolean;
    preference?: "shortest" | "cheapest";
    userNote?: string;
    originCoords?: [number, number] | null;
    nearbyStops?: {
      currentTimeJst?: string;
      stations?: NearbyStop[];
      busStops?: NearbyStop[];
    } | null;
  };

  const cleanDest = destination.trim();
  if (!cleanDest) {
    res.status(400).json({ error: "目的地を入力してください。" });
    return;
  }

  const cleanOrigin = origin.trim() || "現在地";
  const prefNormalized: "shortest" | "cheapest" =
    preference === "cheapest" ? "cheapest" : "shortest";

  let resolvedNearby = nearbyStops;
  if (
    (!resolvedNearby ||
      (!resolvedNearby.stations?.length && !resolvedNearby.busStops?.length)) &&
    Array.isArray(originCoords) &&
    originCoords.length === 2 &&
    typeof originCoords[0] === "number" &&
    typeof originCoords[1] === "number"
  ) {
    resolvedNearby = await fetchNearbyStopsFromOverpass(
      originCoords[0],
      originCoords[1],
      1200
    );
  }

  const { timeText: nowJst } = getNowJstMinutesOfDay();
  const currentTimeLabel = resolvedNearby?.currentTimeJst || nowJst;

  const nearestStationName =
    resolvedNearby?.stations?.[0]?.name ||
    guessConcreteStationFromOriginText(cleanOrigin).stationName;
  const nearestBusStopName =
    resolvedNearby?.busStops?.[0]?.name ||
    guessConcreteStationFromOriginText(cleanOrigin).busStopName;

  const fallback = buildFallbackRoutes(
    cleanOrigin,
    cleanDest,
    Boolean(includeFlight),
    prefNormalized,
    resolvedNearby
  );

  const effectiveApiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!effectiveApiKey) {
    res.json(fallback);
    return;
  }

  const stationContext = Array.isArray(resolvedNearby?.stations)
    ? resolvedNearby.stations
        .map(
          (s) =>
            `${s.name}（徒歩約${s.walkMinutes}分・距離${s.distanceMeters}m・着見込み${
              s.estimatedArrivalTimeJst
            }・発車目安${s.upcomingDeparturesJst.join("/")}）`
        )
        .join("、")
    : "";

  const busContext = Array.isArray(resolvedNearby?.busStops)
    ? resolvedNearby.busStops
        .map(
          (b) =>
            `${b.name}（徒歩約${b.walkMinutes}分・距離${b.distanceMeters}m・着見込み${
              b.estimatedArrivalTimeJst
            }・発車目安${b.upcomingDeparturesJst.join("/")}）`
        )
        .join("、")
    : "";

  try {
    const ai = new GoogleGenAI({ apiKey: effectiveApiKey });
    const prompt = [
      `現在時刻（JST）: ${currentTimeLabel}`,
      `出発地: ${cleanOrigin}`,
      Array.isArray(originCoords) && originCoords.length === 2
        ? `出発地GPS座標: 緯度${originCoords[0]}, 経度${originCoords[1]}`
        : "",
      stationContext ? `GPSから特定した周辺駅: ${stationContext}` : "",
      busContext ? `GPSから特定した周辺バス停: ${busContext}` : "",
      `目的地: ${cleanDest}`,
      `飛行機利用: ${includeFlight ? "許可" : "不可"}`,
      `優先条件: ${prefNormalized === "cheapest" ? "最安優先" : "最短時間優先"}`,
      userNote ? `要望・メモ: ${userNote}` : "",
      "日本の公共交通機関（電車・バス・徒歩・必要なら飛行機）を使った現実的な経路候補を1〜2件作成してください。",
      "【重要ルール】",
      "1. boardAt と alightAt には『〇〇の最寄り駅』『周辺バス停』のような曖昧な表現を絶対に書かず、必ず『六本松駅』『博多駅』『天神南駅』のような実在する具体的な駅名・バス停名を書くこと。",
      "2. 最初の徒歩区間（walk）がある場合は、出発地（住所または現在地）から具体的な駅名・バス停名までの徒歩分数と、現在時刻から間に合う発車時刻の目安を note に記載すること。",
      "3. 必ず以下のJSON形式のみを出力してください（Markdownのコードブロックは不要）：",
      '{"bestRouteId":"A","candidates":[{"routeId":"A","summary":"概要","durationMinutes":30,"fareYen":260,"transfers":0,"legs":[{"mode":"walk","lineName":"徒歩移動","durationMinutes":5,"boardAt":"出発地","alightAt":"六本松駅","note":"16:50発の電車に間に合います"},{"mode":"train","lineName":"福岡市地下鉄七隈線","durationMinutes":18,"boardAt":"六本松駅","alightAt":"博多駅","note":"補足"}]}]}',
      'mode は "flight" | "train" | "bus" | "walk" のいずれかにしてください。',
    ]
      .filter(Boolean)
      .join("\n");

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        temperature: 0.25,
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
        .map((c, idx) =>
          normalizeCandidate(
            c,
            idx === 0 ? "A" : "B",
            nearestStationName,
            nearestBusStopName
          )
        )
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