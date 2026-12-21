(function () {
  const CHARACTER_STORAGE_KEY = "koinavi_character_v1";

  const CHARACTER_PROFILES = {
    koi: {
      id: "koi",
      name: "長老・錦鯉",
      shortLabel: "錦鯉",
      sheetSrc: "./assets/KoiAI.png",
      cols: 8,
      rows: 4,
      transparentBlack: true,
      scaleRatio: 0.94,
      animations: {
        idle: [0, 1, 2, 3, 4, 5, 6, 7],
        thinking: [8, 9, 10, 11, 12, 13, 14, 15],
        speaking: [16, 17, 18, 19, 20, 21, 22, 23],
        excited: [24, 25, 26, 27, 28, 29, 30, 31],
      },
      pitch: 0.85,
      rate: 0.98,
      greeting: "うむ、よく来たな。下のボタンを押して話しかけるか、文字で尋ねるがよいぞ。",
      placeholder: "「近くの駅は？」「うどん屋ある？」「そこへ行きたい」など話しかけてみよ",
    },
    navi: {
      id: "navi",
      name: "案内ナビくん",
      shortLabel: "ナビくん",
      sheetSrc: "./assets/naviAI.png",
      cols: 8,
      rows: 4,
      transparentBlack: true,
      scaleRatio: 0.88,
      animations: {
        idle: [0, 1, 2, 1, 0, 6, 0, 1],
        thinking: [8, 9, 10, 11, 10, 9],
        speaking: [16, 17, 18, 19, 18, 17, 20, 17],
        excited: [18, 19, 21, 22, 19, 18],
      },
      pitch: 1.28,
      rate: 1.08,
      greeting: "ナビ起動！駅やうどん、コーヒー、ルート案内まで任せてね。",
      placeholder: "「近くの駅は？」「コーヒーどこ？」「そこへ行きたい」など話しかけてね",
    },
  };

  function loadInitialCharacterId() {
    try {
      const saved =
        sessionStorage.getItem(CHARACTER_STORAGE_KEY) ||
        localStorage.getItem(CHARACTER_STORAGE_KEY);
      if (saved && CHARACTER_PROFILES[saved]) return saved;
    } catch {
      // ignore
    }
    return "koi";
  }

  window.KoiCharacters = CHARACTER_PROFILES;
  window.KoiCharacterStorageKey = CHARACTER_STORAGE_KEY;

  window.KoiState = {
    characterId: loadInitialCharacterId(),
    coords: null,
    spots: [],
    lastSpokenSpots: [],
    activeCategory: "all",
    history: [],
    isListening: false,
    isSpeaking: false,
    autoSpeak: true,
  };
})();