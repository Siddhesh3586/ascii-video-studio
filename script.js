'use strict';

/* ============================================================
   GlyphCast — ASCII Video Studio
   Original in-browser implementation: sample a frame to a grid,
   map each cell's luminance to a character, draw glyphs on canvas.
   Video / camera / image never leave the browser.
   ============================================================ */

var CHARSETS = {
  classic: '@%#*+=-:. ',
  blocks: '█▓▒░ ',
  binary: '10',
  dots: '●•· ',
  code: '</>{}[]#*+='
};

var COLOUR_MODES = {
  green:     { bg: '#06110a', fg: '#52e88a', darkOnLight: false },
  amber:     { bg: '#150e04', fg: '#ffb340', darkOnLight: false },
  newsprint: { bg: '#f3ead8', fg: '#221d16', darkOnLight: true },
  colour:    { bg: '#0a0a0c', fg: null,      darkOnLight: false },
  gray:      { bg: '#0c0c0e', fg: '#e8e6df', darkOnLight: false }
};

var PRESETS = {
  matrix:    { charset: 'classic', colour: 'green',     cols: 120, colsMobile: 84, contrast: 130 },
  amber:     { charset: 'blocks',  colour: 'amber',     cols: 84,  colsMobile: 72, contrast: 120 },
  newsprint: { charset: 'classic', colour: 'newsprint', cols: 130, colsMobile: 88, contrast: 125 },
  colourpop: { charset: 'blocks',  colour: 'colour',    cols: 110, colsMobile: 76, contrast: 115 }
};

function presetCols(name, isMobile) {
  var preset = PRESETS[name];
  if (!preset) return isMobile ? 76 : 110;
  return isMobile ? preset.colsMobile : preset.cols;
}

/* Character cells are taller than wide; this ratio keeps the
   ASCII output at the source's true aspect ratio. */
var CELL_W = 9;
var CELL_H = 16;
var CELL_RATIO = CELL_W / CELL_H; /* 0.5625 */
var MAX_ROWS = 200;
var FPS_CAP_DESKTOP = 30;
var FPS_CAP_MOBILE = 24;
var MIN_AUTO_COLS = 56;
var AUTO_STEP = 12;
/* Total rendered-cell budget: portrait sources have many more rows,
   so columns alone do not bound the cost. Effective columns are also
   capped so cols*rows stays within budget (phone / desktop). */
var CELL_BUDGET_MOBILE = 3600;
var CELL_BUDGET_DESKTOP = 6500;

/* ---------- pure helpers (unit-tested in Node) ---------- */

function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

function luminance(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function adjustValue(v, contrast, brightness) {
  return clamp(((v / 255 - 0.5) * (contrast / 100) + 0.5) * 255 + brightness, 0, 255);
}

/* Density 1 = densest glyph, 0 = sparsest.
   Light-on-dark modes: bright pixels get dense glyphs.
   Dark-on-light (newsprint): dark pixels get dense ink.
   Invert flips either way. */
function densityFor(lum, invert, darkOnLight) {
  var t = clamp(lum, 0, 255) / 255;
  if (darkOnLight) t = 1 - t;
  if (invert) t = 1 - t;
  return t;
}

function charForDensity(density, charsetStr) {
  var idx = Math.round((1 - clamp(density, 0, 1)) * (charsetStr.length - 1));
  return charsetStr.charAt(idx);
}

function charForLuminance(lum, charsetKey, invert, darkOnLight) {
  var set = CHARSETS[charsetKey] || CHARSETS.classic;
  return charForDensity(densityFor(lum, invert, darkOnLight), set);
}

function rowsFor(cols, srcW, srcH) {
  if (!srcW || !srcH) return Math.max(1, Math.round(cols * CELL_RATIO));
  return clamp(Math.round(cols * (srcH / srcW) * CELL_RATIO), 1, MAX_ROWS);
}

/* Largest column count <= requested whose grid fits the cell budget
   for this source aspect. Portrait 9:16 at 76 cols would be 76x76 =
   5776 cells; on a phone budget of 3600 this returns 60 (60x60). */
function colsWithinCellBudget(requestedCols, srcW, srcH, cellBudget) {
  if (!srcW || !srcH || !cellBudget) return requestedCols;
  var factor = (srcH / srcW) * CELL_RATIO; /* rows per column */
  var cols = Math.min(requestedCols, Math.floor(Math.sqrt(cellBudget / factor)));
  if (cols < 1) cols = 1;
  while (cols > 1 && cols * rowsFor(cols, srcW, srcH) > cellBudget) cols--;
  while (cols < requestedCols &&
      (cols + 1) * rowsFor(cols + 1, srcW, srcH) <= cellBudget) cols++;
  return cols;
}

/* 256-entry lookup table so the render loop never calls
   adjustValue() per cell; rebuilt only when sliders change. */
function buildAdjustLut(contrast, brightness) {
  var lut = new Uint8ClampedArray(256);
  for (var i = 0; i < 256; i++) lut[i] = adjustValue(i, contrast, brightness);
  return lut;
}

/* Adaptive quality: step effective columns down when FPS stays low,
   back up toward the user's target when there is headroom. Pure so it
   can be unit-tested; the loop supplies the streak durations. */
function nextEffectiveCols(effective, target, fps, lowStreakMs, highStreakMs, fpsCap) {
  var highMark = (fpsCap || FPS_CAP_DESKTOP) * 0.92;
  if (fps < 18 && lowStreakMs >= 2000 && effective > MIN_AUTO_COLS) {
    return Math.max(MIN_AUTO_COLS, effective - AUTO_STEP);
  }
  if (fps > highMark && highStreakMs >= 4000 && effective < target) {
    return Math.min(target, effective + AUTO_STEP);
  }
  return effective;
}

function formatTime(sec) {
  if (!isFinite(sec) || sec < 0) return '0:00';
  var m = Math.floor(sec / 60);
  var s = Math.floor(sec % 60);
  return m + ':' + (s < 10 ? '0' : '') + s;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    CHARSETS: CHARSETS, COLOUR_MODES: COLOUR_MODES, PRESETS: PRESETS,
    CELL_RATIO: CELL_RATIO, luminance: luminance, adjustValue: adjustValue,
    densityFor: densityFor, charForDensity: charForDensity,
    charForLuminance: charForLuminance, rowsFor: rowsFor, formatTime: formatTime,
    presetCols: presetCols, buildAdjustLut: buildAdjustLut,
    nextEffectiveCols: nextEffectiveCols, MIN_AUTO_COLS: MIN_AUTO_COLS,
    colsWithinCellBudget: colsWithinCellBudget,
    CELL_BUDGET_MOBILE: CELL_BUDGET_MOBILE,
    CELL_BUDGET_DESKTOP: CELL_BUDGET_DESKTOP
  };
}

/* ---------- browser app ---------- */

if (typeof document !== 'undefined') (function init() {
  function $(id) { return document.getElementById(id); }

  var stageCanvas = $('stageCanvas');
  var stageCtx = stageCanvas.getContext('2d');
  var stageBadge = $('stageBadge');
  var statSource = $('statSource'), statGrid = $('statGrid');
  var statFps = $('statFps'), statChars = $('statChars');
  var videoEl = $('videoEl'), cameraEl = $('cameraEl');
  var demoPlayBtn = $('demoPlayBtn');
  var videoInput = $('videoInput'), imageInput = $('imageInput');
  var videoDrop = $('videoDrop'), imageDrop = $('imageDrop');
  var videoError = $('videoError'), cameraError = $('cameraError'), imageError = $('imageError');
  var videoTransport = $('videoTransport');
  var playPauseBtn = $('playPauseBtn'), seekBar = $('seekBar'), timeLabel = $('timeLabel');
  var loopBtn = $('loopBtn'), muteBtn = $('muteBtn');
  var cameraBtn = $('cameraBtn'), mirrorBtn = $('mirrorBtn');
  var colsRange = $('colsRange'), contrastRange = $('contrastRange'), brightnessRange = $('brightnessRange');
  var colsOut = $('colsOut'), contrastOut = $('contrastOut'), brightnessOut = $('brightnessOut');
  var invertBtn = $('invertBtn');
  var snapshotBtn = $('snapshotBtn'), recordBtn = $('recordBtn'), copyBtn = $('copyBtn');
  var recordNote = $('recordNote'), exportMsg = $('exportMsg'), recordLink = $('recordLink');
  var recBadge = $('recBadge'), recBadgeTime = $('recBadgeTime');
  var smoothBadge = $('smoothBadge');
  var stageEl = $('stage');
  var stageWrapEl = document.querySelector('.stage-wrap');
  var previewToggleBtn = $('previewToggleBtn');

  var reducedMotion = window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  /* Phone-first defaults: small screen (or a low-memory device) starts
     at fewer columns and a steadier frame cap so video stays smooth. */
  var isSmallScreen = !!(window.matchMedia &&
    window.matchMedia('(max-width: 720px)').matches) ||
    (navigator.deviceMemory && navigator.deviceMemory <= 3);
  var fpsCap = isSmallScreen ? FPS_CAP_MOBILE : FPS_CAP_DESKTOP;
  var DEMO_W = isSmallScreen ? 480 : 640;
  var DEMO_H = isSmallScreen ? 270 : 360;

  var state = {
    source: 'demo',
    charset: 'classic',
    colour: 'green',
    cols: isSmallScreen ? 76 : 110,
    contrast: 110,
    brightness: 0,
    invert: false,
    preset: null,
    demoPlaying: !reducedMotion,
    mirror: true,
    loop: true
  };

  /* Restore saved settings (never media). v2: v1 saved 110 cols even on
     phones, which stuttered — migrate style choices from v1 but take the
     column default from the device. A v2 cols value is the user's own. */
  try {
    var savedV2 = JSON.parse(window.localStorage.getItem('glyphcast-settings-v2') || 'null');
    var saved = savedV2 ||
      JSON.parse(window.localStorage.getItem('glyphcast-settings-v1') || 'null');
    if (saved) {
      if (CHARSETS[saved.charset]) state.charset = saved.charset;
      if (COLOUR_MODES[saved.colour]) state.colour = saved.colour;
      if (savedV2 && saved.cols >= 60 && saved.cols <= 180) state.cols = saved.cols;
      if (saved.contrast >= 50 && saved.contrast <= 180) state.contrast = saved.contrast;
      if (saved.brightness >= -60 && saved.brightness <= 60) state.brightness = saved.brightness;
      state.invert = !!saved.invert;
      if (PRESETS[saved.preset]) state.preset = saved.preset;
    }
  } catch (e) { /* private mode etc. — defaults are fine */ }

  /* Effective columns actually rendered; auto quality may step this
     below the user's target (state.cols) to keep playback smooth. */
  var effectiveCols = state.cols;
  var renderedCols = 0; /* actual cols after the cell budget, set in render() */
  var lastStageBg = '';
  var videoLoaded = false;
  var lowStreakSince = 0, highStreakSince = 0, animatedSince = 0;

  function saveSettings() {
    try {
      window.localStorage.setItem('glyphcast-settings-v2', JSON.stringify({
        charset: state.charset, colour: state.colour, cols: state.cols,
        contrast: state.contrast, brightness: state.brightness,
        invert: state.invert, preset: state.preset
      }));
    } catch (e) { /* ignore */ }
  }

  /* offscreen canvases */
  var sampleCanvas = document.createElement('canvas');
  var sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  var demoCanvas = document.createElement('canvas');
  demoCanvas.width = DEMO_W; demoCanvas.height = DEMO_H;
  var demoCtx = demoCanvas.getContext('2d');

  var imageSource = null, imageName = '', imageUrl = null;
  var videoName = '', videoUrl = null;
  var cameraStream = null;
  var demoT = 0.6;
  var needsRender = true;
  var lastGrid = [], lastCols = 0, lastRows = 0;
  var fpsEma = 0, lastFrameAt = 0, lastStatsAt = 0, lastRenderAt = 0;
  var nextFrameAt = 0;
  var stageOnScreen = true;
  /* reused render buffers + caches (no per-frame allocation churn) */
  var rowBuffer = new Array(180);
  var adjustLut = null, lutContrast = null, lutBrightness = null;
  var charLut = null, charLutKey = '';
  var colourStyleCache = new Array(64);

  /* ---------- demo scene & placeholders ---------- */

  function drawDemoScene(t) {
    var c = demoCtx, W = 640, H = 360, i, x, y;
    /* scene is authored at 640x360, scaled to the (smaller) phone canvas */
    c.setTransform(DEMO_W / 640, 0, 0, DEMO_H / 360, 0, 0);
    c.fillStyle = '#11150f'; c.fillRect(0, 0, W, H);

    /* drifting brightness bars */
    for (i = 0; i < 7; i++) {
      var shade = 38 + i * 26;
      c.fillStyle = 'rgb(' + shade + ',' + (shade + 14) + ',' + shade + ')';
      var bw = 150 + i * 46;
      x = ((t * (14 + i * 7) + i * 130) % (W + bw)) - bw;
      c.fillRect(x, 26 + i * 46, bw, 20);
    }

    /* big drifting glyph */
    c.font = '700 230px ui-monospace, Menlo, Consolas, monospace';
    c.textBaseline = 'middle';
    c.fillStyle = 'rgba(242,236,221,0.88)';
    c.fillText('@', 52 + Math.sin(t * 0.55) * 26, 196 + Math.cos(t * 0.8) * 12);

    /* rotating ring of dots */
    var cx = 472, cy = 128;
    for (i = 0; i < 26; i++) {
      var a = (i / 26) * Math.PI * 2 + t * 0.9;
      var r = 66 + Math.sin(t * 2 + i) * 9;
      var bright = 120 + Math.round(120 * (0.5 + 0.5 * Math.sin(a * 2 + t * 3)));
      c.fillStyle = 'rgb(' + Math.round(bright * 0.45) + ',' + bright + ',' + Math.round(bright * 0.6) + ')';
      c.beginPath();
      c.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r * 0.82, 7.5, 0, Math.PI * 2);
      c.fill();
    }
    c.fillStyle = '#f2ecdd';
    c.beginPath(); c.arc(cx, cy, 13 + Math.sin(t * 3) * 3, 0, Math.PI * 2); c.fill();

    /* bouncing warm orb with glow */
    var ox = 330 + Math.sin(t * 0.7) * 150;
    var oy = 306 - Math.abs(Math.sin(t * 1.6)) * 128;
    /* layered glow circles — no per-frame gradient allocation */
    c.fillStyle = 'rgba(255,179,64,0.16)';
    c.beginPath(); c.arc(ox, oy, 96, 0, Math.PI * 2); c.fill();
    c.fillStyle = 'rgba(255,190,90,0.30)';
    c.beginPath(); c.arc(ox, oy, 62, 0, Math.PI * 2); c.fill();
    c.fillStyle = 'rgba(255,214,150,0.55)';
    c.beginPath(); c.arc(ox, oy, 42, 0, Math.PI * 2); c.fill();
    c.fillStyle = '#fff3da';
    c.beginPath(); c.arc(ox, oy, 30, 0, Math.PI * 2); c.fill();

    /* ground stripes */
    c.fillStyle = 'rgba(242,236,221,0.16)';
    for (i = 0; i < 12; i++) {
      x = ((i * 72 - t * 46) % (W + 72) + W + 72) % (W + 72) - 72;
      c.save(); c.translate(x, 336); c.transform(1, 0, -0.6, 1, 0, 0);
      c.fillRect(0, 0, 34, 16); c.restore();
    }
    y = 0; /* keep linters quiet */
  }

  function drawPlaceholder(symbol, line) {
    var c = demoCtx, W = 640, H = 360;
    c.setTransform(DEMO_W / 640, 0, 0, DEMO_H / 360, 0, 0);
    c.fillStyle = '#11150f'; c.fillRect(0, 0, W, H);
    c.strokeStyle = 'rgba(242,236,221,0.14)'; c.lineWidth = 2;
    c.strokeRect(36, 36, W - 72, H - 72);
    c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = '700 120px ui-monospace, Menlo, Consolas, monospace';
    c.fillStyle = 'rgba(242,236,221,0.92)';
    c.fillText(symbol, W / 2, H / 2 - 44);
    c.font = '600 34px -apple-system, "Segoe UI", Roboto, sans-serif';
    c.fillText(line, W / 2, H / 2 + 62);
    c.textAlign = 'left';
  }

  /* ---------- render engine ---------- */

  function currentSource() {
    if (state.source === 'video' && videoEl.readyState >= 2 && videoEl.videoWidth) {
      return { el: videoEl, w: videoEl.videoWidth, h: videoEl.videoHeight, animated: !videoEl.paused };
    }
    if (state.source === 'camera' && cameraStream && cameraEl.readyState >= 2 && cameraEl.videoWidth) {
      return { el: cameraEl, w: cameraEl.videoWidth, h: cameraEl.videoHeight, animated: true };
    }
    if (state.source === 'image' && imageSource) {
      return { el: imageSource, w: imageSource.naturalWidth, h: imageSource.naturalHeight, animated: false };
    }
    if (state.source === 'demo') {
      drawDemoScene(demoT);
      return { el: demoCanvas, w: DEMO_W, h: DEMO_H, animated: state.demoPlaying };
    }
    if (state.source === 'video') drawPlaceholder('▶', 'Video chuno');
    else if (state.source === 'camera') drawPlaceholder('◉', 'Camera start karo');
    else drawPlaceholder('▦', 'Photo chuno');
    return { el: demoCanvas, w: DEMO_W, h: DEMO_H, animated: false };
  }

  /* Contrast/brightness LUT, rebuilt only when a slider changes. */
  function ensureLut() {
    if (!adjustLut || lutContrast !== state.contrast ||
        lutBrightness !== state.brightness) {
      adjustLut = buildAdjustLut(state.contrast, state.brightness);
      lutContrast = state.contrast;
      lutBrightness = state.brightness;
    }
    return adjustLut;
  }

  /* Luminance (0-255) -> glyph, cached per charset + flip direction. */
  function ensureCharLut(mode) {
    var flip = state.invert !== mode.darkOnLight;
    var key = state.charset + (flip ? '|f' : '|n');
    if (charLutKey !== key) {
      var set = CHARSETS[state.charset];
      charLut = new Array(256);
      for (var i = 0; i < 256; i++) {
        charLut[i] = charForDensity(densityFor(i, state.invert, mode.darkOnLight), set);
      }
      charLutKey = key;
    }
    return charLut;
  }

  function colourStyle(key) {
    var style = colourStyleCache[key];
    if (!style) {
      var r = ((key >> 4) & 3) * 85;
      var g = ((key >> 2) & 3) * 85;
      var b = (key & 3) * 85;
      style = 'rgb(' + r + ',' + g + ',' + b + ')';
      colourStyleCache[key] = style;
    }
    return style;
  }

  function render() {
    var src = currentSource();
    var cols = colsWithinCellBudget(effectiveCols, src.w, src.h,
      isSmallScreen ? CELL_BUDGET_MOBILE : CELL_BUDGET_DESKTOP);
    if (cols !== renderedCols) {
      renderedCols = cols;
      updateQualityUI();
    }
    var rows = rowsFor(cols, src.w, src.h);
    var mode = COLOUR_MODES[state.colour];
    var lut = ensureLut();
    var chars = ensureCharLut(mode);
    var isColour = state.colour === 'colour';

    if (stageCanvas.width !== cols * CELL_W || stageCanvas.height !== rows * CELL_H) {
      stageCanvas.width = cols * CELL_W;
      stageCanvas.height = rows * CELL_H;
    }
    if (sampleCanvas.width !== cols || sampleCanvas.height !== rows) {
      sampleCanvas.width = cols;
      sampleCanvas.height = rows;
    }

    if (state.source === 'camera' && state.mirror && src.el === cameraEl) {
      sampleCtx.save();
      sampleCtx.translate(cols, 0);
      sampleCtx.scale(-1, 1);
      sampleCtx.drawImage(src.el, 0, 0, cols, rows);
      sampleCtx.restore();
    } else {
      sampleCtx.drawImage(src.el, 0, 0, cols, rows);
    }

    var data;
    try {
      data = sampleCtx.getImageData(0, 0, cols, rows).data;
    } catch (e) {
      return; /* tainted canvas should not happen for local sources */
    }

    if (lastStageBg !== mode.bg) {
      /* letterbox area around the contained canvas matches the mode */
      stageEl.style.background = mode.bg;
      lastStageBg = mode.bg;
    }
    stageCtx.globalAlpha = 1;
    stageCtx.fillStyle = mode.bg;
    stageCtx.fillRect(0, 0, stageCanvas.width, stageCanvas.height);
    stageCtx.font = '15px ui-monospace, Menlo, Consolas, monospace';
    stageCtx.textBaseline = 'top';
    if (!isColour) stageCtx.fillStyle = mode.fg;

    var grid = new Array(rows);
    for (var y = 0; y < rows; y++) {
      var rowBase = y * cols;
      if (!isColour) {
        /* Mono modes: ONE fillText per row at fixed alpha — glyph
           density already encodes brightness. This is the big win:
           rows of draw calls per frame instead of thousands of runs. */
        for (var x = 0; x < cols; x++) {
          var p = (rowBase + x) * 4;
          var lum = (54 * lut[data[p]] + 182 * lut[data[p + 1]] +
            19 * lut[data[p + 2]]) >> 8;
          rowBuffer[x] = chars[lum];
        }
        var rowText = rowBuffer.slice(0, cols).join('');
        grid[y] = rowText;
        stageCtx.fillText(rowText, 0, y * CELL_H + 1);
      } else {
        /* Full Colour: coarse 2-bit/channel quantization (64 colours,
           poster-style) + numeric run keys so runs actually batch;
           space-only runs are skipped. */
        var runText = '', runKey = -1, runStart = 0, runHasGlyph = false;
        var rowChars = '';
        for (var cx = 0; cx < cols; cx++) {
          var cp = (rowBase + cx) * 4;
          var r = lut[data[cp]], g = lut[data[cp + 1]], b = lut[data[cp + 2]];
          var clum = (54 * r + 182 * g + 19 * b) >> 8;
          var ch = chars[clum];
          rowChars += ch;
          var key = ((r >> 6) << 4) | ((g >> 6) << 2) | (b >> 6);
          if (key !== runKey) {
            if (runText && runHasGlyph) {
              stageCtx.fillStyle = colourStyle(runKey);
              stageCtx.fillText(runText, runStart * CELL_W, y * CELL_H + 1);
            }
            runText = ch; runKey = key; runStart = cx;
            runHasGlyph = ch !== ' ';
          } else {
            runText += ch;
            if (ch !== ' ') runHasGlyph = true;
          }
        }
        if (runText && runHasGlyph) {
          stageCtx.fillStyle = colourStyle(runKey);
          stageCtx.fillText(runText, runStart * CELL_W, y * CELL_H + 1);
        }
        grid[y] = rowChars;
      }
    }
    lastGrid = grid; lastCols = cols; lastRows = rows;
    return src.animated;
  }


  /* ---------- main loop ---------- */

  var scrubbing = false;

  /* Honest quality readout: slider shows the user's target columns;
     if auto quality stepped below it, say so plainly. */
  function updateQualityUI() {
    var shown = renderedCols ? Math.min(renderedCols, effectiveCols) : effectiveCols;
    if (shown < state.cols) {
      colsOut.textContent = state.cols + ' → ' + shown + ' cols (auto)';
      smoothBadge.textContent = 'Smooth mode · auto quality ' + shown + ' cols';
      smoothBadge.hidden = false;
    } else {
      colsOut.textContent = state.cols + ' cols';
      if (isSmallScreen) {
        smoothBadge.textContent = 'Smooth mode · ' + shown + ' cols';
        smoothBadge.hidden = false;
      } else {
        smoothBadge.hidden = true;
      }
    }
  }

  function resetAutoQuality() {
    effectiveCols = state.cols;
    lowStreakSince = 0; highStreakSince = 0; animatedSince = 0;
    updateQualityUI();
  }

  function adaptQuality(now) {
    if (!animatedSince) { animatedSince = now; return; }
    if (now - animatedSince < 1000 || !fpsEma) return; /* warm-up */
    if (fpsEma < 18) {
      if (!lowStreakSince) lowStreakSince = now;
      highStreakSince = 0;
    } else if (fpsEma > fpsCap * 0.92) {
      if (!highStreakSince) highStreakSince = now;
      lowStreakSince = 0;
    } else {
      lowStreakSince = 0; highStreakSince = 0;
    }
    var next = nextEffectiveCols(effectiveCols, state.cols, fpsEma,
      lowStreakSince ? now - lowStreakSince : 0,
      highStreakSince ? now - highStreakSince : 0, fpsCap);
    if (next !== effectiveCols) {
      effectiveCols = next;
      lowStreakSince = 0; highStreakSince = 0;
      updateQualityUI();
      needsRender = true;
    }
  }

  function loop(now) {
    window.requestAnimationFrame(loop);
    var interval = 1000 / fpsCap;

    /* Pause when tab hidden or stage scrolled offscreen. */
    if (document.hidden || !stageOnScreen) {
      nextFrameAt = now + interval;
      lastRenderAt = 0;
      lowStreakSince = 0; highStreakSince = 0; animatedSince = 0;
      return;
    }

    /* Accumulator pacing: steady cadence, no drift, no catch-up burst. */
    if (now < nextFrameAt) return;
    if (now - nextFrameAt > interval * 3) nextFrameAt = now + interval;
    else nextFrameAt += interval;
    var dt = lastFrameAt ? Math.min(0.1, (now - lastFrameAt) / 1000) : interval / 1000;
    lastFrameAt = now;

    if (state.source === 'demo' && state.demoPlaying) demoT += dt;

    var animated = state.source === 'camera' && !!cameraStream ||
      state.source === 'video' && !videoEl.paused && videoEl.readyState >= 2 ||
      state.source === 'demo' && state.demoPlaying;

    if (animated || needsRender) {
      render();
      needsRender = false;
      if (animated && lastRenderAt) {
        var inst = Math.min(60, 1000 / Math.max(1, now - lastRenderAt));
        fpsEma = fpsEma ? fpsEma * 0.85 + inst * 0.15 : inst;
      }
      lastRenderAt = now;
      if (animated) adaptQuality(now);
      else { animatedSince = 0; lowStreakSince = 0; highStreakSince = 0; }
    }

    if (state.source === 'video' && videoEl.duration && !scrubbing) {
      seekBar.value = String(Math.round((videoEl.currentTime / videoEl.duration) * 1000));
      timeLabel.textContent = formatTime(videoEl.currentTime) + ' / ' + formatTime(videoEl.duration);
    }

    if (now - lastStatsAt > 250) {
      lastStatsAt = now;
      statGrid.textContent = lastCols + ' × ' + lastRows;
      statChars.textContent = (lastCols * lastRows).toLocaleString('en-IN');
      statFps.textContent = animated && fpsEma ? String(Math.round(fpsEma)) : '—';
    }
  }

  /* ---------- UI sync ---------- */

  function syncChips(rowId, attr, value) {
    var chips = document.querySelectorAll('#' + rowId + ' .chip');
    chips.forEach(function (chip) {
      chip.setAttribute('aria-pressed', chip.getAttribute(attr) === value ? 'true' : 'false');
    });
  }

  function syncUI() {
    syncChips('presetRow', 'data-preset', state.preset || '');
    syncChips('charsetRow', 'data-charset', state.charset);
    syncChips('colourRow', 'data-colour', state.colour);
    colsRange.value = String(state.cols);
    contrastRange.value = String(state.contrast);
    brightnessRange.value = String(state.brightness);
    updateQualityUI();
    contrastOut.textContent = state.contrast + '%';
    brightnessOut.textContent = (state.brightness > 0 ? '+' : '') + state.brightness;
    invertBtn.setAttribute('aria-checked', state.invert ? 'true' : 'false');
  }

  function changed(clearPreset) {
    if (clearPreset) state.preset = null;
    syncUI(); saveSettings(); needsRender = true;
  }

  function setBadge(text, sourceLabel) {
    stageBadge.textContent = text;
    statSource.textContent = sourceLabel;
  }

  /* ---------- source tabs ---------- */

  function switchSource(name) {
    if (state.source === 'camera' && name !== 'camera' && cameraStream) stopCamera();
    if (state.source === 'video' && name !== 'video' && !videoEl.paused) videoEl.pause();
    state.source = name;
    document.querySelectorAll('.tab').forEach(function (tab) {
      var active = tab.getAttribute('data-source') === name;
      tab.classList.toggle('is-active', active);
      tab.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    ['demo', 'video', 'camera', 'image'].forEach(function (key) {
      var panel = $('panel-' + key);
      var active = key === name;
      panel.hidden = !active;
      panel.classList.toggle('is-active', active);
    });
    if (name === 'demo') setBadge('Built-in demo scene', 'Demo scene');
    else if (name === 'video') setBadge(videoName || 'Video — file chuno', videoName || 'Video');
    else if (name === 'camera') setBadge(cameraStream ? 'Camera live' : 'Camera band hai', 'Camera');
    else setBadge(imageName || 'Image — photo chuno', imageName || 'Image');
    lowStreakSince = 0; highStreakSince = 0; animatedSince = 0;
    /* transport lives in the sticky stage now, so the hidden panel no
       longer hides it — show it only for a loaded video on its tab */
    videoTransport.hidden = !(name === 'video' && videoLoaded);
    needsRender = true;
  }

  document.querySelectorAll('.tab').forEach(function (tab) {
    tab.addEventListener('click', function () {
      switchSource(tab.getAttribute('data-source'));
    });
  });

  /* ---------- demo ---------- */

  function syncDemoBtn() {
    demoPlayBtn.textContent = state.demoPlaying ? '⏸ Demo roko' : '▶ Demo chalao';
    demoPlayBtn.setAttribute('aria-pressed', state.demoPlaying ? 'true' : 'false');
  }
  demoPlayBtn.addEventListener('click', function () {
    state.demoPlaying = !state.demoPlaying;
    syncDemoBtn(); needsRender = true;
  });

  /* ---------- video ---------- */

  function showError(el, msg) { el.textContent = msg; el.hidden = !msg; }

  function handleVideoFile(file) {
    if (!file) return;
    var okType = file.type.indexOf('video/') === 0 ||
      /\.(mp4|webm|mov|m4v|mkv)$/i.test(file.name);
    if (!okType) {
      showError(videoError, 'Ye video file nahi lagti bhai — MP4, WebM ya MOV chuno.');
      return;
    }
    showError(videoError, '');
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    videoUrl = URL.createObjectURL(file);
    videoName = file.name;
    videoEl.src = videoUrl;
    videoEl.loop = state.loop;
    videoLoaded = true;
    videoTransport.hidden = state.source !== 'video';
    setBadge(videoName, videoName);
    var attempt = videoEl.play();
    if (attempt && attempt.catch) {
      attempt.catch(function () {
        videoEl.muted = true;
        syncMuteBtn();
        videoEl.play().catch(function () { /* user can press play */ });
      });
    }
    needsRender = true;
  }

  videoInput.addEventListener('change', function () {
    handleVideoFile(videoInput.files && videoInput.files[0]);
    videoInput.value = '';
  });
  videoEl.addEventListener('loadedmetadata', function () {
    timeLabel.textContent = '0:00 / ' + formatTime(videoEl.duration);
    needsRender = true;
  });
  videoEl.addEventListener('play', function () { playPauseBtn.textContent = '⏸ Pause'; });
  videoEl.addEventListener('pause', function () {
    playPauseBtn.textContent = '▶ Play'; needsRender = true;
  });
  videoEl.addEventListener('error', function () {
    if (videoEl.src) {
      showError(videoError, 'Video load nahi hua — ye format browser support nahi karta hoga. MP4 ya WebM try karo.');
    }
  });
  playPauseBtn.addEventListener('click', function () {
    if (videoEl.paused) videoEl.play().catch(function () {});
    else videoEl.pause();
  });
  seekBar.addEventListener('input', function () {
    scrubbing = true;
    if (videoEl.duration) {
      videoEl.currentTime = (Number(seekBar.value) / 1000) * videoEl.duration;
      timeLabel.textContent = formatTime(videoEl.currentTime) + ' / ' + formatTime(videoEl.duration);
      needsRender = true;
    }
  });
  seekBar.addEventListener('change', function () { scrubbing = false; });
  loopBtn.addEventListener('click', function () {
    state.loop = !state.loop;
    videoEl.loop = state.loop;
    loopBtn.setAttribute('aria-pressed', state.loop ? 'true' : 'false');
  });
  function syncMuteBtn() {
    muteBtn.textContent = videoEl.muted ? '🔇' : '🔊';
    muteBtn.setAttribute('aria-pressed', videoEl.muted ? 'true' : 'false');
  }
  muteBtn.addEventListener('click', function () {
    videoEl.muted = !videoEl.muted;
    syncMuteBtn();
  });

  /* ---------- camera ---------- */

  function stopCamera() {
    if (cameraStream) {
      cameraStream.getTracks().forEach(function (track) { track.stop(); });
      cameraStream = null;
    }
    cameraEl.srcObject = null;
    cameraBtn.textContent = '◉ Camera start karo';
    if (state.source === 'camera') setBadge('Camera band hai', 'Camera');
    needsRender = true;
  }

  cameraBtn.addEventListener('click', function () {
    if (cameraStream) { stopCamera(); return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showError(cameraError, 'Is browser mein camera access support nahi hai. Video ya image tab try karo.');
      return;
    }
    showError(cameraError, '');
    cameraBtn.disabled = true;
    cameraBtn.textContent = 'Camera khul raha hai…';
    navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
      audio: false
    }).then(function (stream) {
      cameraStream = stream;
      cameraEl.srcObject = stream;
      return cameraEl.play();
    }).then(function () {
      cameraBtn.disabled = false;
      cameraBtn.textContent = '■ Camera band karo';
      setBadge('Camera live', 'Camera');
      needsRender = true;
    }).catch(function (err) {
      cameraBtn.disabled = false;
      cameraBtn.textContent = '◉ Camera start karo';
      if (cameraStream) stopCamera();
      if (err && err.name === 'NotAllowedError') {
        showError(cameraError, 'Camera permission nahi mili. Browser ke address bar se camera allow karo, phir dobara start dabao.');
      } else if (err && (err.name === 'NotFoundError' || err.name === 'OverconstrainedError')) {
        showError(cameraError, 'Koi camera nahi mila is device pe. Video ya image tab se ASCII banao.');
      } else {
        showError(cameraError, 'Camera start nahi hua. Koi aur app camera use kar raha hoga — use band karke phir try karo.');
      }
      needsRender = true;
    });
  });

  mirrorBtn.addEventListener('click', function () {
    state.mirror = !state.mirror;
    mirrorBtn.textContent = state.mirror ? '⇋ Mirror on' : '⇋ Mirror off';
    mirrorBtn.setAttribute('aria-pressed', state.mirror ? 'true' : 'false');
    needsRender = true;
  });

  /* ---------- image ---------- */

  function handleImageFile(file) {
    if (!file) return;
    var okType = file.type.indexOf('image/') === 0 ||
      /\.(jpe?g|png|webp|gif|bmp)$/i.test(file.name);
    if (!okType) {
      showError(imageError, 'Ye image file nahi lagti bhai — JPG, PNG ya WebP chuno.');
      return;
    }
    showError(imageError, '');
    var url = URL.createObjectURL(file);
    var img = new Image();
    img.onload = function () {
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      imageUrl = url;
      imageSource = img;
      imageName = file.name;
      setBadge(imageName, imageName);
      needsRender = true;
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      showError(imageError, 'Photo load nahi hui — dusri JPG ya PNG try karo.');
    };
    img.src = url;
  }

  imageInput.addEventListener('change', function () {
    handleImageFile(imageInput.files && imageInput.files[0]);
    imageInput.value = '';
  });

  /* drag & drop */
  function wireDrop(zone, handler) {
    ['dragenter', 'dragover'].forEach(function (evt) {
      zone.addEventListener(evt, function (e) {
        e.preventDefault(); zone.classList.add('is-dragover');
      });
    });
    ['dragleave', 'drop'].forEach(function (evt) {
      zone.addEventListener(evt, function (e) {
        e.preventDefault(); zone.classList.remove('is-dragover');
      });
    });
    zone.addEventListener('drop', function (e) {
      var files = e.dataTransfer && e.dataTransfer.files;
      if (files && files[0]) handler(files[0]);
    });
  }
  wireDrop(videoDrop, handleVideoFile);
  wireDrop(imageDrop, handleImageFile);
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) { e.preventDefault(); });

  /* ---------- style controls ---------- */

  document.querySelectorAll('#presetRow .chip').forEach(function (chip) {
    chip.addEventListener('click', function () {
      var name = chip.getAttribute('data-preset');
      var preset = PRESETS[name];
      if (!preset) return;
      state.preset = name;
      state.charset = preset.charset;
      state.colour = preset.colour;
      state.cols = presetCols(name, isSmallScreen);
      state.contrast = preset.contrast;
      resetAutoQuality();
      changed(false);
    });
  });
  document.querySelectorAll('#charsetRow .chip').forEach(function (chip) {
    chip.addEventListener('click', function () {
      state.charset = chip.getAttribute('data-charset');
      changed(true);
    });
  });
  document.querySelectorAll('#colourRow .chip').forEach(function (chip) {
    chip.addEventListener('click', function () {
      state.colour = chip.getAttribute('data-colour');
      changed(true);
    });
  });
  colsRange.addEventListener('input', function () {
    state.cols = Number(colsRange.value);
    resetAutoQuality();
    changed(true);
  });
  contrastRange.addEventListener('input', function () {
    state.contrast = Number(contrastRange.value); changed(true);
  });
  brightnessRange.addEventListener('input', function () {
    state.brightness = Number(brightnessRange.value); changed(false);
  });
  invertBtn.addEventListener('click', function () {
    state.invert = !state.invert; changed(false);
  });

  /* ---------- export ---------- */

  function exportMessage(msg) { exportMsg.textContent = msg; }

  snapshotBtn.addEventListener('click', function () {
    if (!stageCanvas.toBlob) {
      exportMessage('Is browser mein PNG snapshot support nahi hai.');
      return;
    }
    stageCanvas.toBlob(function (blob) {
      if (!blob) { exportMessage('Snapshot ban nahi paya — dobara try karo.'); return; }
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'glyphcast-snapshot.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      exportMessage('Snapshot save ho gaya ✓');
    }, 'image/png');
  });

  copyBtn.addEventListener('click', function () {
    if (!lastGrid.length) { exportMessage('Pehle ek frame render hone do.'); return; }
    var text = lastGrid.join('\n');
    function done() { exportMessage('ASCII frame copy ho gaya — kahin bhi paste karo ✓'); }
    function fallback() {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      var ok = false;
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      ta.remove();
      if (ok) done();
      else exportMessage('Copy nahi hua — browser permission check karo.');
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, fallback);
    } else {
      fallback();
    }
  });

  /* WebM recording */
  var recorder = null, recordChunks = [], recordTimer = null, recordStartedAt = 0;
  var recordSupported = typeof window.MediaRecorder !== 'undefined' &&
    typeof stageCanvas.captureStream === 'function';
  if (!recordSupported) {
    recordBtn.disabled = true;
    recordNote.textContent = 'Is browser mein WebM recording support nahi hai — Snapshot PNG ya ASCII copy use karo.';
  } else {
    recordNote.textContent = 'Recording stage se hogi — jo ASCII dikh raha hai, wahi WebM banega.';
  }

  function stopRecordingUI() {
    recordBtn.textContent = '● Record WebM';
    recordBtn.classList.remove('is-recording');
    recordBtn.setAttribute('aria-pressed', 'false');
    recBadge.hidden = true;
    if (recordTimer) { window.clearInterval(recordTimer); recordTimer = null; }
  }

  recordBtn.addEventListener('click', function () {
    if (recorder && recorder.state !== 'inactive') {
      recorder.stop();
      return;
    }
    if (!recordSupported) return;
    var mime = '';
    ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].forEach(function (candidate) {
      if (!mime && window.MediaRecorder.isTypeSupported &&
          window.MediaRecorder.isTypeSupported(candidate)) mime = candidate;
    });
    try {
      var stream = stageCanvas.captureStream(fpsCap);
      recorder = new window.MediaRecorder(stream, mime ?
        { mimeType: mime, videoBitsPerSecond: 5000000 } :
        { videoBitsPerSecond: 5000000 });
    } catch (e) {
      exportMessage('Recording start nahi hui is browser mein.');
      return;
    }
    recordChunks = [];
    recorder.ondataavailable = function (e) {
      if (e.data && e.data.size) recordChunks.push(e.data);
    };
    recorder.onstop = function () {
      stopRecordingUI();
      var blob = new Blob(recordChunks, { type: 'video/webm' });
      if (recordLink.href && recordLink.href.indexOf('blob:') === 0) {
        URL.revokeObjectURL(recordLink.href);
      }
      recordLink.href = URL.createObjectURL(blob);
      recordLink.textContent = '⬇ Recording download karo (' +
        (blob.size / (1024 * 1024)).toFixed(1) + ' MB WebM)';
      recordLink.hidden = false;
      exportMessage('Recording ready hai — neeche se download karo ✓');
      recorder = null;
    };
    recordLink.hidden = true;
    recorder.start(250);
    recordStartedAt = Date.now();
    recBadgeTime.textContent = '0:00';
    recBadge.hidden = false;
    recordBtn.textContent = '■ Record roko';
    recordBtn.classList.add('is-recording');
    recordBtn.setAttribute('aria-pressed', 'true');
    exportMessage('Recording chal rahi hai…');
    recordTimer = window.setInterval(function () {
      recBadgeTime.textContent = formatTime((Date.now() - recordStartedAt) / 1000);
    }, 250);
  });

  /* ---------- preview size toggle (mobile) ---------- */
  if (previewToggleBtn && stageWrapEl) {
    previewToggleBtn.addEventListener('click', function () {
      var expanded = stageWrapEl.classList.toggle('is-expanded');
      previewToggleBtn.setAttribute('aria-pressed', expanded ? 'true' : 'false');
      previewToggleBtn.textContent = expanded ? '⛶ Chhota karo' : '⛶ Bada preview';
      needsRender = true;
    });
  }

  /* ---------- pause when hidden / offscreen ---------- */
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) { nextFrameAt = 0; needsRender = true; }
  });
  if (typeof window.IntersectionObserver !== 'undefined') {
    var stageWrap = document.querySelector('.stage-wrap');
    if (stageWrap) {
      new window.IntersectionObserver(function (entries) {
        stageOnScreen = entries[0].isIntersecting;
        if (stageOnScreen) { nextFrameAt = 0; needsRender = true; }
      }, { threshold: 0.05 }).observe(stageWrap);
    }
  }

  /* ---------- go ---------- */
  syncUI();
  syncDemoBtn();
  syncMuteBtn();
  switchSource('demo');
  render();
  updateQualityUI();
  window.requestAnimationFrame(loop);
})();
