(function () {
  const state = window.KoiState;
  const search = window.KoiSearch || {};
  const $ = (id) => document.getElementById(id);

  const MAX_SPOKEN_SPOTS = 2;
  const MAX_PANEL_SPOTS = 25;
  const MAX_SPOT_RETRIES = 5;
  const SPOT_RETRY_DELAY_MS = 1200;

  function getCharacterProfile() {
    const profiles = window.KoiCharacters || {};
    return (
      profiles[state.characterId] ||
      profiles.koi || {
        id: "koi",
        name: "長老・錦鯉",
        sheetSrc: "./assets/KoiAI.png",
        fallbackSheetSrc: "./assets/KoiAI.png",
        cols: 8,
        rows: 4,
        transparentBlack: true,
        scaleRatio: 0.94,
        animations: null,
        pitch: 0.85,
        rate: 0.98,
        greeting: "うむ、よく来たな。",
        placeholder: "話しかけてみよ",
      }
    );
  }

  const initialProfile = getCharacterProfile();

  const sprite = new window.KoiSprite("koiCanvas", {
    sheetSrc: initialProfile.sheetSrc,
    cols: initialProfile.cols,
    rows: initialProfile.rows,
    transparentBlack: initialProfile.transparentBlack,
    scaleRatio: initialProfile.scaleRatio,
    animations: initialProfile.animations,
    onStatus: (msg) => {
      const badge = $("statusBadge");
      if (badge && msg.includes("失敗")) {
        badge.textContent = msg;
      }
    },
  });

  let recognition = null;
  let activeUtterance = null;
  let voiceStartTimer = null;
  let excitedTimer = null;
  let speakTimer = null;
  let speakGuardTimer = null;
  let speakRetryTimer = null;
  let audioUnlocked = false;
  let locateInFlight = null;
  let refreshInFlight = null;

  let speechSeq = 0;
  let lastSpokenText = "";
  let lastSpokenAt = 0;
  let lastQueryText = "";
  let lastQueryAt = 0;
  let askingInFlight = false;

  const TILE_TEMPLATES = ["/api/tile/{z}/{x}/{y}.png"];
  const tileImageCache = new Map();

  function isIOSWebKit() {
    const ua = navigator.userAgent || "";
    return /iP(hone|ad|od)/i.test(ua) && /WebKit/i.test(ua);
  }

  function isMobileDevice() {
    const ua = navigator.userAgent || "";
    return /Android|iP(hone|ad|od)|Mobile/i.test(ua);
  }

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function clearExcitedTimer() {
    if (excitedTimer) {
      clearTimeout(excitedTimer);
      excitedTimer = null;
    }
  }

  function clearSpeakTimer() {
    if (speakTimer) {
      clearTimeout(speakTimer);
      speakTimer = null;
    }
  }

  function clearSpeakRetryTimer() {
    if (speakRetryTimer) {
      clearTimeout(speakRetryTimer);
      speakRetryTimer = null;
    }
  }

  function clearSpeakGuardTimer() {
    if (speakGuardTimer) {
      clearTimeout(speakGuardTimer);
      speakGuardTimer = null;
    }
  }

  function clearVoiceStartTimer() {
    if (voiceStartTimer) {
      clearTimeout(voiceStartTimer);
      voiceStartTimer = null;
    }
  }

  function unlockSpeech(force = false) {
    if (!("speechSynthesis" in window)) return;
    try {
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
      if (!audioUnlocked || force) {
        const u = new SpeechSynthesisUtterance(" ");
        u.lang = "ja-JP";
        u.volume = 0.01;
        window.speechSynthesis.speak(u);
        audioUnlocked = true;
      }
    } catch {
      // ignore
    }
  }

  function setMicListening(listening) {
    const micBtn = $("micBtn");
    const badge = $("statusBadge");
    state.isListening = listening;

    if (micBtn) {
      micBtn.textContent = listening ? "■ 聞き取り中（押して停止）" : "🎙️ 押して話しかける";
      micBtn.classList.toggle("is-listening", listening);
    }
    if (badge && listening) {
      badge.textContent = "聞き取り中…話しかけてください";
    }
  }

  function closeSpotsDrawer() {
    $("spotsPanel")?.classList.remove("is-open");
    $("spotsBackdrop")?.classList.remove("is-open");
  }

  function openSpotsDrawer() {
    $("spotsPanel")?.classList.add("is-open");
    $("spotsBackdrop")?.classList.add("is-open");
  }

  function closeMapModal() {
    $("mapPanel")?.classList.remove("is-open");
    $("mapBackdrop")?.classList.remove("is-open");
  }

  function openSettingsModal() {
    $("settingsPanel")?.classList.add("is-open");
    $("settingsBackdrop")?.classList.add("is-open");
  }

  function closeSettingsModal() {
    $("settingsPanel")?.classList.remove("is-open");
    $("settingsBackdrop")?.classList.remove("is-open");
  }

  function applyCharacterUI(announce = false) {
    const profile = getCharacterProfile();
    const nameTag = document.querySelector(".koi-name-tag");
    if (nameTag) nameTag.textContent = profile.name;
    if ($("userBubble")) $("userBubble").textContent = profile.placeholder;
    if ($("koiReply") && announce) $("koiReply").textContent = profile.greeting;

    document.querySelectorAll(".char-card").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.char === profile.id);
    });

    const applySheet = (src) => {
      sprite.setSheet({
        sheetSrc: src,
        cols: profile.cols,
        rows: profile.rows,
        transparentBlack: profile.transparentBlack,
        scaleRatio: profile.scaleRatio,
        animations: profile.animations,
      });
    };

    const probe = new Image();
    probe.onload = () => applySheet(profile.sheetSrc);
    probe.onerror = () => {
      console.warn("[KoiNavi] sheet load failed:", profile.sheetSrc);
      const badge = $("statusBadge");
      if (badge) badge.textContent = `画像読込失敗: ${profile.sheetSrc}`;
      applySheet(profile.fallbackSheetSrc || "./assets/KoiAI.png");
    };
    probe.src = profile.sheetSrc;

    if (announce) {
      speak(profile.greeting, { cancelPrevious: true, dedupMs: 1000 });
    }
  }

  function setCharacter(characterId) {
    const profiles = window.KoiCharacters || {};
    if (!profiles[characterId]) return;
    state.characterId = characterId;
    try {
      const key = window.KoiCharacterStorageKey || "koinavi_character_v1";
      sessionStorage.setItem(key, characterId);
      localStorage.setItem(key, characterId);
    } catch {
      // ignore
    }
    applyCharacterUI(true);
  }

  function detectGoIntent(message) {
    const m = String(message || "").toLowerCase();
    return (
      m.includes("行きたい") ||
      m.includes("向かう") ||
      m.includes("案内") ||
      m.includes("ルート") ||
      m.includes("そこへ") ||
      m.includes("そこまで")
    );
  }

  function renderSpots() {
    const list = $("spotsList");
    if (!list) return;

    const source =
      Array.isArray(state.allSpots) && state.allSpots.length > 0
        ? state.allSpots
        : state.spots || [];

    const items = (
      state.activeCategory === "all"
        ? source
        : source.filter((s) => s.category === state.activeCategory)
    ).slice(0, MAX_PANEL_SPOTS);

    if (items.length === 0) {
      list.innerHTML = `<li class="spot-item"><span class="spot-meta">まだ検索されていません（話しかけるか📍で取得）</span></li>`;
      return;
    }

    list.innerHTML = items
      .map(
        (s) => `
        <li class="spot-item">
          <div><strong>${escapeHtml(s.name)}</strong> <span class="spot-meta">(${escapeHtml(s.categoryLabel)})</span></div>
          <span class="spot-meta">約${Number(s.distanceMeters) || 0}m</span>
        </li>`
      )
      .join("");
  }

  function storeSpots(fetched, { replaceAll = false } = {}) {
    if (!Array.isArray(fetched) || fetched.length === 0) return;

    const base = replaceAll ? [] : Array.isArray(state.allSpots) ? state.allSpots : [];
    const map = new Map();
    for (const item of [...base, ...fetched]) {
      if (!item) continue;
      const key = item.id ? `${item.category}:${item.id}` : `${item.category}:${item.name}`;
      map.set(key, item);
    }

    const merged = Array.from(map.values()).sort(
      (a, b) => (Number(a.distanceMeters) || 0) - (Number(b.distanceMeters) || 0)
    );
    state.allSpots = merged;
    state.spots = merged;
    renderSpots();
  }

  function formatSpeechText(text) {
    return String(text || "")
      .replace(/[・[\]]/g, " ")
      .replace(/(\d+(?:\.\d+)?)\s*km\b/gi, "$1キロメートル")
      .replace(/(\d+)\s*m(?=(?:[、。）」』\s]|$))/gi, "$1メートル")
      .replace(/\s+/g, " ")
      .trim();
  }

  function stopSpeech() {
    clearSpeakTimer();
    clearSpeakRetryTimer();
    clearSpeakGuardTimer();
    speechSeq += 1;
    state.isSpeaking = false;
    activeUtterance = null;
    if ("speechSynthesis" in window) {
      try {
        if (!isMobileDevice() && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
          window.speechSynthesis.cancel();
        }
      } catch {
        // ignore
      }
    }
  }

  function pickJapaneseVoice() {
    if (!("speechSynthesis" in window)) return null;
    try {
      const voices = window.speechSynthesis.getVoices() || [];
      return (
        voices.find((v) => /ja(-|_)?JP/i.test(v.lang) && /kyoko|hattori|siri|google/i.test(v.name)) ||
        voices.find((v) => /ja(-|_)?JP/i.test(v.lang)) ||
        null
      );
    } catch {
      return null;
    }
  }

  function speak(text, options = {}) {
    const cancelPrevious = options.cancelPrevious !== false;
    const dedupMs = typeof options.dedupMs === "number" ? options.dedupMs : 3500;
    const onDone = typeof options.onDone === "function" ? options.onDone : null;

    const cleaned = formatSpeechText(text);
    if (!cleaned) {
      sprite.setMode("idle");
      if (onDone) onDone();
      return;
    }

    if (!state.autoSpeak || !("speechSynthesis" in window)) {
      if (!state.isSpeaking) sprite.setMode("idle");
      if (onDone) onDone();
      return;
    }

    const now = Date.now();
    if (cleaned === lastSpokenText && now - lastSpokenAt < dedupMs) {
      if (onDone) onDone();
      return;
    }

    clearSpeakTimer();
    clearSpeakRetryTimer();
    clearSpeakGuardTimer();
    const mySeq = ++speechSeq;
    lastSpokenText = cleaned;
    lastSpokenAt = now;
    const profile = getCharacterProfile();
    const mobile = isMobileDevice();

    const finishSpeak = () => {
      if (mySeq !== speechSeq) return;
      clearSpeakRetryTimer();
      clearSpeakGuardTimer();
      state.isSpeaking = false;
      activeUtterance = null;
      sprite.setMode("idle");
      if (onDone) onDone();
    };

    const enqueueUtterance = (isRetry = false) => {
      if (mySeq !== speechSeq) return;
      try {
        if (window.speechSynthesis.paused) {
          window.speechSynthesis.resume();
        }
        const utter = new SpeechSynthesisUtterance(cleaned);
        utter.lang = "ja-JP";
        const voice = pickJapaneseVoice();
        if (voice) utter.voice = voice;
        utter.pitch = profile.pitch;
        utter.rate = profile.rate;

        let started = false;
        utter.onstart = () => {
          if (mySeq !== speechSeq) return;
          started = true;
          clearSpeakRetryTimer();
          clearExcitedTimer();
          state.isSpeaking = true;
          sprite.setMode("speaking");
        };
        utter.onend = finishSpeak;
        utter.onerror = () => {
          if (!mobile || isRetry) finishSpeak();
        };

        activeUtterance = utter;
        window.speechSynthesis.speak(utter);

        // スマホでonstartが落ちる場合に一度だけresume＋再投入で救済
        if (mobile && !isRetry) {
          speakRetryTimer = setTimeout(() => {
            if (mySeq !== speechSeq || started) return;
            try {
              window.speechSynthesis.resume();
              enqueueUtterance(true);
            } catch {
              // ignore
            }
          }, 420);
        }

        const estimatedMs = Math.min(18000, Math.max(3500, cleaned.length * 160));
        speakGuardTimer = setTimeout(() => {
          if (mySeq !== speechSeq) return;
          if (!started || state.isSpeaking) {
            finishSpeak();
          }
        }, estimatedMs);
      } catch {
        finishSpeak();
      }
    };

    try {
      // スマホではcancel()連打がキューを壊すため、PCのみキャンセルする
      if (!mobile && cancelPrevious && (window.speechSynthesis.speaking || window.speechSynthesis.pending)) {
        window.speechSynthesis.cancel();
        speakTimer = setTimeout(() => enqueueUtterance(false), 140);
      } else {
        enqueueUtterance(false);
      }
    } catch {
      enqueueUtterance(false);
    }
  }

  function reacquireCoords(forceHighAccuracy = false) {
    if (locateInFlight) return locateInFlight;
    const badge = $("statusBadge");
    if (badge) badge.textContent = "GPS再取得中…";

    locateInFlight = window.KoiApi
      .getCurrentCoords({
        forceHighAccuracy,
        onError: (msg) => {
          if (badge) badge.textContent = msg;
        },
      })
      .finally(() => {
        locateInFlight = null;
      });

    return locateInFlight;
  }

  async function refreshLocationAndSpotsManual() {
    if (refreshInFlight) return refreshInFlight;

    refreshInFlight = (async () => {
      clearExcitedTimer();
      const badge = $("statusBadge");
      const isNavi = state.characterId === "navi";
      sprite.setMode("thinking");

      let foundSpots = [];
      let hadError = false;

      for (let attempt = 1; attempt <= MAX_SPOT_RETRIES; attempt++) {
        if (badge) {
          badge.textContent = `GPS＆周辺検索中（${attempt}/${MAX_SPOT_RETRIES}）…`;
        }

        const coords = await reacquireCoords(attempt > 1);
        if (!coords) {
          hadError = true;
        } else {
          try {
            const fetched = await window.KoiApi.fetchNearbySpots(coords);
            if (Array.isArray(fetched) && fetched.length > 0) {
              storeSpots(fetched, { replaceAll: true });
              foundSpots = fetched;
              if (badge) badge.textContent = `取得完了（${foundSpots.length}件）`;
              break;
            }
          } catch (err) {
            hadError = true;
            console.warn(`places fetch failed (attempt ${attempt}):`, err);
          }
        }

        if (attempt < MAX_SPOT_RETRIES) {
          await sleep(SPOT_RETRY_DELAY_MS);
        }
      }

      if (foundSpots.length === 0) {
        renderSpots();
        if (badge) {
          badge.textContent = hadError ? "取得エラー（5回失敗）" : "周辺データなし（5回確認）";
        }
        const troubleMsg = isNavi
          ? "5回GPSで調べたけど周辺スポットが出ないよ。調子が悪いみたいだから、通信や位置情報の別の問題がありそうだよ。"
          : "5度GPSで調べてみたが、周辺スポットが出ぬのう。調子が悪いみたいじゃ。通信や位置情報の方に別の問題があるようじゃぞ。";
        if ($("koiReply")) $("koiReply").textContent = troubleMsg;
        speak(troubleMsg, { cancelPrevious: true, dedupMs: 2500 });
      }

      if (!state.isSpeaking) sprite.setMode("idle");
    })().finally(() => {
      refreshInFlight = null;
    });

    return refreshInFlight;
  }

  function lon2tile(lon, z) {
    return Math.floor(((lon + 180) / 360) * Math.pow(2, z));
  }

  function lat2tile(lat, z) {
    const rad = (lat * Math.PI) / 180;
    return Math.floor(
      ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * Math.pow(2, z)
    );
  }

  function tile2lon(x, z) {
    return (x / Math.pow(2, z)) * 360 - 180;
  }

  function tile2lat(y, z) {
    const n = Math.PI - (2 * Math.PI * y) / Math.pow(2, z);
    return (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  }

  function loadTileImage(url, onLoaded) {
    const cached = tileImageCache.get(url);
    if (cached) {
      if (cached.status === "loaded") return cached.img;
      return null;
    }

    const img = new Image();
    const entry = { status: "loading", img };
    tileImageCache.set(url, entry);

    img.onload = () => {
      entry.status = "loaded";
      if (typeof onLoaded === "function") onLoaded();
    };
    img.onerror = () => {
      entry.status = "error";
    };
    img.src = url;
    return null;
  }

  function drawRouteCanvas(fromCoords, spot, routeCoords, _retryCount = 0) {
    const canvas = $("routeCanvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const fromLat = Number(fromCoords?.lat);
    const fromLon = Number(fromCoords?.lon);
    const toLat = Number(spot?.lat);
    const toLon = Number(spot?.lon);
    if (
      !Number.isFinite(fromLat) ||
      !Number.isFinite(fromLon) ||
      !Number.isFinite(toLat) ||
      !Number.isFinite(toLon)
    ) {
      if ($("mapMeta")) $("mapMeta").textContent = "座標データが不正なため地図を描画できません";
      return;
    }

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = canvas.clientWidth || 640;
    const cssH = Math.round(cssW * (420 / 640));
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.fillStyle = "#e8eef2";
    ctx.fillRect(0, 0, cssW, cssH);

    const rawPoints =
      Array.isArray(routeCoords) && routeCoords.length > 1
        ? routeCoords
        : [
            [fromLat, fromLon],
            [toLat, toLon],
          ];

    const points = rawPoints
      .map(([lat, lon]) => [Number(lat), Number(lon)])
      .filter(([lat, lon]) => Number.isFinite(lat) && Number.isFinite(lon));
    if (points.length === 0) points.push([fromLat, fromLon], [toLat, toLon]);

    let minLat = Math.min(fromLat, toLat);
    let maxLat = Math.max(fromLat, toLat);
    let minLon = Math.min(fromLon, toLon);
    let maxLon = Math.max(fromLon, toLon);
    for (const [lat, lon] of points) {
      if (lat < minLat) minLat = lat;
      if (lat > maxLat) maxLat = lat;
      if (lon < minLon) minLon = lon;
      if (lon > maxLon) maxLon = lon;
    }

    const pad = 44;
    const latMargin = Math.max((maxLat - minLat) * 0.35, 0.0025);
    const lonMargin = Math.max((maxLon - minLon) * 0.35, 0.003);
    minLat -= latMargin;
    maxLat += latMargin;
    minLon -= lonMargin;
    maxLon += lonMargin;

    const spanLat = Math.max(maxLat - minLat, 0.001);
    const spanLon = Math.max(maxLon - minLon, 0.001);

    const toXY = (lat, lon) => {
      const x = pad + ((lon - minLon) / spanLon) * (cssW - pad * 2);
      const y = cssH - pad - ((lat - minLat) / spanLat) * (cssH - pad * 2);
      return [x, y];
    };

    const z = Math.max(
      13,
      Math.min(17, Math.floor(Math.log2(360 / Math.max(spanLon, spanLat * 1.4))))
    );
    const xMin = lon2tile(minLon, z);
    const xMax = lon2tile(maxLon, z);
    const yMin = lat2tile(maxLat, z);
    const yMax = lat2tile(minLat, z);

    let drewAnyTile = false;
    const rerender = () => {
      if (_retryCount < 6) {
        requestAnimationFrame(() => drawRouteCanvas(fromCoords, spot, routeCoords, _retryCount + 1));
      }
    };

    for (let tx = xMin; tx <= xMax; tx++) {
      for (let ty = yMin; ty <= yMax; ty++) {
        const nwLon = tile2lon(tx, z);
        const nwLat = tile2lat(ty, z);
        const seLon = tile2lon(tx + 1, z);
        const seLat = tile2lat(ty + 1, z);
        const [dx0, dy0] = toXY(nwLat, nwLon);
        const [dx1, dy1] = toXY(seLat, seLon);

        for (const tpl of TILE_TEMPLATES) {
          const url = tpl
            .replace("{z}", String(z))
            .replace("{x}", String(tx))
            .replace("{y}", String(ty));
          const img = loadTileImage(url, rerender);
          if (img) {
            ctx.drawImage(img, dx0, dy0, dx1 - dx0, dy1 - dy0);
            drewAnyTile = true;
            break;
          }
        }
      }
    }

    if (!drewAnyTile) {
      ctx.strokeStyle = "rgba(15, 23, 42, 0.14)";
      ctx.lineWidth = 1.5;
      for (let x = 0; x <= cssW; x += 48) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, cssH);
        ctx.stroke();
      }
      for (let y = 0; y <= cssH; y += 48) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(cssW, y);
        ctx.stroke();
      }
    }

    ctx.fillStyle = "#0f172a";
    ctx.font = "bold 13px sans-serif";
    ctx.fillText("N ↑", cssW - 42, 26);

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.strokeStyle = "rgba(255, 255, 255, 0.92)";
    ctx.lineWidth = 9;
    ctx.beginPath();
    points.forEach(([lat, lon], idx) => {
      const [x, y] = toXY(lat, lon);
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.stroke();

    ctx.strokeStyle = "#2563eb";
    ctx.lineWidth = 5;
    ctx.stroke();
    ctx.restore();

    const [sx, sy] = toXY(fromLat, fromLon);
    ctx.fillStyle = "rgba(37, 99, 235, 0.25)";
    ctx.beginPath();
    ctx.arc(sx, sy, 16, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#2563eb";
    ctx.beginPath();
    ctx.arc(sx, sy, 8, 0, Math.PI * 2);
    ctx.fill();

    const [dx, dy] = toXY(toLat, toLon);
    ctx.fillStyle = "rgba(220, 38, 38, 0.28)";
    ctx.beginPath();
    ctx.arc(dx, dy, 18, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#dc2626";
    ctx.beginPath();
    ctx.arc(dx, dy, 10, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = "bold 13px sans-serif";
    const drawBadge = (label, x, y, bg) => {
      const tw = ctx.measureText(label).width;
      const bw = tw + 14;
      const bh = 22;
      const bx = Math.min(Math.max(6, x - bw / 2), cssW - bw - 6);
      const by = Math.min(Math.max(6, y), cssH - bh - 6);
      ctx.fillStyle = bg;
      ctx.fillRect(bx, by, bw, bh);
      ctx.fillStyle = "#ffffff";
      ctx.fillText(label, bx + 7, by + 15);
    };

    drawBadge("現在地", sx, sy + 16, "rgba(29, 78, 216, 0.94)");
    drawBadge(spot.name || "目的地", dx, dy - 34, "rgba(185, 28, 28, 0.94)");
  }

  function buildGoogleMapsDirectionsUrl(fromCoords, spot) {
    const params = new URLSearchParams({
      api: "1",
      travelmode: "walking",
    });

    const fromLat = Number(fromCoords?.lat);
    const fromLon = Number(fromCoords?.lon);
    if (Number.isFinite(fromLat) && Number.isFinite(fromLon)) {
      params.set("origin", `${fromLat},${fromLon}`);
    }

    const toLat = Number(spot?.lat);
    const toLon = Number(spot?.lon);
    if (Number.isFinite(toLat) && Number.isFinite(toLon)) {
      params.set("destination", `${toLat},${toLon}`);
    } else if (spot?.name) {
      params.set("destination", String(spot.name));
    }

    return `https://www.google.com/maps/dir/?${params.toString()}`;
  }

  async function openGuideMapForMessage(message) {
    const isNavi = state.characterId === "navi";
    const dest = search.pickDestinationSpot
      ? search.pickDestinationSpot(message, state)
      : state.lastSpokenSpots?.[0] || state.spots?.[0] || null;

    if (!dest) {
      const msg = isNavi
        ? "まだ行き先が決まってないよ。先に駅やお店を聞いてね。"
        : "うむ、まだ行き先が決まっておらぬ。先に駅やお店を尋ねてみるのじゃ。";
      if ($("koiReply")) $("koiReply").textContent = msg;
      speak(msg, { cancelPrevious: true });
      return;
    }

    const fromCoords = state.coords || (await reacquireCoords(false));
    if (!fromCoords) {
      const msg = isNavi
        ? "現在地が取れなくて地図を出せないよ。位置情報を確認してね。"
        : "うむ、現在地が取れぬゆえ地図を出せぬ。位置情報を確かめておくれ。";
      if ($("koiReply")) $("koiReply").textContent = msg;
      speak(msg, { cancelPrevious: true });
      return;
    }

    $("mapPanel")?.classList.add("is-open");
    $("mapBackdrop")?.classList.add("is-open");
    if ($("mapTitle")) $("mapTitle").textContent = `案内マップ：${dest.name}`;
    if ($("mapMeta")) $("mapMeta").textContent = "ルートを計算中…";

    const mapsLink = $("googleMapsLink");
    if (mapsLink) {
      mapsLink.href = buildGoogleMapsDirectionsUrl(fromCoords, dest);
    }

    let distanceMeters = Number(dest.distanceMeters) || 0;
    let durationMinutes = Math.max(1, Math.round(distanceMeters / 80));
    let routeCoords = null;

    try {
      const route = await window.KoiApi.fetchRoute(fromCoords, { lat: dest.lat, lon: dest.lon });
      distanceMeters = route.distanceMeters || distanceMeters;
      durationMinutes = Math.max(1, Math.round((route.durationSeconds || 60) / 60));
      routeCoords = route.coords;
    } catch {
      // 直線フォールバック
    }

    if ($("mapMeta")) {
      $("mapMeta").textContent = `${dest.name}（${dest.categoryLabel}）・約${distanceMeters}m・徒歩約${durationMinutes}分`;
    }
    requestAnimationFrame(() => drawRouteCanvas(fromCoords, dest, routeCoords));

    const reply = isNavi
      ? `${dest.name}までは約${distanceMeters}メートル、歩いて約${durationMinutes}分だよ！地図を表示したね。`
      : `うむ、${dest.name}までは約${distanceMeters}メートル、徒歩でおよそ${durationMinutes}分じゃ。地図を示したぞ。`;
    if ($("koiReply")) $("koiReply").textContent = reply;
    sprite.setMode("excited");
    speak(reply, { cancelPrevious: true, dedupMs: 1500 });
  }

  async function askKoi(message) {
    const trimmed = String(message || "").trim();
    if (!trimmed) return;

    const now = Date.now();
    if (askingInFlight) return;
    if (trimmed === lastQueryText && now - lastQueryAt < 2500) return;

    askingInFlight = true;
    lastQueryText = trimmed;
    lastQueryAt = now;

    try {
      clearExcitedTimer();
      const badge = $("statusBadge");
      if ($("userBubble")) $("userBubble").textContent = trimmed;
      sprite.setMode("thinking");

      if (detectGoIntent(trimmed)) {
        await openGuideMapForMessage(trimmed);
        return;
      }

      const categories = search.detectRequestedCategories
        ? search.detectRequestedCategories(trimmed)
        : [];
      let coords = state.coords || null;

      const sourcePool =
        Array.isArray(state.allSpots) && state.allSpots.length > 0
          ? state.allSpots
          : state.spots || [];

      let panelSpots =
        categories.length > 0
          ? search.prioritizeSpotsByMessage
            ? search.prioritizeSpotsByMessage(
                sourcePool.filter((s) => categories.includes(s.category)),
                trimmed
              )
            : sourcePool.filter((s) => categories.includes(s.category))
          : [];

      const needsReacquire = categories.length > 0 && (!coords || panelSpots.length === 0);

      if (needsReacquire) {
        const notice =
          state.characterId === "navi"
            ? "別の条件もチェックしてるよ！GPSを確認中だからちょっと待ってね。"
            : "うむ、別の手がかりも調べておるぞ。GPSを確かめておるゆえ、しばし待て。";
        if ($("koiReply")) $("koiReply").textContent = notice;
        if (badge) badge.textContent = "GPS再取得＆検索中…";
        speak(notice, { cancelPrevious: true, dedupMs: 5000 });

        coords = await reacquireCoords(false);
        if (coords) {
          try {
            const fetched = await window.KoiApi.fetchNearbySpots(coords, categories);
            if (Array.isArray(fetched) && fetched.length > 0) {
              storeSpots(fetched);
              const filtered = fetched.filter((s) => categories.includes(s.category));
              panelSpots = search.prioritizeSpotsByMessage
                ? search.prioritizeSpotsByMessage(filtered, trimmed)
                : filtered;
            }
          } catch (err) {
            console.warn("targeted places fetch failed:", err);
          }
        }
      } else if (badge) {
        badge.textContent = "考え中…";
      }

      const speakSpots = panelSpots.slice(0, MAX_SPOKEN_SPOTS);

      try {
        const data = await window.KoiApi.sendKoiChat(trimmed, {
          coords,
          spots: speakSpots,
          categories,
          characterId: state.characterId,
        });

        if (Array.isArray(data.spots) && data.spots.length > 0) {
          storeSpots(data.spots);
        }

        const replySpoken =
          Array.isArray(data.spokenSpots) && data.spokenSpots.length > 0
            ? data.spokenSpots
            : speakSpots;
        state.lastSpokenSpots = replySpoken;

        const reply = data.reply || "うむ、応答が空じゃった。";
        if ($("koiReply")) $("koiReply").textContent = reply;
        state.history.push(
          { role: "user", text: trimmed },
          { role: "model", text: reply }
        );
        if (badge) {
          badge.textContent =
            data.source === "gemini" ? "Gemini応答" : "周辺データ案内（フォールバック）";
        }

        sprite.setMode(replySpoken.length > 0 ? "excited" : "speaking");
        speak(reply, { cancelPrevious: true, dedupMs: 2500 });

        if (!state.autoSpeak || !("speechSynthesis" in window)) {
          excitedTimer = setTimeout(() => {
            if (!state.isSpeaking) sprite.setMode("idle");
          }, 1800);
        }
      } catch (err) {
        if ($("koiReply")) {
          $("koiReply").textContent = `通信に失敗したよ: ${err.message}`;
        }
        if (badge) badge.textContent = "エラー";
        sprite.setMode("idle");
      }
    } finally {
      askingInFlight = false;
    }
  }

  function createRecognition() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return null;

    const rec = new SR();
    rec.lang = "ja-JP";
    rec.continuous = false;
    rec.interimResults = false;
    rec.maxAlternatives = 1;

    let settled = false;
    const cleanup = () => {
      if (recognition === rec) recognition = null;
      setMicListening(false);
      if (!state.isSpeaking) sprite.setMode("idle");
    };

    rec.onstart = () => {
      settled = false;
      setMicListening(true);
      sprite.setMode("thinking");
      if ($("userBubble")) {
        $("userBubble").textContent = "（聞き取り中…そのまま話してください）";
      }
    };

    rec.onresult = (e) => {
      const text = e.results?.[0]?.[0]?.transcript || "";
      settled = true;
      setMicListening(false);
      if (recognition === rec) recognition = null;
      if (text) askKoi(text);
    };

    rec.onerror = (e) => {
      const badge = $("statusBadge");
      const permBlocked = e.error === "not-allowed" || e.error === "service-not-allowed";
      if (badge) {
        badge.textContent = permBlocked
          ? "マイク権限が制限されています。下の入力欄をお使いください。"
          : e.error === "no-speech"
          ? "声が聞き取れませんでした"
          : `音声認識エラー (${e.error})`;
      }
      if (!settled) cleanup();
      if (permBlocked && isMobileDevice()) {
        $("chatInput")?.focus();
      }
    };

    rec.onend = () => {
      cleanup();
    };

    return rec;
  }

  function initVoice() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;
    recognition = null;
    if ("speechSynthesis" in window && typeof window.speechSynthesis.getVoices === "function") {
      try {
        window.speechSynthesis.getVoices();
      } catch {
        // ignore
      }
    }
  }

  function toggleVoice() {
    clearVoiceStartTimer();

    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      $("chatInput")?.focus();
      const badge = $("statusBadge");
      if (badge) badge.textContent = "この環境は音声認識非対応です。文字入力を使ってください。";
      return;
    }

    if (state.isListening && recognition) {
      const current = recognition;
      recognition = null;
      setMicListening(false);
      try {
        current.stop();
      } catch {
        // ignore
      }
      if (!state.isSpeaking) sprite.setMode("idle");
      return;
    }

    // スマホでは読み上げのアンロック・解除を最小限にし、マイク起動の同期性を優先
    if (!isMobileDevice()) {
      unlockSpeech(false);
    } else if ("speechSynthesis" in window && window.speechSynthesis.paused) {
      try {
        window.speechSynthesis.resume();
      } catch {
        // ignore
      }
    }

    if (state.isSpeaking && !isMobileDevice()) {
      stopSpeech();
    }

    if (recognition) {
      const prev = recognition;
      recognition = null;
      try {
        prev.abort();
      } catch {
        // ignore
      }
    }

    const nextRec = createRecognition();
    if (!nextRec) return;
    recognition = nextRec;

    try {
      nextRec.start();
    } catch (err) {
      console.warn("SpeechRecognition start failed:", err);
      if (recognition === nextRec) recognition = null;
      setMicListening(false);
      const badge = $("statusBadge");
      if (badge) badge.textContent = "マイク起動に失敗しました。下の入力欄もお試しください。";
      if (!state.isSpeaking) sprite.setMode("idle");
      if (isMobileDevice()) {
        $("chatInput")?.focus();
      }
    }
  }

  function submitInput() {
    unlockSpeech(false);
    const input = $("chatInput");
    if (!input) return;
    const text = input.value;
    input.value = "";
    askKoi(text);
  }

  document.addEventListener("DOMContentLoaded", async () => {
    initVoice();
    applyCharacterUI(false);

    const badge = $("statusBadge");
    if (badge) badge.textContent = "現在地を確認中…";
    renderSpots();

    $("gpsBtn")?.addEventListener("click", refreshLocationAndSpotsManual);
    $("toggleSpotsBtn")?.addEventListener("click", openSpotsDrawer);
    $("closeSpotsBtn")?.addEventListener("click", closeSpotsDrawer);
    $("spotsBackdrop")?.addEventListener("click", closeSpotsDrawer);

    $("closeMapBtn")?.addEventListener("click", closeMapModal);
    $("mapBackdrop")?.addEventListener("click", closeMapModal);

    $("settingsBtn")?.addEventListener("click", openSettingsModal);
    $("closeSettingsBtn")?.addEventListener("click", closeSettingsModal);
    $("settingsBackdrop")?.addEventListener("click", closeSettingsModal);

    document.querySelectorAll(".char-card").forEach((btn) => {
      btn.addEventListener("click", () => {
        unlockSpeech(true);
        const charId = btn.dataset.char;
        if (charId) {
          setCharacter(charId);
          closeSettingsModal();
        }
      });
    });

    $("sendBtn")?.addEventListener("click", submitInput);
    $("chatInput")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        submitInput();
      }
    });

    $("micBtn")?.addEventListener("click", toggleVoice);

    $("autoSpeakToggle")?.addEventListener("change", (e) => {
      state.autoSpeak = Boolean(e.target.checked);
      if (!state.autoSpeak) {
        stopSpeech();
        sprite.setMode("idle");
      } else {
        unlockSpeech(true);
      }
    });

    document.querySelectorAll(".chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        unlockSpeech(false);
        askKoi(btn.dataset.prompt || "");
      });
    });

    document.querySelectorAll(".filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".filter-btn").forEach((b) => b.classList.remove("is-active"));
        btn.classList.add("is-active");
        state.activeCategory = btn.dataset.cat || "all";
        renderSpots();
      });
    });

    const initialCoords = await reacquireCoords(false);
    if (badge) {
      badge.textContent = initialCoords
        ? "現在地OK（話しかけると検索）"
        : "待機中（📍または話しかけて取得）";
    }
  });
})();