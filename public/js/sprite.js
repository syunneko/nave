(() => {
  const COLS = 8;
  const ROWS = 7;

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

      // idle: 正面〜わずかな角度変化をゆったり切り替え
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
      let offsetY = Math.sin(t * 2.2) * 5;
      let offsetX = 0;
      let tiltDeg = Math.sin(t * 1.4) * 1.5;
      let scaleX = 1;
      let scaleY = 1;

      if (this.state === "listening") {
        offsetY = Math.sin(t * 4.0) * 3.5 - 3;
        tiltDeg = Math.sin(t * 2.8) * 3.0;
        scaleY = 1 + Math.sin(t * 4.0) * 0.02;
      } else if (this.state === "thinking") {
        offsetX = Math.sin(t * 1.7) * 4.5;
        offsetY = Math.cos(t * 2.0) * 3;
        tiltDeg = -4.0 + Math.sin(t * 2.0) * 2.5;
      } else if (this.state === "speaking") {
        const bounce = Math.abs(Math.sin(t * 8.2));
        offsetY = -bounce * 8 + Math.sin(t * 3.4) * 2;
        tiltDeg = Math.sin(t * 5.8) * 3.5;
        scaleX = 1 + Math.sin(t * 8.2) * 0.025;
        scaleY = 1 - Math.sin(t * 8.2) * 0.02;
      } else if (this.state === "swimming") {
        offsetX = Math.sin(t * 2.3) * 14;
        offsetY = Math.cos(t * 3.1) * 9;
        tiltDeg = Math.sin(t * 2.3) * 10;
      }

      if (this.gesture && now < this.gestureUntil) {
        const progress = 1 - (this.gestureUntil - now) / 700;
        if (this.gesture === "nod") {
          offsetY += Math.sin(progress * Math.PI * 2) * 6;
          tiltDeg += Math.sin(progress * Math.PI * 2) * 5;
        } else if (this.gesture === "excited") {
          offsetY -= Math.sin(progress * Math.PI) * 12;
          scaleX += Math.sin(progress * Math.PI) * 0.06;
          scaleY += Math.sin(progress * Math.PI) * 0.06;
        } else if (this.gesture === "swim") {
          offsetX += Math.sin(progress * Math.PI * 2) * 16;
          offsetY += Math.cos(progress * Math.PI * 2) * 8;
          tiltDeg += Math.sin(progress * Math.PI * 2) * 12;
        }
      } else if (this.gesture && now >= this.gestureUntil) {
        this.gesture = null;
      }

      return { offsetX, offsetY, tiltDeg, scaleX, scaleY };
    }

    _renderCanvas(frameIdx, motion) {
      if (!this.canvas || !this.ctx || !this.loaded) return;

      const fw = this.image.naturalWidth / COLS;
      const fh = this.image.naturalHeight / ROWS;
      const col = frameIdx % COLS;
      const row = Math.floor(frameIdx / COLS) % ROWS;

      const cw = this.canvas.width;
      const ch = this.canvas.height;
      if (cw <= 0 || ch <= 0) return;

      this.ctx.clearRect(0, 0, cw, ch);
      this.ctx.save();

      const centerX = cw * 0.5 + motion.offsetX;
      const centerY = ch * 0.5 + motion.offsetY;

      this.ctx.translate(centerX, centerY);
      this.ctx.rotate((motion.tiltDeg * Math.PI) / 180);
      this.ctx.scale(motion.scaleX, motion.scaleY);

      const drawRatio = Math.min((cw * 0.88) / fw, (ch * 0.88) / fh);
      const dw = fw * drawRatio;
      const dh = fh * drawRatio;

      this.ctx.drawImage(
        this.image,
        col * fw,
        row * fh,
        fw,
        fh,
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