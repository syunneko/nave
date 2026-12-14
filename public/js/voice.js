function pickRobotJapaneseVoice() {
  if (!("speechSynthesis" in window)) return null;
  if (cachedCuteVoice) return cachedCuteVoice;

  const voices = speechSynthesis.getVoices() || [];
  const jaVoices = voices.filter((v) => /ja(-|_)?JP/i.test(v.lang));
  if (!jaVoices.length) return null;

  const preferredKeywords =
    currentCharId === "koi"
      ? [
          /ichiro/i,
          /otoya/i,
          /kenji/i,
          /google\s*日本語/i,
          /espeak/i,
          /haruka/i,
        ]
      : [
          /google\s*日本語/i,
          /espeak/i,
          /robot/i,
          /haruka/i,
          /sayaka/i,
          /kyoko/i,
        ];

  for (const pat of preferredKeywords) {
    const matched = jaVoices.find((v) => pat.test(v.name));
    if (matched) {
      cachedCuteVoice = matched;
      return matched;
    }
  }

  cachedCuteVoice = jaVoices[0];
  return cachedCuteVoice;
}

if ("speechSynthesis" in window) {
  speechSynthesis.onvoiceschanged = () => {
    cachedCuteVoice = null;
    pickRobotJapaneseVoice();
  };
}

function buildConciseSpeechChunks(rawText) {
  const styled = toElderSpeechStyle(rawText);
  const cleaned = styled
    .replace(/（[^）]*）/g, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/[♪♡★☆・]+/g, " ")
    .replace(/ピピッ/g, "")
    .replace(/ぷくぷく/g, "")
    .replace(/([0-9０-９]+)分/g, "$1ふん")
    .replace(/([0-9０-９]+)円/g, "$1えん")
    .replace(/[〜～]+/g, "から")
    .replace(/[！!]+/g, "。")
    .replace(/\n+/g, "。")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return [];

  const rawSentences = cleaned
    .split("。")
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks = [];
  let totalLen = 0;

  for (const sentence of rawSentences) {
    const subParts =
      sentence.length > 40
        ? sentence
            .split("、")
            .map((p) => p.trim())
            .filter(Boolean)
        : [sentence];

    for (const part of subParts) {
      const clipped = part.length > 44 ? `${part.slice(0, 42)}。` : `${part}。`;
      if (chunks.length >= 3 || totalLen + clipped.length > 105) {
        return chunks;
      }
      chunks.push(clipped);
      totalLen += clipped.length;
    }
  }

  return chunks;
}

function sayShortPhrase(phrase, continueListeningAfter = false) {
  if (!("speechSynthesis" in window) || !phrase) return;
  const chunks = buildConciseSpeechChunks(phrase);
  if (!chunks.length) return;

  const joinedKey = chunks.join("");
  if (isSpeaking && joinedKey === lastSpokenPhrase) {
    return;
  }

  clearTimeout(speechQueueTimer);
  speechSynthesis.cancel();
  lastSpokenPhrase = joinedKey;

  cachedCuteVoice = null;
  const targetVoice = pickRobotJapaneseVoice();
  const profile = getCharProfile();
  let index = 0;

  const speakNextChunk = () => {
    if (index >= chunks.length) {
      stopSpeech();
      if (continueListeningAfter && handsFreeEnabled && currentMode === "voice") {
        setTimeout(() => {
          if (!isListening && !isSpeaking && currentMode === "voice") {
            startVoice();
          }
        }, 650);
      }
      return;
    }

    const utterance = new SpeechSynthesisUtterance(chunks[index]);
    if (targetVoice) utterance.voice = targetVoice;
    utterance.lang = "ja-JP";
    utterance.rate = profile.rate;
    utterance.pitch = profile.pitch;
    utterance.volume = 1.0;

    utterance.onstart = () => {
      isSpeaking = true;
      if ($("speakBtn")) $("speakBtn").textContent = "⏹️ 停止";
      if ($("speakingIndicator")) {
        $("speakingIndicator").classList.replace("hidden", "flex");
      }
      setCharacterState("speaking");
    };

    utterance.onend = () => {
      index += 1;
      speechQueueTimer = setTimeout(speakNextChunk, 320);
    };

    utterance.onerror = () => {
      stopSpeech();
    };

    speechSynthesis.speak(utterance);
  };

  speakNextChunk();
}

function stopSpeech() {
  clearTimeout(speechQueueTimer);
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  isSpeaking = false;
  lastSpokenPhrase = "";
  if ($("speakBtn")) $("speakBtn").textContent = "🔊 読み上げ";
  if ($("speakingIndicator")) $("speakingIndicator").classList.replace("flex", "hidden");
  if (!isListening) setCharacterState("idle");
}

function speakGuide() {
  if (!speechScript) return;
  sayShortPhrase(speechScript, handsFreeEnabled || stepNavActive);
}

async function handleCasualConversation(spokenText) {
  if (/(コイ|鯉|さかな|魚)(?:に変えて|にして|ロボ)/.test(spokenText)) {
    window.switchCharacter("koi", true);
    return;
  }
  if (/(ナビロボ|ロボット)(?:に変えて|にして)/.test(spokenText)) {
    window.switchCharacter("robo", true);
    return;
  }

  clearRouteState();

  const currentOriginBefore = $("origin") ? $("origin").value.trim() : "";
  setCharacterState(
    "thinking",
    `うむ、「${spokenText}」じゃな。よく聞いておるぞ。`
  );
  if ($("voiceStatus")) {
    $("voiceStatus").textContent = `${getCharProfile().name}が返答を考え中...`;
  }

  const isNearbyQuery = isNearbyOrInfoQuestion(spokenText);
  let nearbyData = { currentTimeJst: "", stations: [], busStops: [] };
  if (isNearbyQuery) {
    if (!originCoords && !currentOriginBefore) {
      await fetchGpsOrigin();
    }
    if (originCoords) {
      nearbyData = await fetchNearbyStops(originCoords[0], originCoords[1], 1200);
    }
  }

  const extractedDest = extractDestinationFromNearbyQuery(spokenText);
  if (extractedDest && $("destination") && !$("destination").value.trim()) {
    $("destination").value = extractedDest;
  }

  const currentOrigin = $("origin") ? $("origin").value.trim() : "";
  const currentDest =
    extractedDest || ($("destination") ? $("destination").value.trim() : "");

  const contextLines = [];
  if (currentOrigin) {
    contextLines.push(
      `ユーザーの現在地・出発地: ${currentOrigin}${
        originCoords ? ` (緯度${originCoords[0]}, 経度${originCoords[1]})` : ""
      }`
    );
  }

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: spokenText,
        history: chatHistory,
        activeRouteSummary: contextLines.join(" / "),
        originCoords,
        destinationHint: currentDest,
        nearbyStops: nearbyData,
      }),
    });
    const data = await res.json();
    const reply = toElderSpeechStyle(data.reply || "うむ、話しかけてくれて嬉しいぞ。");

    const st = nearbyData?.stations?.[0];
    const spokenSummary =
      isNearbyQuery && st
        ? `うむ、一番近い駅は${st.name}で、徒歩約${st.walkMinutes}分じゃ。`
        : reply;

    chatHistory.push({ role: "user", text: spokenText });
    chatHistory.push({ role: "assistant", text: reply });
    if (chatHistory.length > 12) chatHistory = chatHistory.slice(-12);

    speechScript = spokenSummary;
    setCharacterState("idle", reply);

    if ($("resultContainer") && !$("resultContainer").classList.contains("hidden")) {
      if ($("userQueryBubble")) $("userQueryBubble").textContent = `「${spokenText}」`;
      if ($("aiReplyLead")) $("aiReplyLead").textContent = reply;
    }

    if (isNearbyQuery) {
      renderNearbyStopsBox(spokenText, reply, nearbyData, currentDest);
    }

    if (currentMode === "voice") {
      sayShortPhrase(speechScript, handsFreeEnabled);
    }
  } catch {
    const fallback = "ふむ、うまく繋がらなかったようじゃ。もう一度話しかけるがよい。";
    speechScript = fallback;
    setCharacterState("error", fallback);
    if (currentMode === "voice") {
      sayShortPhrase(fallback, handsFreeEnabled);
    }
  }
}

function setListening(active) {
  isListening = active;
  if ($("voiceSearchBtn")) {
    $("voiceSearchBtn").classList.toggle("mic-listening", active);
    $("voiceSearchBtn").textContent = active
      ? "⏹️ 聞き取りを止める"
      : "🎙️ ボタンを押して話しかける";
  }

  if (active) {
    const promptBubble = stepNavActive
      ? "着いたら「着いたぞ」、変更なら「〇〇に変えて」と申すがよい。"
      : "うむ、遠慮なく話しかけるがよい。";
    setCharacterState("listening", promptBubble);
    if ($("voiceBox")) $("voiceBox").classList.remove("hidden");
    if ($("voiceStatus")) $("voiceStatus").textContent = "🎙️ 話しかけてください...";
    if ($("voiceText")) $("voiceText").textContent = "";
  } else if (!isSpeaking) {
    setCharacterState("idle");
  }
}

function startVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    if ($("voiceBox")) $("voiceBox").classList.remove("hidden");
    if ($("voiceStatus")) $("voiceStatus").textContent = "未対応ブラウザです";
    if ($("voiceText")) $("voiceText").textContent = "Chrome や Safari をご利用ください。";
    setCharacterState(
      "error",
      "すまぬ、この器では音声の聞き取りがかなわぬようじゃ。"
    );
    return;
  }
  if (isListening && recognition) {
    syncHandsFree(false);
    return recognition.stop();
  }
  stopSpeech();

  let finalStr = "";
  if ($("voiceText")) $("voiceText").textContent = "";

  recognition = new SR();
  recognition.lang = "ja-JP";
  recognition.interimResults = true;

  recognition.onstart = () => {
    finalStr = "";
    setListening(true);
  };
  recognition.onresult = (e) => {
    let interim = "";
    let latestFinal = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) latestFinal += t;
      else interim += t;
    }
    if (latestFinal) finalStr = latestFinal;
    if ($("voiceText")) $("voiceText").textContent = finalStr || interim;
  };
  recognition.onerror = () => {
    setListening(false);
    if ($("voiceStatus")) {
      $("voiceStatus").textContent = "聞き取れませんでした。もう一度話しかけてください。";
    }
    setCharacterState("error", "ふむ、少し聞き取りづらかったようじゃ。もう一度申すがよい。");
  };
  recognition.onend = async () => {
    setListening(false);
    const spoken = (finalStr || ($("voiceText") ? $("voiceText").textContent : "")).trim();
    if (!spoken) return;

    if (stepNavActive && isArrivalReport(spoken)) {
      if ($("userQueryBubble")) $("userQueryBubble").textContent = `「${spoken}」`;
      presentStep(currentStepIndex + 1, true);
      return;
    }

    const p = parseVoice(spoken);
    const changingMidway = stepNavActive && isRouteChangeRequest(spoken);

    if (p.from && $("origin")) {
      $("origin").value = p.from;
      originCoords = null;
      cachedNearbyStops = null;
    }

    if (!isTransitIntent(spoken) || (!p.to && !changingMidway)) {
      await handleCasualConversation(spoken);
      return;
    }

    if ($("voiceStatus")) {
      $("voiceStatus").textContent = `${getCharProfile().name}が一番近い駅と料金を調べて案内中...`;
    }
    const helpMode = isStepHelpRequest(spoken);

    if (changingMidway) {
      setCharacterState("thinking", "うむ、心得たぞ。条件を変えて調べ直そう。");
    } else {
      setCharacterState("thinking", `うむ、「${spoken}」じゃな。駅と料金を調べておるぞ。`);
    }

    if (p.to && $("destination")) $("destination").value = p.to;

    if (p.useGps || (!changingMidway && !p.from && !($("origin") && $("origin").value.trim()))) {
      await fetchGpsOrigin();
    }

    if ($("userNote")) {
      $("userNote").value = p.transportHint ? `${spoken}（${p.transportHint}）` : spoken;
    }
    stepNavActive = changingMidway || helpMode || true;
    currentStepIndex = 0;
    autoSpeak = true;
    if ($("searchForm")) $("searchForm").requestSubmit();
  };
  recognition.start();
}