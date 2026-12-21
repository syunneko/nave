(function () {
  const STORAGE_KEY = "koinavi_character_v1";

  const CHARACTERS = {
    koi: {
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
      greeting: "うむ、よく来たな。下のボタンを押して話しかけるか、文字で尋ねるがよいぞ。",
      placeholder: "「近くの駅は？」「うどん屋ある？」「そこへ行きたい」など話しかけてみよ",
    },
    navi: {
      id: "navi",
      name: "案内ナビくん",
      sheetSrc: "./assets/NaviAI.png",
      // もし NaviAI.png が未配置・大文字小文字違いで表示されない場合の切り分け用
      fallbackSheetSrc: "./assets/KoiAI.png",
      cols: 8,
      rows: 4,
      transparentBlack: true,
      scaleRatio: 0.94,
      animations: null,
      pitch: 1.28,
      rate: 1.08,
      greeting: "やあ！案内ナビくんだよ。駅やカフェ、コンビニなど何でも聞いてね！",
      placeholder: "「近くの駅は？」「コーヒーある？」「そこへ行きたい」など話しかけてね",
    },
  };

  function loadInitialCharacterId() {
    try {
      const saved =
        sessionStorage.getItem(STORAGE_KEY) || localStorage.getItem(STORAGE_KEY);
      if (saved && CHARACTERS[saved]) return saved;
    } catch {
      // ignore
    }
    return "koi";
  }

  window.KoiCharacterStorageKey = STORAGE_KEY;
  window.KoiCharacters = CHARACTERS;

  window.KoiState = {
    characterId: loadInitialCharacterId(),
    coords: null,
    spots: [],
    allSpots: [],
    lastSpokenSpots: [],
    activeCategory: "all",
    history: [],
    isListening: false,
    isSpeaking: false,
    autoSpeak: true,
  };
})();