window.addEventListener("DOMContentLoaded", () => {
  if ($("tabVoiceBtn")) $("tabVoiceBtn").onclick = () => switchScreen("voice");
  if ($("tabInputBtn")) $("tabInputBtn").onclick = () => switchScreen("input");

  if ($("handsFreeToggle")) {
    $("handsFreeToggle").onchange = (e) => syncHandsFree(e.target.checked);
  }
  if ($("modalHandsFree")) {
    $("modalHandsFree").onchange = (e) => syncHandsFree(e.target.checked);
  }

  if ($("openSettingsBtn")) $("openSettingsBtn").onclick = openSettingsModal;
  if ($("openSettingsInlineBtn")) $("openSettingsInlineBtn").onclick = openSettingsModal;
  if ($("closeSettingsBtn")) $("closeSettingsBtn").onclick = closeSettingsModal;
  if ($("saveSettingsBtn")) $("saveSettingsBtn").onclick = saveSettingsModal;

  if ($("speakBtn")) {
    $("speakBtn").onclick = () => (isSpeaking ? stopSpeech() : speakGuide());
  }
  if ($("stopSpeakBtn")) {
    $("stopSpeakBtn").onclick = stopSpeech;
  }

  if ($("gpsBtn")) $("gpsBtn").onclick = fetchGpsOrigin;
  if ($("origin")) {
    $("origin").oninput = () => {
      originCoords = null;
      cachedNearbyStops = null;
      if ($("gpsStatus")) $("gpsStatus").classList.add("hidden");
    };
  }
  if ($("swapBtn")) {
    $("swapBtn").onclick = () => {
      if ($("origin") && $("destination")) {
        [$("origin").value, $("destination").value] = [
          $("destination").value,
          $("origin").value,
        ];
      }
      originCoords = null;
      cachedNearbyStops = null;
      if ($("gpsStatus")) $("gpsStatus").classList.add("hidden");
    };
  }

  if ($("voiceSearchBtn")) $("voiceSearchBtn").onclick = startVoice;
  if ($("searchForm")) $("searchForm").onsubmit = submitRouteSearch;

  if ($("charKoiBtn")) {
    $("charKoiBtn").onclick = () => window.switchCharacter("koi", true);
  }
  if ($("charRoboBtn")) {
    $("charRoboBtn").onclick = () => window.switchCharacter("robo", true);
  }

  resolveCharSpriteImage(currentCharId);
  updateSettingsSummary();
  setCharacterState("idle", getCharProfile().greeting);
});