export type SpotCategory = "station" | "bus" | "food" | "shop" | "facility";

export interface SpotItem {
  id: string;
  name: string;
  category: SpotCategory;
  categoryLabel: string;
  lat: number;
  lon: number;
  distanceMeters: number;
  isCafe?: boolean;
}

export interface SearchRule {
  id: string;
  category: SpotCategory;
  label: string;
  messageTerms: string[];
  nameTerms?: string[];
  requireNameMatch?: boolean;
  requireCafe?: boolean;
}

export const MAX_SPOKEN_SPOTS = 2;

export const VALID_CATEGORIES = new Set<SpotCategory>([
  "station",
  "bus",
  "food",
  "shop",
  "facility",
]);

export const CAFE_KEYWORDS = [
  "コーヒー",
  "珈琲",
  "coffee",
  "cafe",
  "カフェ",
  "喫茶",
  "エスプレッソ",
  "焙煎",
  "ロースター",
  "roaster",
  "starbucks",
  "スターバックス",
  "タリーズ",
  "ドトール",
  "コメダ",
  "上島珈琲",
  "猿田彦",
  "ブルーボトル",
];

export const FOOD_KEYWORDS = [
  ...CAFE_KEYWORDS,
  "うどん",
  "udon",
  "そば",
  "蕎麦",
  "soba",
  "ハンバーガー",
  "バーガー",
  "burger",
  "ラーメン",
  "らーめん",
  "ramen",
  "寿司",
  "すし",
  "sushi",
  "焼肉",
  "やきにく",
  "yakiniku",
  "カレー",
  "curry",
  "パン",
  "ベーカリー",
  "bakery",
  "スイーツ",
  "ケーキ",
  "デザート",
  "甘味",
  "居酒屋",
  "飲み屋",
  "酒場",
  "弁当",
  "テイクアウト",
];

export const SEARCH_RULES: SearchRule[] = [
  {
    id: "cafe",
    category: "food",
    label: "カフェ・コーヒー",
    messageTerms: CAFE_KEYWORDS,
    nameTerms: CAFE_KEYWORDS,
    requireCafe: true,
  },
  {
    id: "station",
    category: "station",
    label: "駅",
    messageTerms: ["駅", "電車", "地下鉄", "station"],
  },
  {
    id: "bus",
    category: "bus",
    label: "バス停",
    messageTerms: ["バス", "bus"],
  },
  {
    id: "food",
    category: "food",
    label: "飲食",
    messageTerms: [
      ...FOOD_KEYWORDS,
      "焼肉",
      "飯",
      "食べ",
      "飲食",
      "ランチ",
      "モーニング",
      "ごはん",
      "飲",
    ],
  },
  {
    id: "shop",
    category: "shop",
    label: "買い物",
    messageTerms: ["服", "買", "店", "ショップ", "shop", "衣類"],
  },
  {
    id: "facility",
    category: "facility",
    label: "施設",
    messageTerms: ["コンビニ", "薬局", "銀行", "施設"],
  },
];

export function isCafeTagsOrName(
  name: string,
  tags?: Record<string, string>
): boolean {
  const amenity = String(tags?.amenity || "").toLowerCase();
  const cuisine = String(tags?.cuisine || "").toLowerCase();
  if (amenity === "cafe" || cuisine.includes("coffee")) {
    return true;
  }
  const lower = String(name || "").toLowerCase();
  return CAFE_KEYWORDS.some((k) => lower.includes(k.toLowerCase()));
}

export function classifyElement(
  tags: Record<string, string>
): { category: SpotCategory; label: string; isCafe: boolean } | null {
  const name = (tags["name:ja"] || tags.name || "").trim();
  if (!name) return null;

  const isCafe = isCafeTagsOrName(name, tags);

  if (tags.railway === "station" || tags.station === "subway") {
    return { category: "station", label: "駅", isCafe: false };
  }
  if (tags.highway === "bus_stop" || tags.public_transport === "stop_position") {
    return { category: "bus", label: "バス停", isCafe: false };
  }
  if (tags.amenity === "cafe" || isCafe) {
    return { category: "food", label: isCafe ? "カフェ" : "飲食", isCafe: true };
  }
  if (tags.amenity === "restaurant" || tags.amenity === "fast_food") {
    return { category: "food", label: "飲食", isCafe: false };
  }
  if (tags.shop) {
    return { category: "shop", label: "買い物", isCafe: false };
  }
  if (tags.amenity === "convenience" || tags.amenity === "pharmacy" || tags.amenity === "bank") {
    return { category: "facility", label: "施設", isCafe: false };
  }
  return null;
}

export function parseCategories(input: unknown): SpotCategory[] {
  const rawList = Array.isArray(input)
    ? input
    : typeof input === "string"
    ? input.split(",")
    : [];

  const result: SpotCategory[] = [];
  for (const item of rawList) {
    const cat = String(item || "").trim() as SpotCategory;
    if (VALID_CATEGORIES.has(cat) && !result.includes(cat)) {
      result.push(cat);
    }
  }
  return result;
}

export function isCafeQuery(message: string): boolean {
  const lower = String(message || "").toLowerCase();
  return CAFE_KEYWORDS.some((k) => lower.includes(k.toLowerCase()));
}

export function matchSearchRule(message: string): SearchRule | null {
  const lower = String(message || "").toLowerCase();
  for (const rule of SEARCH_RULES) {
    if (rule.messageTerms.some((term) => lower.includes(term.toLowerCase()))) {
      return rule;
    }
  }
  return null;
}

export function prioritizeSpots(message: string, spots: SpotItem[]): SpotItem[] {
  const lower = String(message || "").toLowerCase();
  if (spots.length === 0) return spots;

  if (isCafeQuery(lower)) {
    const cafes = spots.filter((s) => Boolean(s.isCafe) || isCafeTagsOrName(s.name));
    const others = spots.filter((s) => !(Boolean(s.isCafe) || isCafeTagsOrName(s.name)));
    return [...cafes, ...others];
  }

  const terms = FOOD_KEYWORDS.filter((k) => lower.includes(k.toLowerCase())).map((k) =>
    k.toLowerCase()
  );
  if (terms.length === 0) return spots;

  const matched: SpotItem[] = [];
  const rest: SpotItem[] = [];
  for (const spot of spots) {
    const nameLower = spot.name.toLowerCase();
    if (terms.some((t) => nameLower.includes(t))) {
      matched.push(spot);
    } else {
      rest.push(spot);
    }
  }
  return matched.length > 0 ? [...matched, ...rest] : spots;
}

export function selectSpokenSpots(message: string, spots: SpotItem[]): SpotItem[] {
  if (isCafeQuery(message)) {
    return spots
      .filter((s) => Boolean(s.isCafe) || isCafeTagsOrName(s.name))
      .slice(0, MAX_SPOKEN_SPOTS);
  }

  const rule = matchSearchRule(message);
  const filtered = rule ? spots.filter((s) => s.category === rule.category) : spots;
  const baseList = filtered.length > 0 ? filtered : spots;
  return prioritizeSpots(message, baseList).slice(0, MAX_SPOKEN_SPOTS);
}