(() => {
  const $ = (id) => document.getElementById(id);

  let recognition = null;
  let isRecognizing = false;
  let lastTranscript = "";
  let voiceMode = "normal"; // "normal" | "short"
  let inputMode = "hybrid"; // "hybrid" | "text"

  function appendChatMessage(role, text) {
    const log = $("chatLog");
    if (!log || !text) return;

    const item = document.createElement("div");
    item.className = `chat-msg ${
      role === "user" ? "chat-msg-user" : "chat-msg-assistant"
    }`;
    item.textContent = text;
    log.appendChild(item);
    log.scrollTop = log.scrollHeight;
  }

  function setLatestReply(text) {
    const el = $("latestReplyText");
    if (el && text) {
      el.textContent = text;
    }
  }

  function updateSettingsSummary() {
    if ($("settingsSummaryVoice")) {
      $("settingsSummaryVoice").textContent =
        voiceMode === "short" ? "かんたん短文読み上げ" : "標準読み上げ";
    }
    if ($("settingsSummaryInput")) {
      $("settingsSummaryInput").textContent =
        inputMode === "text" ? "テキスト中心" : "音声＋テキスト";
    }
    const charName =
      typeof window.isProSubscriber === "function"
        ? localStorage.getItem("navirobo_char_id") === "robo"
          ? "ナビロボ"
          : "コイロボ"
        : "コイロボ";
    if ($("charKoiBtn")) {
      $("charKoiBtn").classList.toggle("btn-primary", charName === "コイロボ");
      $("charKoiBtn").classList.toggle("btn-secondary", charName !== "コイロボ");
    }
    if ($("charRoboBtn")) {
      $("charRoboBtn").classList.toggle("btn-primary", charName === "ナビロボ");
      $("charRoboBtn").classList.toggle("btn-secondary", charName !== "ナビロボ");
    }
  }

  window.updateSettingsSummary = updateSettingsSummary;

  function setupSpeechRecognition() {
    const SpeechRec =
      window.SpeechRecognition || window.webkitSpeechRecognition || null;
    if (!SpeechRec) return null;

    const rec = new SpeechRec();
    rec.lang = "ja-JP";
    rec.interimResults = false;
    rec.maxAlternatives = 1;

    rec.onstart = () => {
      isRecognizing = true;
      if (typeof isListening !== "undefined") {
        // eslint-disable-next-line no-global-assign
        isListening = true;
      }
      if ($("voiceBtn")) {
        $("voiceBtn").textContent = "🛑 聞き取り中...";
      }
      if (typeof setCharacterState === "function") {
        setCharacterState("listening", "お主の声を聞いておるぞ。行き先を話すのじゃ。");
      }
    };

    rec.onresult = (event) => {
      const transcript =
        event?.results?.[0]?.[0]?.transcript?.trim() || "";
      if (transcript) {
        lastTranscript = transcript;
        if ($("chatInput")) $("chatInput").value = transcript;
        sendMessageToAssistant(transcript, "voice");
      }
    };

    rec.onerror = () => {
      isRecognizing = false;
      if ($("voiceBtn")) $("voiceBtn").textContent = "🎤 音声で話す";
      if (typeof setCharacterState === "function") {
        setCharacterState("idle", "うまく聞き取れなかったのじゃ。もう一度試してほしい。");
      }
    };

    rec.onend = () => {
      isRecognizing = false;
      if ($("voiceBtn")) $("voiceBtn").textContent = "🎤 音声で話す";
      if (typeof isSpeaking !== "undefined" && !isSpeaking) {
        if (typeof setCharacterState === "function") {
          setCharacterState("idle");
        }
      }
    };

    return rec;
  }

  window.startVoice = () => {
    if (!recognition) {
      recognition = setupSpeechRecognition();
    }
    if (!recognition) {
      alert("このブラウザは音声認識に対応していません。テキスト入力をご利用ください。");
      return;
    }
    if (isRecognizing) {
      recognition.stop();
      return;
    }
    try {
      recognition.start();
    } catch {
      // 連続呼び出し時の例外を無視
    }
  };

  async function sendMessageToAssistant(rawText, source = "text") {
    const text = String(rawText || "").trim();
    if (!text) return;

    if (typeof canUseService === "function" && !canUseService()) {
      if (typeof showSubscriptionPaywall === "function") {
        showSubscriptionPaywall(source === "voice");
      }
      return;
    }

    appendChatMessage("user", text);
    if ($("chatInput")) $("chatInput").value = "";

    if (typeof setCharacterState === "function") {
      setCharacterState("thinking", "経路と案内を確認しておるぞ。少し待つのじゃ...");
    }

    const headers =
      typeof window.getApiHeaders === "function"
        ? window.getApiHeaders()
        : { "Content-Type": "application/json" };

    const charId = localStorage.getItem("navirobo_char_id") || "koi";

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers,
        body: JSON.stringify({
          message: text,
          characterId: charId,
          source,
          voiceMode,
        }),
      });

      const data = await res.json().catch(() => ({}));

      if (res.status === 402 || data?.paywallRequired) {
        if (typeof showSubscriptionPaywall === "function") {
          showSubscriptionPaywall(source === "voice");
        }
        return;
      }

      if (!res.ok) {
        const errMsg =
          data?.message || data?.error || `通信エラー（HTTP ${res.status}）`;
        appendChatMessage("assistant", errMsg);
        setLatestReply(errMsg);
        if (typeof setCharacterState === "function") {
          setCharacterState("error", errMsg);
        }
        return;
      }

      if (typeof recordServiceUsage === "function") {
        recordServiceUsage(data?.remainingFreeCount);
      }

      const replyText =
        data?.reply ||
        data?.message ||
        "案内情報を取得したのじゃ。画面の案内を確認するがよい。";

      appendChatMessage("assistant", replyText);
      setLatestReply(replyText);

      const handledSteps =
        typeof window.handleServerRoutePlan === "function" &&
        window.handleServerRoutePlan(data);

      if (!handledSteps) {
        if (typeof setCharacterState === "function") {
          setCharacterState("speaking", replyText);
        }
        if (typeof sayShortPhrase === "function") {
          sayShortPhrase(replyText, false);
        }
      }
    } catch (err) {
      const msg = `サーバーとの通信に失敗しました: ${err?.message || err}`;
      appendChatMessage("assistant", msg);
      setLatestReply(msg);
      if (typeof setCharacterState === "function") {
        setCharacterState("error", "通信エラーが起きたのじゃ。サーバー起動を確認してほしい。");
      }
    }
  }

  function bindEvents() {
    const charKoiBtn = $("charKoiBtn");
    if (charKoiBtn) {
      charKoiBtn.addEventListener("click", () => {
        if (typeof window.switchCharacter === "function") {
          window.switchCharacter("koi", true);
        }
        updateSettingsSummary();
      });
    }

    const charRoboBtn = $("charRoboBtn");
    if (charRoboBtn) {
      charRoboBtn.addEventListener("click", () => {
        if (typeof window.switchCharacter === "function") {
          window.switchCharacter("robo", true);
        }
        updateSettingsSummary();
      });
    }

    const settingsToggleBtn = $("settingsToggleBtn");
    const settingsPanel = $("settingsPanel");
    if (settingsToggleBtn && settingsPanel) {
      settingsToggleBtn.addEventListener("click", () => {
        settingsPanel.classList.toggle("hidden");
      });
    }

    const saveSettingsBtn = $("saveSettingsBtn");
    if (saveSettingsBtn) {
      saveSettingsBtn.addEventListener("click", () => {
        const hf = $("handsFreeCheckbox");
        if (typeof handsFreeEnabled !== "undefined" && hf) {
          // eslint-disable-next-line no-global-assign
          handsFreeEnabled = Boolean(hf.checked);
        }
        updateSettingsSummary();
        if (settingsPanel) settingsPanel.classList.add("hidden");
        if (typeof setCharacterState === "function") {
          setCharacterState("idle", "設定を保存したぞ。いつでも話しかけるがよい。");
        }
      });
    }

    const voiceBtn = $("voiceBtn");
    if (voiceBtn) {
      voiceBtn.addEventListener("click", () => {
        window.startVoice();
      });
    }

    const speakBtn = $("speakBtn");
    if (speakBtn) {
      speakBtn.addEventListener("click", () => {
        if (
          typeof isSpeaking !== "undefined" &&
          isSpeaking &&
          typeof stopSpeech === "function"
        ) {
          stopSpeech();
          return;
        }
        const targetText =
          $("latestReplyText")?.textContent?.trim() ||
          $("charBubble")?.textContent?.trim() ||
          lastTranscript;
        if (targetText && typeof sayShortPhrase === "function") {
          sayShortPhrase(targetText, false);
        }
      });
    }

    const stopSpeakBtn = $("stopSpeakBtn");
    if (stopSpeakBtn) {
      stopSpeakBtn.addEventListener("click", () => {
        if (typeof stopSpeech === "function") {
          stopSpeech();
        }
      });
    }

    const chatForm = $("chatForm");
    if (chatForm) {
      chatForm.addEventListener("submit", (e) => {
        e.preventDefault();
        const input = $("chatInput");
        if (!input) return;
        sendMessageToAssistant(input.value, "text");
      });
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    bindEvents();
    updateSettingsSummary();
    appendChatMessage(
      "assistant",
      "出発地と目的地を入力するか、マイクボタンを押して話しかけてください。"
    );
  });
})();