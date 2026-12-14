function ensureOriginCoords() {
  return new Promise((resolve) => {
    if (originCoords && typeof originCoords.lat === "number" && typeof originCoords.lon === "number") {
      resolve(originCoords);
      return;
    }
    if (!navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        originCoords = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
        };
        resolve(originCoords);
      },
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 60000 }
    );
  });
}

function isSpotRecommendationQuery(text) {
  return /(駅|最寄り|近く|周辺|食堂|定食|レストラン|おいしい|美味しい|グルメ|ランチ|ディナー|カフェ|ラーメン|うどん|そば|居酒屋|ご飯|食事|食べるところ|服屋|洋服|古着|ブティック|アパレル|ファッション|雑貨|買い物|ショッピング|お店|店舗|スポット|おすすめ|人気|評価の高い)/.test(
    String(text || "")
  );
}

function detectSpotKinds(text) {
  const s = String(text || "");
  const kinds = [];

  if (/(駅|最寄り|交通|バス停)/.test(s)) {
    kinds.push("station");
  }
  if (/(食堂|定食|レストラン|おいしい|美味しい|グルメ|ランチ|ディナー|カフェ|ラーメン|うどん|そば|居酒屋|ご飯|食事|食べるところ)/.test(s)) {
    kinds.push("food");
  }
  if (/(服屋|洋服|古着|ブティック|アパレル|ファッション|雑貨|買い物|ショッピング)/.test(s)) {
    kinds.push("clothes");
  }

  if (kinds.length === 0 || /(各お店|いろいろ|全部|まとめて|周辺のお店|近くの店)/.test(s)) {
    return ["station", "food", "clothes"];
  }

  return kinds;
}

async function fetchNearbyStops(kind = "station") {
  const coords = await ensureOriginCoords();
  if (!coords) return [];

  try {
    const res = await fetch(
      `/api/nearby?lat=${encodeURIComponent(coords.lat)}&lon=${encodeURIComponent(coords.lon)}&kind=${encodeURIComponent(kind)}`
    );
    if (!res.ok) return [];
    const data = await res.json();
    const stops = Array.isArray(data.stops) ? data.stops : [];
    if (kind === "station") {
      cachedNearbyStops = stops;
    }
    return stops;
  } catch {
    return [];
  }
}

async function fetchNearbyAllCategories(kinds, coords) {
  if (!coords) return [];
  const labelMap = {
    station: "最寄り駅・交通",
    food: "近くの飲食店・食堂",
    clothes: "近くの服屋・ショップ",
  };

  return Promise.all(
    kinds.map(async (kind) => {
      const items = await fetchNearbyStops(kind);
      return {
        kind,
        label: labelMap[kind] || kind,
        items,
      };
    })
  );
}

function formatNearbySpotsForPrompt(spots) {
  return spots
    .slice(0, 5)
    .map((item) => {
      const details = [
        item.distanceMeters != null ? `約${item.distanceMeters}m` : "",
        item.line ? `路線:${item.line}` : "",
        item.cuisine ? `ジャンル:${item.cuisine}` : item.category ? `種別:${item.category}` : "",
        item.openingHours ? `営業時間:${item.openingHours}` : "",
        item.address ? `場所:${item.address}` : "",
      ].filter(Boolean);
      return `${item.name}（${details.join(" / ")}）`;
    })
    .join("、");
}

async function askCharacterChat(message, extra = {}) {
  const cleaned = String(message || "").trim();
  if (!cleaned) return "";

  const coords = extra.coords || (await ensureOriginCoords());
  let nearbyHint = "";

  if (extra.intent === "spot_recommendation") {
    if (coords) {
      const kinds = detectSpotKinds(cleaned);
      const grouped = await fetchNearbyAllCategories(kinds, coords);
      const sections = grouped
        .filter((g) => g.items.length > 0)
        .map((g) => `・${g.label}: ${formatNearbySpotsForPrompt(g.items)}`);

      if (sections.length > 0) {
        nearbyHint = `\n【地図検索結果（現在地から近い順）】\n${sections.join("\n")}`;
      } else {
        nearbyHint = `\n【地図検索結果】現在地（緯度${coords.lat.toFixed(4)}, 経度${coords.lon.toFixed(4)}）の周辺データでは該当件数が少なかったため、エリアの特徴を踏まえて案内してください。`;
      }
    } else {
      nearbyHint =
        "\n【位置情報】現在地が未許可のため取得できませんでした。位置情報の許可を促しつつ、一般的な案内を伝えてください。";
    }
  }

  const composedMessage = `${cleaned}${nearbyHint}`;
  chatHistory.push({ role: "user", text: cleaned });

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: composedMessage,
        history: chatHistory.slice(-10),
        charId: currentCharId,
        coords,
        intent: extra.intent || "general",
      }),
    });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const styledReply = toElderSpeechStyle(data.reply || "");
    chatHistory.push({ role: "assistant", text: styledReply });

    if ($("replyText")) $("replyText").textContent = styledReply;
    setCharacterState("speaking", styledReply);
    if (typeof speakText === "function") {
      speakText(styledReply);
    }
    return styledReply;
  } catch {
    const fallback = toElderSpeechStyle(
      "すまないが、うまく返答を用意できなかったぞ。少し時間を置いて試すがよい。"
    );
    setCharacterState("error", fallback);
    if (typeof speakText === "function") {
      speakText(fallback);
    }
    return fallback;
  }
}

function renderRouteCandidates(list) {
  const container = $("routeCards");
  if (!container) return;
  container.innerHTML = "";

  if (!Array.isArray(list) || list.length === 0) {
    container.innerHTML =
      '<div class="text-xs text-slate-500 p-3">経路候補が見つかりませんでした。</div>';
    return;
  }

  list.forEach((route, index) => {
    const id = route.id || `route_${index}`;
    if (index === 0) bestId = id;
    if (!selectedId) selectedId = id;

    const badges = (Array.isArray(route.modes) ? route.modes : ["train"])
      .map((m) => MODE_BADGE[m] || MODE_BADGE.train)
      .join(" ");

    const stepsHtml = Array.isArray(route.steps)
      ? `<ol class="mt-2 space-y-1 text-xs text-slate-600 list-decimal list-inside">${route.steps
          .map((s) => `<li>${s}</li>`)
          .join("")}</ol>`
      : "";

    const card = document.createElement("div");
    card.className =
      "p-3.5 rounded-2xl border border-slate-200 bg-white shadow-xs space-y-1.5";
    card.innerHTML = `
      <div class="flex items-center justify-between gap-2">
        <div class="font-extrabold text-sm text-slate-900">${route.title || `候補 ${index + 1}`}</div>
        <div class="text-xs font-bold text-indigo-700">${
          route.durationMinutes ? `${route.durationMinutes}分` : ""
        }${route.fareYen ? ` ／ ¥${Number(route.fareYen).toLocaleString()}` : ""}</div>
      </div>
      <div class="flex flex-wrap gap-1">${badges}</div>
      ${stepsHtml}
    `;
    container.appendChild(card);
  });
}

async function searchRoute({ origin = "", destination = "" } = {}) {
  const dest = String(destination || $("destInput")?.value || "").trim();
  const orig = String(origin || $("originInput")?.value || "").trim();

  if (!dest) {
    const msg = toElderSpeechStyle("行き先を教えてほしいぞ。");
    setCharacterState("idle", msg);
    return;
  }

  clearRouteState();
  const thinkingMsg = toElderSpeechStyle(`${dest}への経路を調べておるぞ…`);
  setCharacterState("thinking", thinkingMsg);

  try {
    const res = await fetch("/api/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        origin: orig,
        destination: dest,
        includeFlight: searchSettings.includeFlight,
        preference: searchSettings.preference,
        charId: currentCharId,
      }),
    });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    candidates = Array.isArray(data.candidates) ? data.candidates : [];
    renderRouteCandidates(candidates);

    const summary = toElderSpeechStyle(
      data.summary || `${dest}までの経路候補を表示したぞ。`
    );
    if ($("replyText")) $("replyText").textContent = summary;
    setCharacterState("happy", summary);
    if (typeof speakText === "function") {
      speakText(summary);
    }
  } catch {
    const errMsg = toElderSpeechStyle(
      "経路の検索中に問題が起きたようじゃ。もう一度試すがよい。"
    );
    setCharacterState("error", errMsg);
  }
}

async function handleUserUtterance(text) {
  const cleaned = String(text || "").trim();
  if (!cleaned) return;

  if (isSpotRecommendationQuery(cleaned)) {
    const waitMsg = toElderSpeechStyle("うむ、地図から近くの駅やお店を探しておるぞ…");
    setCharacterState("thinking", waitMsg);
    await askCharacterChat(cleaned, {
      coords: originCoords,
      intent: "spot_recommendation",
    });
    return;
  }

  const destMatch = cleaned.match(/(.+?)(?:まで|へ|に行きたい|に行こう|の経路|の行き方)/);
  if (
    destMatch &&
    destMatch[1] &&
    !/(駅|最寄り|近く|周辺|食堂|定食|おいしい|美味しい|グルメ|服屋|洋服|古着|アパレル|おすすめ|お店)/.test(
      destMatch[1]
    )
  ) {
    const candidateDest = destMatch[1].replace(/^(現在地から|ここから)/, "").trim();
    if (candidateDest) {
      await searchRoute({ destination: candidateDest });
      return;
    }
  }

  const thinkingMsg = toElderSpeechStyle("うむ、考えておるぞ…");
  setCharacterState("thinking", thinkingMsg);
  await askCharacterChat(cleaned, {
    coords: originCoords,
    intent: "general",
  });
}