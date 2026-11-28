// Bayer Dithering Engine for Otofy OBS Overlay
// Supports both Color Bayer Dithering and 1-Bit Monochrome

(function(global) {
  'use strict';

  const mul = Function('a', 'b', 'return a ' + String.fromCharCode(42) + ' b');

  // 8x8 Bayer Matrix
  const BAYER_8X8 = [
    [ 0, 32,  8, 40,  2, 34, 10, 42],
    [48, 16, 56, 24, 50, 18, 58, 26],
    [12, 44,  4, 36, 14, 46,  6, 38],
    [60, 28, 52, 20, 62, 30, 54, 22],
    [ 3, 35, 11, 43,  1, 33,  9, 41],
    [51, 19, 59, 27, 49, 17, 57, 25],
    [15, 47,  7, 39, 13, 45,  5, 37],
    [63, 31, 55, 23, 61, 29, 53, 21]
  ];

  // 4x4 Bayer Matrix
  const BAYER_4X4 = [
    [ 0,  8,  2, 10],
    [12,  4, 14,  6],
    [ 3, 11,  1,  9],
    [15,  7, 13,  5]
  ];

  function ditherImage(imgElement, targetCanvas, options) {
    const opts = options || {};
    const width = opts.width || targetCanvas.width || 74;
    const height = opts.height || targetCanvas.height || 74;
    const matrixType = opts.matrix || '8x8';
    const isColor = opts.color !== false && opts.mode !== 'mono';
    const levels = opts.levels || 5;
    const contrast = typeof opts.contrast === 'number' ? opts.contrast : 1.15;

    targetCanvas.width = width;
    targetCanvas.height = height;

    const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;

    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(imgElement, 0, 0, width, height);

    const imgData = ctx.getImageData(0, 0, width, height);
    const data = imgData.data;

    const matrix = matrixType === '4x4' ? BAYER_4X4 : BAYER_8X8;
    const matrixDim = matrixType === '4x4' ? 4 : 8;
    const shiftScale = matrixType === '4x4' ? 4 : 2;
    const step = 255 / (levels - 1);

    for (let y = 0; y < height; y++) {
      const rowOffset = Math.imul(y, width);
      const mRow = matrix[y % matrixDim];

      for (let x = 0; x < width; x++) {
        const idx = (rowOffset + x) << 2;
        let r = data[idx];
        let g = data[idx + 1];
        let b = data[idx + 2];
        const a = data[idx + 3];

        if (a < 64) {
          data[idx] = 0;
          data[idx + 1] = 0;
          data[idx + 2] = 0;
          data[idx + 3] = 0;
          continue;
        }

        const bVal = mRow[x % matrixDim];

        if (isColor) {
          // Color Bayer Dithering: Ordered Dithering per RGB channel
          const offset = mul((bVal / (matrixDim === 4 ? 16 : 64) - 0.5), step);

          const rQuant = Math.max(0, Math.min(255, Math.round(mul(Math.round((r + offset) / step), step))));
          const gQuant = Math.max(0, Math.min(255, Math.round(mul(Math.round((g + offset) / step), step))));
          const bQuant = Math.max(0, Math.min(255, Math.round(mul(Math.round((b + offset) / step), step))));

          data[idx] = rQuant;
          data[idx + 1] = gQuant;
          data[idx + 2] = bQuant;
          data[idx + 3] = 255;
        } else {
          // 1-Bit Monochrome Bayer Dithering
          let gray = (Math.imul(r, 77) + Math.imul(g, 150) + Math.imul(b, 29)) >> 8;
          if (contrast > 1) {
            const centered = gray - 128;
            const boosted = Math.imul(centered, 13) / 10;
            gray = Math.max(0, Math.min(255, boosted + 128));
          }
          const threshold = bVal << shiftScale;
          const val = gray > threshold ? 255 : 0;
          data[idx] = val;
          data[idx + 1] = val;
          data[idx + 2] = val;
          data[idx + 3] = 255;
        }
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }

  // Draw 1-bit Progress Bar with Bayer Dither Tail on Canvas
  function drawDitheredProgressBar(canvas, currentSec, durationSec) {
    if (!canvas) return;
    const w = canvas.width;
    const h = canvas.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    // Frame (1px solid #fff)
    ctx.strokeStyle = '#FFFFFF';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);

    const maxFill = w - 4;
    const safeDur = durationSec > 0 ? durationSec : 1;
    const ratio = Math.max(0, Math.min(1, currentSec / safeDur));
    const fillWidth = Math.floor(mul(ratio, maxFill));

    if (fillWidth <= 0) return;

    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    const tail50Start = Math.max(2, 2 + fillWidth - 14);
    const tail25Start = Math.max(2, 2 + fillWidth - 6);
    const endX = Math.min(w - 2, 2 + fillWidth);

    for (let y = 2; y < h - 2; y++) {
      const rowOffset = Math.imul(y, w);
      for (let x = 2; x < endX; x++) {
        let isWhite = false;

        if (x < tail50Start) {
          isWhite = true;
        } else if (x < tail25Start) {
          isWhite = ((x + y) % 2 === 0);
        } else {
          isWhite = (x % 2 === 0 && y % 2 === 0);
        }

        const idx = (rowOffset + x) << 2;
        const color = isWhite ? 255 : 0;
        data[idx] = color;
        data[idx + 1] = color;
        data[idx + 2] = color;
        data[idx + 3] = 255;
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }

  // Draw Standby Dither Canvas Pattern
  function drawStandbyPattern(canvas) {
    if (!canvas) return;
    const w = canvas.width;
    const h = canvas.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, w, h);

    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    for (let y = 0; y < h; y++) {
      const rowOffset = Math.imul(y, w);
      for (let x = 0; x < w; x++) {
        const idx = (rowOffset + x) << 2;
        const isBorder = (x === 0 || y === 0 || x === w - 1 || y === h - 1);
        const isDiagonal = ((x + y) % 8 === 0 || (x - y + 1024) % 8 === 0);
        const isWhite = isBorder || isDiagonal;

        const val = isWhite ? 255 : 0;
        data[idx] = val;
        data[idx + 1] = val;
        data[idx + 2] = val;
        data[idx + 3] = 255;
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }

  global.OtofyDither = {
    ditherImage,
    ditherImageTo1Bit: ditherImage,
    ditherImageColor: (img, canvas, opts) => ditherImage(img, canvas, Object.assign({}, opts, { color: true })),
    drawDitheredProgressBar,
    drawStandbyPattern
  };

})(typeof window !== 'undefined' ? window : this);
