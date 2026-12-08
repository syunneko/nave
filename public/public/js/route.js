async function reverseGeocode(lat, lng) {
  const fetchJson = async (url) => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  };

  const [osm, gsi] = await Promise.all([
    fetchJson(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=ja&addressdetails=1&zoom=18`
    ),
    fetchJson(
      `https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${lat}&lon=${lng}`
    ),
  ]);

  const a = osm?.address || {};
  const pref = a.province || a.state || "";
  const city = a.city || a.ward || a.town || a.village || "";
  const district = a.city_district || "";
  const town = a.suburb || a.quarter || a.neighbourhood || "";
  const gsiTown = (gsi?.results?.lv01Nm || "").trim();

  if (gsiTown && (pref || city)) {
    const base = `${pref}${city}`;
    return gsiTown.startsWith(city) ? `${pref}${gsiTown}` : `${base}${gsiTown}`;
  }

  const osmClean = `${pref}${city}${district}${town}`.trim();
  return osmClean || (gsiTown ? `${pref}${gsiTown}` : "");
}

function fetchGpsOrigin() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      if ($("gpsStatus")) {
        $("gpsStatus").textContent = "このブラウザは位置情報（GPS）に未対応です。";
        $("gpsStatus").className = "text-xs text-rose-600 font-medium mt-1 block";
      }
      return resolve(false);
    }

    const st = $("gpsStatus");
    if ($("gpsBtn")) {
      $("gpsBtn").disabled = true;
      $("gpsBtn").textContent = "📡 現在地を取得中...";
    }
    if (st) {
      st.textContent = "GPS・ネットワークから現在地を取得中...";
      st.className = "text-xs text-slate-600 mt-1 block";
    }

    let bestPos = null;
    let settled = false;
    let watchId = null;

    const finishWithPos = async (pos) => {
      if (settled) return;
      settled = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      clearTimeout(timerId);

      const lat = +pos.coords.latitude.toFixed(6);
      const lng = +pos.coords.longitude.toFixed(6);
      const acc = Math.round(pos.coords.accuracy);
      originCoords = [lat, lng];
      cachedNearbyStops = null;

      const addr = await reverseGeocode(lat, lng);
      if ($("origin")) {
        $("origin").value = addr || `現在地 (${lat}, ${lng})`;
      }

      if (st) {
        st.textContent = `${
          addr ? `現在地: ${addr}` : `座標: ${lat}, ${lng}`
        }（誤差 約${acc}m）`;
        st.className = "text-xs text-emerald-700 font-bold mt-1 block";
      }
      if ($("gpsBtn")) {
        $("gpsBtn").disabled = false;
        $("gpsBtn").textContent = "📍 現在地を使う";
      }
      resolve(true);
    };

    const finishWithoutPos = (reasonMsg) => {
      if (settled) return;
      settled = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      clearTimeout(timerId);

      if (st) {
        st.textContent = reasonMsg;
        st.className = "text-xs text-amber-700 font-bold mt-1 block";
      }
      if ($("gpsBtn")) {
        $("gpsBtn").disabled = false;
        $("gpsBtn").textContent = "📍 現在地を使う";
      }
      resolve(false);
    };

    const timerId = setTimeout(() => {
      if (bestPos) {
        finishWithPos(bestPos);
      } else {
        finishWithoutPos(
          "GPS測位に時間がかかっています。住所や駅名でも案内できます。"
        );
      }
    }, 7000);

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        bestPos = pos;
        if (pos.coords.accuracy <= 100) {
          finishWithPos(pos);
        }
      },
      (err) => {
        if (bestPos) {
          finishWithPos(bestPos);
          return;
        }
        const msg =
          err.code === 1
            ? "位置情報の利用が許可されていません。ブラウザの設定から許可してください。"
            : "現在地を取得できませんでした。屋外やWi-Fi環境、または出発地の入力をお試しください。";
        finishWithoutPos(msg);
      },
      { enableHighAccuracy: false, maximumAge: 30000, timeout: 6500 }
    );

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (!bestPos || pos.coords.accuracy < bestPos.coords.accuracy) {
          bestPos = pos;
        }
        if (pos.coords.accuracy <= 35) {
          finishWithPos(pos);
        }
      },
      () => {},
      { enableHighAccuracy: true, maximumAge: 10000, timeout: 7000 }
    );
  });
}

async function fetchNearbyStops(lat, lng, radiusMeters = 1200) {
  try {
    const res = await fetch("/api/nearby", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ lat, lng, radiusMeters }),
    });
    if (!res.ok) return { currentTimeJst: "", stations: [], busStops: [] };
    const data = await res.json();
    const parsed = {
      currentTimeJst: typeof data.currentTimeJst === "string" ? data.currentTimeJst : "",
      stations: Array.isArray(data.stations) ? data.stations.slice(0, 1) : [],
      busStops: Array.isArray(data.busStops) ? data.busStops.slice(0, 1) : [],
    };
    cachedNearbyStops = parsed;
    return parsed;
  } catch {
    return { currentTimeJst: "", stations: [], busStops: [] };
  }
}

function renderNearbyStopsBox(spokenText, reply, nearbyData, destText) {
  const nearestStation = nearbyData?.stations?.[0] || null;
  const nearestBus = nearbyData?.busStops?.[0] || null;
  const nowLabel = nearbyData?.currentTimeJst || "";
  if (!nearestStation && !nearestBus) return;

  if ($("emptyState")) $("emptyState").classList.add("hidden");
  if ($("errorState")) $("errorState").classList.add("hidden");
  if ($("resultContainer")) $("resultContainer").classList.remove("hidden");
  if ($("userQueryBubble")) $("userQueryBubble").textContent = `「${spokenText}」`;
  if ($("aiReplyLead")) $("aiReplyLead").textContent = reply;

  const stationHtml = nearestStation
    ? (() => {
        const deps = Array.isArray(nearestStation.upcomingDeparturesJst)
          ? nearestStation.upcomingDeparturesJst.join(" / ")
          : "";
        return `<div class="space-y-1">
          <div class="flex items-center justify-between gap-2">
            <span class="font-bold text-slate-900">🚉 ${nearestStation.name}${
              nearestStation.operator
                ? ` <span class="text-xs font-normal text-slate-500">(${nearestStation.operator})</span>`
                : ""
            }</span>
            <span class="text-xs font-extrabold text-sky-700 shrink-0">徒歩約${
              nearestStation.walkMinutes
            }分（${nearestStation.distanceMeters}m）</span>
          </div>
          <p class="text-[11px] text-slate-600">
            乗り場着見込み <strong class="text-slate-800">${
              nearestStation.estimatedArrivalTimeJst
            }</strong>${deps ? ` ／ 間に合う発車目安: <strong class="text-sky-800">${deps}</strong>` : ""}
          </p>
        </div>`;
      })()
    : `<p class="text-xs text-slate-500">近くに駅データが見つかりませんでした。</p>`;

  const busHtml = nearestBus
    ? (() => {
        const deps = Array.isArray(nearestBus.upcomingDeparturesJst)
          ? nearestBus.upcomingDeparturesJst.join(" / ")
          : "";
        return `<div class="space-y-1">
          <div class="flex items-center justify-between gap-2">
            <span class="font-bold text-slate-900">🚌 ${nearestBus.name}${
              nearestBus.operator
                ? ` <span class="text-xs font-normal text-slate-500">(${nearestBus.operator})</span>`
                : ""
            }</span>
            <span class="text-xs font-extrabold text-amber-700 shrink-0">徒歩約${
              nearestBus.walkMinutes
            }分（${nearestBus.distanceMeters}m）</span>
          </div>
          <p class="text-[11px] text-slate-600">
            バス停着見込み <strong class="text-slate-800">${
              nearestBus.estimatedArrivalTimeJst
            }</strong>${deps ? ` ／ 間に合う発車目安: <strong class="text-amber-800">${deps}</strong>` : ""}
          </p>
        </div>`;
      })()
    : `<p class="text-xs text-slate-500">近くにバス停データが見つかりませんでした。</p>`;

  if ($("aiReplyHighlights")) {
    $("aiReplyHighlights").innerHTML = `
      <div class="space-y-2 pt-1">
        ${
          nowLabel
            ? `<p class="text-xs font-extrabold text-slate-700">🕒 現在時刻（JST）${nowLabel} 基準の到着・発車時刻目安（公式時刻表もあわせてご確認ください）</p>`
            : ""
        }
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div class="bg-sky-50/70 border border-sky-200 rounded-2xl p-3 text-xs sm:text-sm">
            <p class="font-extrabold text-sky-900 mb-1.5">一番近い駅</p>
            ${stationHtml}
          </div>
          <div class="bg-amber-50/70 border border-amber-200 rounded-2xl p-3 text-xs sm:text-sm">
            <p class="font-extrabold text-amber-900 mb-1.5">一番近いバス停</p>
            ${busHtml}
          </div>
        </div>
      </div>
      ${
        destText
          ? `<p class="text-xs font-bold text-indigo-700 mt-2">💡 「${destText}」までの詳しい乗車ステップと料金を見たいときは「${destText}までいくらで行けるか教えて」と話しかけるがよいぞ！</p>`
          : ""
      }
    `;
  }
}

function isRouteChangeRequest(text) {
  return /(変えて|変更|かえて|乗り物|のりもの|バスに|バスで|バスへ|電車に|電車で|地下鉄|新幹線|飛行機|徒歩で|歩いて)/.test(
    text
  );
}

function isArrivalReport(text) {
  if (isRouteChangeRequest(text)) return false;
  return (
    /^(着いた|ついた|到着|着きました|つきました|次へ|次の|おわった|終わった|着いたよ|ついたよ|着いたぞ|おっけい|OK)$/i.test(
      text.trim()
    ) || /(着いたよ|ついたよ|着いたぞ|到着した|つきました|次に行って|次に進む)/.test(text)
  );
}

function isStepHelpRequest(text) {
  return /(手伝って|案内して|ナビして|連れてって|連れて行って)/.test(text);
}

function extractDestinationFromNearbyQuery(text) {
  const s = text.trim();
  const m = s.match(
    /(?:から|より|使って|乗って)?\s*(.+?)(?:まで|へ行く|に行く|に行きたい|へいきたい|に行こう|の行き方|への行き方|に行ける|いくら)/
  );
  if (!m || !m[1]) return "";
  return m[1]
    .replace(/^(近くの|ちかくの|最寄りの|もよりの|一番近い|いちばん近い|駅|バス|バス停|電車|路線)\s*/g, "")
    .trim();
}

function isNearbyOrInfoQuestion(text) {
  const s = text.trim();
  if (/^(六本松駅|博多駅|天神駅|.+?駅)(?:から|より)$/.test(s)) {
    return true;
  }
  const asksNearby =
    /(近くの|ちかくの|最寄りの|もよりの|周辺の|付近の|一番近い|いちばん近い)/.test(s);
  const asksTransitStop = /(駅|バス|バス停|停留所|乗り場|のりば|電車|路線|何時)/.test(s);
  const asksWhere =
    /(どこ|どれ|何駅|なにえき|何番|教えて|おしえて|ある？|ありますか|知りたい|乗れる|行ける|行きたい)/.test(
      s
    );
  const asksPriceOnly =
    /(いくら|料金|運賃|値段|金額)/.test(s) && !/(まで|へ行く|に行く|ルート|経路)/.test(s);

  return (
    asksPriceOnly ||
    (asksNearby && asksTransitStop) ||
    (asksTransitStop && asksWhere) ||
    /^(今どこ|いまどこ|現在地は|ここはどこ)/.test(s)
  );
}

function isTransitIntent(text) {
  const s = text.trim();
  if (isNearbyOrInfoQuestion(s)) return false;
  if (stepNavActive && isArrivalReport(s)) return true;
  if (stepNavActive && isRouteChangeRequest(s)) return true;

  const hasFromTo =
    /(.+?)から\s*(.+?)(?:まで|へ|に|に行く|にいく|に行きたい|ルート|経路|行き方|いくら)/.test(
      s
    );
  const hasDestinationMove =
    /(?:まで|へ行く|に行く|に行きたい|へいきたい|に行こう|のルート|の経路|の行き方|への行き方|に行くのを手伝って|にいくのを手伝って|いくらで行ける)/.test(
      s
    );
  const hasTransitControl = /(乗り換え案内|ルート検索|経路検索)/.test(s);

  return hasFromTo || hasDestinationMove || hasTransitControl;
}

function getActiveRoute() {
  return (
    candidates.find((c) => c.routeId === selectedId) ||
    candidates.find((c) => c.routeId === bestId) ||
    candidates[0] ||
    null
  );
}

function parseVoice(text) {
  const s = text.replace(/[？?！!。、]/g, " ").trim();
  let useGps = /(今いるところ|いまいるところ|現在地|ここから|今いる場所|ここ)/.test(
    s
  );
  let from = "";
  let to = "";
  let transportHint = "";

  if (
    /(飛行機なし|飛行機を使わない|飛行機以外|バスだけ|バスで|バスに変えて|バスに変更|路線バス)/.test(
      s
    )
  ) {
    searchSettings.includeFlight = false;
    if (/(バスで|バスに変えて|バスに変更|路線バス|バス)/.test(s)) {
      transportHint = "できるだけバスを使う";
    }
  } else if (
    /(電車だけ|電車で|電車に変えて|電車に変更|新幹線|地下鉄|私鉄|JR)/.test(s)
  ) {
    searchSettings.includeFlight = false;
    if (/新幹線/.test(s)) transportHint = "新幹線優先";
    else if (/地下鉄/.test(s)) transportHint = "地下鉄優先";
    else transportHint = "電車優先";
  } else if (/(徒歩|あるいて|歩いて)/.test(s)) {
    searchSettings.includeFlight = false;
    transportHint = "徒歩も考慮";
  } else if (/(飛行機|空路|ひこうき)/.test(s)) {
    searchSettings.includeFlight = true;
    transportHint = "飛行機利用";
  }

  if (/(安い|安く|最安|節約|一番安い)/.test(s)) searchSettings.preference = "cheapest";
  else if (/(最短|早い|早く|速い|速く|一番早い)/.test(s))
    searchSettings.preference = "shortest";

  const mFromOnly = s.match(/^(.+?)(?:から|より)$/);
  const m = s.match(
    /(.+?)から\s*(.+?)(?:まで|へ|に|にいく|に行く|に行きたい|への|の最短|の最安|のルート|ルート|経路|行き方|に行くのを|にいくのを|を手伝って|に変えて|に変更|いくら|$)/
  );

  if (m && m[2] && m[2].trim()) {
    if (/(今いるところ|いまいるところ|現在地|ここ|今いる場所)/.test(m[1])) {
      useGps = true;
    } else {
      from = m[1].trim();
    }
    to = m[2]
      .replace(/(?:に行くのを|にいくのを|を手伝って|案内して|に変えて|に変更|いくら).*/, "")
      .trim();
  } else if (mFromOnly && mFromOnly[1]) {
    const rawFrom = mFromOnly[1].trim();
    if (/(今いるところ|いまいるところ|現在地|ここ|今いる場所)/.test(rawFrom)) {
      useGps = true;
    } else {
      from = rawFrom;
    }
  } else {
    const mChange = s.match(/(.+?)(?:に変えて|に変更|にかえて)(?:$|\s)/);
    const mTo = s.match(
      /(.+?)(?:まで|へ|に|にいく|に行く|に行きたい|への|の最短|の最安|のルート|ルート|経路|行き方|いくら)/
    );
    if (mChange) {
      to = mChange[1]
        .replace(
          /^(行き先を|目的地を|やっぱり|じゃあ|そしたら|今いるところ|いまいるところ|現在地|ここ)\s*/g,
          ""
        )
        .trim();
    } else if (mTo) {
      const candidateTo = mTo[1]
        .replace(/^(今いるところ|いまいるところ|現在地|ここ|やっぱり|じゃあ)\s*/g, "")
        .replace(/(?:に行くのを|にいくのを|を手伝って|案内して|に変えて|に変更).*/, "")
        .trim();
      if (
        !/^(バス|電車|でんしゃ|新幹線|しんかんせん|地下鉄|徒歩|あるき|飛行機|近く|ちかく|最寄り|一番近い|コイ|鯉|ナビロボ)$/.test(
          candidateTo
        )
      ) {
        to = candidateTo;
      }
    }
  }

  updateSettingsSummary();
  return { useGps, from, to, transportHint };
}

function presentStep(stepIndex, shouldSpeakNow) {
  const route = getActiveRoute();
  if (!route || !route.legs || !route.legs.length) return false;

  const legs = route.legs;
  if (stepIndex >= legs.length) {
    stepNavActive = false;
    const destName =
      ($("destination") && $("destination").value.trim()) || "目的地";
    const fareText =
      typeof route.fareYen === "number"
        ? `（料金目安 約¥${route.fareYen.toLocaleString()}）`
        : "";
    const goalDisplay = `うむ、よくぞ${destName}へたどり着いたのじゃ。${fareText}`;
    const goalSpeech = `うむ、よくぞ${destName}へ到着したのじゃ。料金目安は約${Number(
      route.fareYen || 0
    ).toLocaleString()}円であるぞ。`;

    if ($("aiReplyLead")) $("aiReplyLead").textContent = goalDisplay;
    if ($("aiReplyHighlights")) {
      $("aiReplyHighlights").innerHTML = `
        <div class="bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-bold text-emerald-900">
          🎉 全行程完了じゃ。目的地に無事到着であるぞ。料金目安: 約¥${Number(
            route.fareYen || 0
          ).toLocaleString()}
        </div>
      `;
    }
    speechScript = goalSpeech;
    setCharacterState("happy", "無事の到着、誠におめでとうじゃ。");
    if (shouldSpeakNow) sayShortPhrase(speechScript, false);
    return true;
  }

  stepNavActive = true;
  currentStepIndex = stepIndex;
  const leg = legs[stepIndex];
  const total = legs.length;
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === total - 1;
  const fareFormatted = `約¥${Number(route.fareYen || 0).toLocaleString()}`;

  const displayLead = isFirst
    ? `第一の歩（全${total}行程・料金目安 ${fareFormatted}）：まずは一番近い${leg.alightAt}へ徒歩（約${leg.durationMinutes}分）で向かうのじゃ。`
    : `第${stepIndex + 1}の歩（全${total}行程・料金目安 ${fareFormatted}）：${leg.lineName}にて${leg.boardAt}より${leg.alightAt}まで（約${leg.durationMinutes}分）進むのじゃ。`;

  const shortSpeech = isFirst
    ? `まずは一番近い${leg.alightAt}へ徒歩約${leg.durationMinutes}分じゃ。料金目安は約${Number(
        route.fareYen || 0
      ).toLocaleString()}円。着いたら知らせるがよい。`
    : `次は${leg.lineName}で${leg.alightAt}まで約${leg.durationMinutes}分じゃ。料金目安は約${Number(
        route.fareYen || 0
      ).toLocaleString()}円であるぞ。`;

  const bubbleMsg = isFirst
    ? `まずは「${leg.alightAt}」へ進むのじゃ（目安 ${fareFormatted}）。`
    : `次は「${leg.alightAt}」まで向かうのじゃ（目安 ${fareFormatted}）。`;

  if ($("aiReplyLead")) $("aiReplyLead").textContent = displayLead;
  if ($("aiReplyHighlights")) {
    $("aiReplyHighlights").innerHTML = `
      <div class="bg-white border-2 border-indigo-200 rounded-2xl p-3 text-xs sm:text-sm text-slate-800 space-y-1.5">
        <div class="flex items-center justify-between">
          <span class="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 font-extrabold text-[11px]">
            ステップ ${stepIndex + 1} / ${total}${isLast ? "（最終区間）" : ""}
          </span>
          <span class="text-xs font-extrabold text-emerald-700">料金目安 ${fareFormatted} ／ 約${leg.durationMinutes}分</span>
        </div>
        <p class="font-extrabold text-slate-900 text-sm">${leg.lineName}</p>
        <p><span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 font-bold text-[11px] mr-1.5">行く・乗る</span>${leg.boardAt}</p>
        <p><span class="px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 font-bold text-[11px] mr-1.5">ここまで</span>${leg.alightAt}</p>
        ${leg.note ? `<p class="text-xs text-slate-600">💡 ${leg.note}</p>` : ""}
        <p class="text-xs font-bold text-indigo-700 pt-1">🗣️ 着いたら「着いたぞ」、変えたい時は「〇〇に変えて」や「バスに変えて」と告げるがよい。</p>
      </div>
    `;
  }

  speechScript = shortSpeech;
  setCharacterState("idle", bubbleMsg);

  if (shouldSpeakNow) {
    sayShortPhrase(speechScript, currentMode === "voice");
  }
  return true;
}

function renderAgentReply(origin, destination, preference, shouldAutoSpeak) {
  const best = candidates.find((c) => c.routeId === bestId) || candidates[0];
  const prefText = preference === "shortest" ? "一番早い" : "一番安い";
  const note = $("userNote") ? $("userNote").value.trim() : "";

  if ($("userQueryBubble")) {
    $("userQueryBubble").textContent = note
      ? `「${note}」`
      : `${origin} から ${destination} まで（${prefText}）`;
  }

  if (!best) {
    stepNavActive = false;
    const msg = "ふむ、適当な道筋が見つからぬようじゃ。別の場所を告げるがよい。";
    if ($("aiReplyLead")) $("aiReplyLead").textContent = msg;
    if ($("aiReplyHighlights")) $("aiReplyHighlights").innerHTML = "";
    speechScript = msg;
    setCharacterState("error", msg);
    if (shouldAutoSpeak) sayShortPhrase(speechScript, handsFreeEnabled);
    return;
  }

  currentStepIndex = 0;
  stepNavActive = true;
  if (currentMode === "voice") {
    syncHandsFree(true);
  }
  presentStep(0, shouldAutoSpeak || currentMode === "voice");
}

function renderCards() {
  if (!$("routeCards")) return;
  $("routeCards").innerHTML = candidates
    .map((r) => {
      const isBest = r.routeId === bestId;
      const isSel = r.routeId === selectedId;
      const legs = r.legs
        .map(
          (l, idx) => `
          <div class="relative pl-4 pb-3 last:pb-0 border-l-2 ${
            isSel ? "border-sky-400" : "border-slate-200"
          }">
            <span class="absolute -left-[7px] top-1.5 w-3 h-3 rounded-full border-2 border-white ${
              isSel ? "bg-sky-500" : "bg-slate-400"
            }"></span>
            <div class="flex flex-wrap items-center gap-1.5 mb-1">
              <span class="text-[11px] font-extrabold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">ステップ${
                idx + 1
              }</span>
              ${MODE_BADGE[l.mode] || MODE_BADGE.walk}
              <span class="text-sm font-bold text-slate-900">${l.lineName}</span>
              <span class="text-xs text-slate-500">(${l.durationMinutes}分)</span>
            </div>
            <div class="bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-xs sm:text-sm space-y-1.5">
              <div><span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 font-bold text-[11px] mr-1.5">乗車</span>${
                l.boardAt
              }</div>
              <div><span class="px-1.5 py-0.5 rounded bg-rose-100 text-rose-900 font-bold text-[11px] mr-1.5">下車</span>${
                l.alightAt
              }</div>
              ${l.note ? `<p class="text-xs text-slate-600">💡 ${l.note}</p>` : ""}
            </div>
          </div>`
        )
        .join("");

      return `
        <div onclick="selectRoute('${
          r.routeId
        }')" class="cursor-pointer rounded-3xl p-4 sm:p-5 bg-white border-2 transition ${
          isSel
            ? "border-sky-500 shadow-md"
            : "border-slate-200 hover:border-slate-300 shadow-sm"
        }">
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3 pb-2.5 border-b border-slate-100">
            <div class="flex flex-wrap items-center gap-2">
              <span class="w-7 h-7 rounded-xl text-xs font-extrabold flex items-center justify-center ${
                isBest ? "bg-sky-500 text-white" : "bg-slate-100 text-slate-700"
              }">${r.routeId}</span>
              <span class="font-bold text-base text-slate-900">${r.summary}</span>
              ${
                isBest
                  ? '<span class="text-xs font-bold px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200">おすすめ</span>'
                  : ""
              }
            </div>
            <div class="flex items-center gap-4 text-base">
              <span class="font-extrabold text-slate-900">${
                r.durationMinutes
              }<span class="text-xs font-normal text-slate-500">分</span></span>
              <span class="font-extrabold text-emerald-600">目安 ¥${Number(
                r.fareYen || 0
              ).toLocaleString()}</span>
              <span class="text-xs font-semibold text-slate-600">乗換 ${
                r.transfers
              }回</span>
            </div>
          </div>
          <div class="ml-1">${legs}</div>
        </div>`;
    })
    .join("");
}

window.selectRoute = (id) => {
  selectedId = id;
  renderCards();
  if (stepNavActive) {
    presentStep(0, true);
  }
};

async function submitRouteSearch(e) {
  e.preventDefault();
  stopSpeech();
  const shouldSpeak = autoSpeak;
  autoSpeak = false;

  const origin = $("origin") ? $("origin").value.trim() : "";
  const destination = $("destination") ? $("destination").value.trim() : "";
  const { includeFlight, preference } = searchSettings;
  const userNote = $("userNote") ? $("userNote").value.trim() : "";

  if (stepNavActive && candidates.length && isArrivalReport(userNote)) {
    presentStep(currentStepIndex + 1, true);
    return;
  }

  clearRouteState();

  setCharacterState(
    "thinking",
    `一番近い駅と料金目安を見極め、${destination || "目的地"}までの道筋を調べておるぞ。`
  );
  if ($("emptyState")) $("emptyState").classList.add("hidden");
  if ($("errorState")) $("errorState").classList.add("hidden");
  if ($("resultContainer")) $("resultContainer").classList.add("hidden");
  if ($("loadingState")) $("loadingState").classList.remove("hidden");
  if ($("submitBtn")) $("submitBtn").disabled = true;

  try {
    let nearbyForSearch = cachedNearbyStops;
    if (!nearbyForSearch && originCoords) {
      nearbyForSearch = await fetchNearbyStops(originCoords[0], originCoords[1], 1200);
    }

    const res = await fetch("/api/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        origin,
        destination,
        includeFlight,
        preference,
        userNote,
        originCoords,
        nearbyStops: nearbyForSearch,
      }),
    });
    const data = await res.json();

    if (!res.ok) throw new Error(data.error || "検索に失敗しました");

    candidates = data.candidates;
    bestId = data.bestRouteId;
    selectedId =
      (candidates.find((c) => c.routeId === bestId) || candidates[0])?.routeId || "";

    renderAgentReply(origin, destination, preference, shouldSpeak);
    renderCards();

    if ($("loadingState")) $("loadingState").classList.add("hidden");
    if ($("resultContainer")) $("resultContainer").classList.remove("hidden");
    if (window.innerWidth < 1024 && $("resultsSection")) {
      $("resultsSection").scrollIntoView({ behavior: "smooth" });
    }
  } catch (err) {
    if ($("loadingState")) $("loadingState").classList.add("hidden");
    if ($("errorState")) {
      $("errorState").textContent = "エラー: " + err.message;
      $("errorState").classList.remove("hidden");
    }
    setCharacterState("error", "ふむ、少し支障が生じたようじゃ。もう一度試すがよい。");
    if (handsFreeEnabled && currentMode === "voice") {
      sayShortPhrase("少し支障が生じたようじゃ。もう一度話しかけるがよい。", true);
    }
  } finally {
    if ($("submitBtn")) $("submitBtn").disabled = false;
  }
}