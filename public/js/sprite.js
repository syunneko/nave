(() => {
  const COLS = 8;
  const ROWS = 7;

  // 各セルの切り抜き調整（上は少し、下はある程度広げる）
  const CELL_INSET_X = 0.04;
  const CELL_INSET_TOP = 0.02;    // 上側のカット量（小さいほど上が広がる）
  const CELL_INSET_BOTTOM = 0.05; // 下側のカット量（小さいほど下が広がる）
  const CELL_OFFSET_Y = -0.04;    // マイナスで切り出し枠を少し上へシフト（下側を拾いやすくする）

  // 8x7 (全56コマ) スプライトシートの用途別フレーム配列 (row * 8 + col)
  const FRAME_GROUPS = {
    frontIdle: [0, 1, 2, 3, 4, 5, 6, 7],
    subtleShift: [8, 9, 10, 11, 12, 13, 14, 15],
    expressiveTurn: [16, 17, 18, 19, 20, 21, 22, 23],
    openMouthAction: [25, 26, 27, 28, 29, 30, 31],
    sideSwim: [32, 33, 34, 35, 36, 37, 38, 39],
    agileSwim: [40, 41, 42, 43, 44, 45, 46, 47],
    loopSwim: [48, 49, 50, 51, 52, 53, 54, 55],
  };

  function findTargetElements() {
    const canvasIds = [
      "koiCanvas",
      "characterCanvas",
      "koi-canvas",
      "character-canvas",
      "charCanvas",
      "spriteCanvas",
    ];
    const imgIds = [
      "koiSprite",
      "characterImg",
      "koi-sprite",
      "character-img",
      "charImg",
      "koiImg",
    ];

    let canvas = null;
    for (const id of canvasIds) {
      const el = document.getElementById(id);
      if (el && el.tagName === "CANVAS") {
        canvas = el;
        break;
      }
    }
    if (!canvas) {
      canvas = document.querySelector("canvas");
    }

    let imgEl = null;
    for (const id of imgIds) {
      const el = document.getElementById(id);
      if (el && el.tagName === "IMG") {
        imgEl = el;
        break;
      }
    }

    return { canvas, imgEl };
  }

  class KoiSpriteController {
    constructor(options = {}) {
      this.canvas = options.canvas || null;
      this.imgEl = options.imgEl || null;
      this.ctx = this.canvas ? this.canvas.getContext("2d") : null;

      this.state = "idle"; // "idle" | "listening" | "thinking" | "speaking" | "swimming"
      this.gesture = null; // "nod" | "excited" | "swim" | null
      this.gestureUntil = 0;

      this.frameIndex = 0;
      this.lastFrameTime = 0;
      this.frameInterval = 180;
      this.startTime = performance.now();
      this.loaded = false;

      this.image = new Image();
      this.image.src = options.src || "/koiAI.png";
      this.image.onload = () => {
        this.loaded = true;
        console.log(
          "[KoiSprite] loaded:",
          this.image.src,
          this.image.naturalWidth,
          this.image.naturalHeight
        );
      };
      this.image.onerror = (e) => {
        console.error("[KoiSprite] failed to load image:", this.image.src, e);
      };

      this._loop = this._loop.bind(this);
      requestAnimationFrame(this._loop);
    }

    bindElements(canvas, imgEl) {
      if (canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext("2d");
      }
      if (imgEl) {
        this.imgEl = imgEl;
      }
    }

    _syncCanvasSize() {
      if (!this.canvas) return;
      const rect = this.canvas.getBoundingClientRect();
      const targetW = Math.round(rect.width) || this.canvas.width;
      const targetH = Math.round(rect.height) || this.canvas.height;
      if (
        targetW > 0 &&
        targetH > 0 &&
        (this.canvas.width !== targetW || this.canvas.height !== targetH)
      ) {
        this.canvas.width = targetW;
        this.canvas.height = targetH;
      }
    }

    setState(nextState) {
      if (!nextState || this.state === nextState) return;
      this.state = nextState;
      this.lastFrameTime = 0;

      if (nextState === "speaking") {
        this.frameInterval = 110;
        this.triggerGesture("nod", 650);
      } else if (nextState === "thinking") {
        this.frameInterval = 210;
      } else if (nextState === "listening") {
        this.frameInterval = 150;
      } else if (nextState === "swimming") {
        this.frameInterval = 120;
      } else {
        this.frameInterval = 200;
      }
    }

    triggerGesture(gestureName = "nod", durationMs = 700) {
      this.gesture = gestureName;
      this.gestureUntil = performance.now() + durationMs;
    }

    _pickFrame(now) {
      const elapsedSec = (now - this.startTime) / 1000;

      if (this.gesture && now < this.gestureUntil) {
        if (this.gesture === "swim") {
          const pool = FRAME_GROUPS.loopSwim;
          return pool[Math.floor(now / 110) % pool.length];
        }
        if (this.gesture === "excited") {
          const pool = FRAME_GROUPS.openMouthAction;
          return pool[Math.floor(now / 110) % pool.length];
        }
      }

      if (this.state === "speaking") {
        const useOpenMouth = Math.sin(elapsedSec * 7.0) > -0.35;
        const pool = useOpenMouth
          ? FRAME_GROUPS.openMouthAction
          : FRAME_GROUPS.expressiveTurn;
        return pool[Math.floor(now / this.frameInterval) % pool.length];
      }

      if (this.state === "thinking") {
        const pool = FRAME_GROUPS.expressiveTurn;
        const wave = (Math.sin(elapsedSec * 1.9) + 1) * 0.5;
        const idx = Math.min(pool.length - 1, Math.floor(wave * pool.length));
        return pool[idx];
      }

      if (this.state === "listening") {
        const pool = FRAME_GROUPS.subtleShift;
        return pool[Math.floor(now / this.frameInterval) % pool.length];
      }

      if (this.state === "swimming") {
        const pools = [
          FRAME_GROUPS.sideSwim,
          FRAME_GROUPS.agileSwim,
          FRAME_GROUPS.loopSwim,
        ];
        const activePool = pools[Math.floor(elapsedSec / 3.5) % pools.length];
        return activePool[Math.floor(now / this.frameInterval) % activePool.length];
      }

      const cycle = elapsedSec % 6.0;
      if (cycle > 3.6 && cycle < 5.0) {
        const pool = FRAME_GROUPS.subtleShift;
        return pool[Math.floor(now / 260) % pool.length];
      }
      const pool = FRAME_GROUPS.frontIdle;
      return pool[Math.floor(now / 380) % pool.length];
    }

    _computeMotionTransform(now) {
      const t = (now - this.startTime) / 1000;
      let offsetY = Math.sin(t * 2.2) * 2.5;
      let offsetX = 0;
      let tiltDeg = Math.sin(t * 1.4) * 1.0;
      let scaleX = 1;
      let scaleY = 1;

      if (this.state === "listening") {
        offsetY = Math.sin(t * 4.0) * 2 - 1;
        tiltDeg = Math.sin(t * 2.8) * 2.2;
        scaleY = 1 + Math.sin(t * 4.0) * 0.012;
      } else if (this.state === "thinking") {
        offsetX = Math.sin(t * 1.7) * 2.5;
        offsetY = Math.cos(t * 2.0) * 2;
        tiltDeg = -3.0 + Math.sin(t * 2.0) * 1.8;
      } else if (this.state === "speaking") {
        const bounce = Math.abs(Math.sin(t * 8.2));
        offsetY = -bounce * 3.5 + Math.sin(t * 3.4) * 1.2;
        tiltDeg = Math.sin(t * 5.8) * 2.5;
        scaleX = 1 + Math.sin(t * 8.2) * 0.018;
        scaleY = 1 - Math.sin(t * 8.2) * 0.012;
      } else if (this.state === "swimming") {
        offsetX = Math.sin(t * 2.3) * 6;
        offsetY = Math.cos(t * 3.1) * 3.5;
        tiltDeg = Math.sin(t * 2.3) * 5;
      }

      if (this.gesture && now < this.gestureUntil) {
        const progress = 1 - (this.gestureUntil - now) / 700;
        if (this.gesture === "nod") {
          offsetY += Math.sin(progress * Math.PI * 2) * 3;
          tiltDeg += Math.sin(progress * Math.PI * 2) * 3;
        } else if (this.gesture === "excited") {
          offsetY -= Math.sin(progress * Math.PI) * 4;
          scaleX += Math.sin(progress * Math.PI) * 0.03;
          scaleY += Math.sin(progress * Math.PI) * 0.03;
        } else if (this.gesture === "swim") {
          offsetX += Math.sin(progress * Math.PI * 2) * 6;
          offsetY += Math.cos(progress * Math.PI * 2) * 3.5;
          tiltDeg += Math.sin(progress * Math.PI * 2) * 6;
        }
      } else if (this.gesture && now >= this.gestureUntil) {
        this.gesture = null;
      }

      return { offsetX, offsetY, tiltDeg, scaleX, scaleY };
    }

    _renderCanvas(frameIdx, motion) {
      if (!this.canvas || !this.ctx || !this.loaded) return;

      this._syncCanvasSize();

      const cellW = this.image.naturalWidth / COLS;
      const cellH = this.image.naturalHeight / ROWS;
      const col = frameIdx % COLS;
      const row = Math.floor(frameIdx / COLS) % ROWS;

      const padX = cellW * CELL_INSET_X;
      const padTop = cellH * CELL_INSET_TOP;
      const padBottom = cellH * CELL_INSET_BOTTOM;
      const shiftY = cellH * CELL_OFFSET_Y;

      const sx = col * cellW + padX;
      const sy = Math.max(0, row * cellH + padTop + shiftY);
      const sw = Math.max(1, cellW - padX * 2);
      const sh = Math.max(1, cellH - padTop - padBottom);

      const cw = this.canvas.width;
      const ch = this.canvas.height;
      if (cw <= 0 || ch <= 0) return;

      this.ctx.clearRect(0, 0, cw, ch);
      this.ctx.save();

      const centerX = cw * 0.5 + motion.offsetX;
      const centerY = ch * 0.52 + motion.offsetY;

      this.ctx.translate(centerX, centerY);
      this.ctx.rotate((motion.tiltDeg * Math.PI) / 180);
      this.ctx.scale(motion.scaleX, motion.scaleY);

      const drawRatio = Math.min((cw * 0.72) / sw, (ch * 0.72) / sh);
      const dw = sw * drawRatio;
      const dh = sh * drawRatio;

      this.ctx.drawImage(
        this.image,
        sx,
        sy,
        sw,
        sh,
        -dw * 0.5,
        -dh * 0.5,
        dw,
        dh
      );

      this.ctx.restore();
    }

    _renderDomFallback(frameIdx, motion) {
      if (!this.imgEl) return;
      const col = frameIdx % COLS;
      const row = Math.floor(frameIdx / COLS) % ROWS;
      this.imgEl.dataset.frame = String(frameIdx);
      this.imgEl.dataset.row = String(row);
      this.imgEl.dataset.col = String(col);
      this.imgEl.style.transform = `translate3d(${motion.offsetX.toFixed(1)}px, ${motion.offsetY.toFixed(1)}px, 0) rotate(${motion.tiltDeg.toFixed(1)}deg) scale(${motion.scaleX.toFixed(3)}, ${motion.scaleY.toFixed(3)})`;
    }

    _loop(now) {
      if (!this.canvas && !this.imgEl) {
        const found = findTargetElements();
        if (found.canvas || found.imgEl) {
          this.bindElements(found.canvas, found.imgEl);
        }
      }

      if (now - this.lastFrameTime >= this.frameInterval) {
        this.lastFrameTime = now;
        this.frameIndex = this._pickFrame(now);
      }

      const motion = this._computeMotionTransform(now);
      this._renderCanvas(this.frameIndex, motion);
      this._renderDomFallback(this.frameIndex, motion);

      requestAnimationFrame(this._loop);
    }
  }

  const initial = findTargetElements();
  const controller = new KoiSpriteController({
    src: window.KOI_SPRITE_SRC || "/koiAI.png",
    canvas: initial.canvas,
    imgEl: initial.imgEl,
  });

  window.addEventListener("DOMContentLoaded", () => {
    const found = findTargetElements();
    controller.bindElements(found.canvas, found.imgEl);
  });

  window.KoiSprite = controller;
  window.setKoiState = (state) => controller.setState(state);
  window.setCharacterState = (state) => controller.setState(state);
  window.triggerKoiGesture = (gesture, ms) => controller.triggerGesture(gesture, ms);
})();