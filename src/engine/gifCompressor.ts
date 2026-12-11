import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import { decompressFrames, parseGIF } from 'gifuct-js';
import { buildOutputFilename } from './presets';
import { solveTargetSize } from './solver';
import type { CompressionProgress, CompressionResult, ParsedRecipe } from './types';

export interface DecodedGifFrame {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  delayMs: number;
}

export interface DecodedGif {
  width: number;
  height: number;
  frames: DecodedGifFrame[];
}

/**
 * Decodes an animated GIF into full-canvas RGBA frames using gifuct-js,
 * properly compositing sub-frame patches and handling disposal methods.
 */
export function decodeGifBuffer(buffer: ArrayBuffer): DecodedGif {
  const parsed = parseGIF(buffer);
  const rawFrames = decompressFrames(parsed, true);
  const width = parsed.lsd.width;
  const height = parsed.lsd.height;

  if (!rawFrames.length || width <= 0 || height <= 0) {
    throw new Error('GIF contains no decodable frames');
  }

  const canvas = new Uint8ClampedArray(width * height * 4);
  const frames: DecodedGifFrame[] = [];

  for (const frame of rawFrames) {
    const prevSnapshot = frame.disposalType === 3 ? new Uint8ClampedArray(canvas) : null;
    const { left, top, width: fw, height: fh } = frame.dims;
    const patch = frame.patch;

    for (let y = 0; y < fh; y++) {
      const destY = top + y;
      if (destY < 0 || destY >= height) continue;
      for (let x = 0; x < fw; x++) {
        const destX = left + x;
        if (destX < 0 || destX >= width) continue;
        const srcIdx = (y * fw + x) * 4;
        const alpha = patch[srcIdx + 3];
        if (alpha === 0) continue;
        const dstIdx = (destY * width + destX) * 4;
        canvas[dstIdx] = patch[srcIdx];
        canvas[dstIdx + 1] = patch[srcIdx + 1];
        canvas[dstIdx + 2] = patch[srcIdx + 2];
        canvas[dstIdx + 3] = alpha;
      }
    }

    frames.push({
      rgba: new Uint8ClampedArray(canvas),
      width,
      height,
      delayMs: Math.max(20, frame.delay || 80),
    });

    if (frame.disposalType === 2) {
      // Restore frame region to transparent background
      for (let y = 0; y < fh; y++) {
        const destY = top + y;
        if (destY < 0 || destY >= height) continue;
        for (let x = 0; x < fw; x++) {
          const destX = left + x;
          if (destX < 0 || destX >= width) continue;
          const dstIdx = (destY * width + destX) * 4;
          canvas[dstIdx] = 0;
          canvas[dstIdx + 1] = 0;
          canvas[dstIdx + 2] = 0;
          canvas[dstIdx + 3] = 0;
        }
      }
    } else if (frame.disposalType === 3 && prevSnapshot) {
      canvas.set(prevSnapshot);
    }
  }

  return { width, height, frames };
}

/**
 * Nearest-neighbor/box downscaler for RGBA buffers (works in both browser and Node tests).
 */
export function scaleRgba(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8ClampedArray {
  if (srcW === dstW && srcH === dstH) return src;
  const dst = new Uint8ClampedArray(dstW * dstH * 4);
  const xRatio = srcW / dstW;
  const yRatio = srcH / dstH;

  for (let y = 0; y < dstH; y++) {
    const sy = Math.min(srcH - 1, Math.floor((y + 0.5) * yRatio));
    for (let x = 0; x < dstW; x++) {
      const sx = Math.min(srcW - 1, Math.floor((x + 0.5) * xRatio));
      const si = (sy * srcW + sx) * 4;
      const di = (y * dstW + x) * 4;
      dst[di] = src[si];
      dst[di + 1] = src[si + 1];
      dst[di + 2] = src[si + 2];
      dst[di + 3] = src[si + 3];
    }
  }
  return dst;
}

export interface GifEncodePreset {
  scale: number;
  stride: number;
  maxColors: number;
}

/**
 * Ordered from lowest quality (index 0) to highest quality (last index)
 * so the binary-search solver can monotonically search for the highest quality tier that fits.
 */
export const GIF_QUALITY_TIERS: GifEncodePreset[] = [
  { scale: 0.25, stride: 4, maxColors: 32 },
  { scale: 0.35, stride: 4, maxColors: 48 },
  { scale: 0.42, stride: 3, maxColors: 64 },
  { scale: 0.5, stride: 3, maxColors: 64 },
  { scale: 0.58, stride: 2, maxColors: 96 },
  { scale: 0.68, stride: 2, maxColors: 128 },
  { scale: 0.78, stride: 2, maxColors: 160 },
  { scale: 0.85, stride: 1, maxColors: 160 },
  { scale: 0.92, stride: 1, maxColors: 192 },
  { scale: 1.0, stride: 1, maxColors: 256 },
];

export function encodeGifFrames(
  decoded: DecodedGif,
  opts: {
    scale: number;
    stride: number;
    maxColors: number;
    maxFps?: number;
  },
): { bytes: Uint8Array; width: number; height: number; frameCount: number } {
  const dstW = Math.max(16, Math.round(decoded.width * opts.scale));
  const dstH = Math.max(16, Math.round(decoded.height * opts.scale));
  const minDelayMs = opts.maxFps ? Math.round(1000 / opts.maxFps) : 20;

  // Select kept frames and accumulate skipped delays so playback speed stays faithful
  const selected: Array<{ rgba: Uint8ClampedArray; delayMs: number }> = [];
  let accumDelay = 0;

  for (let i = 0; i < decoded.frames.length; i++) {
    const frame = decoded.frames[i];
    accumDelay += frame.delayMs;

    const isSelected = i === 0 || (i % opts.stride === 0 && accumDelay >= minDelayMs);
    if (!isSelected && i !== decoded.frames.length - 1) {
      continue;
    }

    const scaled = scaleRgba(frame.rgba, frame.width, frame.height, dstW, dstH);
    selected.push({ rgba: scaled, delayMs: Math.max(20, accumDelay) });
    accumDelay = 0;
  }

  // Detect transparency and build a sampled pixel buffer for a fast global palette
  let hasAlpha = false;
  const maxSamplePixels = 4_096;
  const totalPixels = selected.length * dstW * dstH;
  const pixelStep = Math.max(1, Math.floor(totalPixels / maxSamplePixels));
  const sampleBuf: number[] = [];

  for (const f of selected) {
    const data = f.rgba;
    for (let p = 0; p < data.length; p += 4 * pixelStep) {
      const a = data[p + 3];
      if (a < 128) hasAlpha = true;
      sampleBuf.push(data[p], data[p + 1], data[p + 2], a);
    }
  }

  const format = hasAlpha ? 'rgba4444' : 'rgb565';
  const palette = quantize(new Uint8Array(sampleBuf), opts.maxColors, {
    format,
    oneBitAlpha: hasAlpha,
  });

  let transparentIndex = -1;
  if (hasAlpha) {
    for (let p = 0; p < palette.length; p++) {
      if (palette[p][3] === 0) {
        transparentIndex = p;
        break;
      }
    }
  }

  const gif = GIFEncoder();
  for (let i = 0; i < selected.length; i++) {
    const f = selected[i];
    const indexed = applyPalette(f.rgba, palette, format);
    gif.writeFrame(indexed, dstW, dstH, {
      palette: i === 0 ? palette : undefined,
      delay: f.delayMs,
      repeat: 0,
      transparent: transparentIndex >= 0,
      transparentIndex: transparentIndex >= 0 ? transparentIndex : 0,
    });
  }

  gif.finish();
  return { bytes: gif.bytes(), width: dstW, height: dstH, frameCount: selected.length };
}

export async function compressGif(options: {
  file: File;
  recipe: ParsedRecipe;
  onProgress?: (progress: CompressionProgress) => void;
}): Promise<CompressionResult> {
  const { file, recipe, onProgress } = options;
  const startedAt = performance.now();

  onProgress?.({ stage: 'Decoding GIF frames', percent: 10 });
  const buffer = await file.arrayBuffer();
  const decoded = decodeGifBuffer(buffer);

  const longest = Math.max(decoded.width, decoded.height, 1);
  const dimScaleCap =
    recipe.maxDimension && longest > recipe.maxDimension
      ? recipe.maxDimension / longest
      : 1.0;

  if (file.size <= recipe.targetBytes && dimScaleCap === 1.0 && !recipe.maxFps) {
    onProgress?.({ stage: 'Already under limit', percent: 100 });
    return {
      blob: file,
      filename: file.name,
      mimeType: 'image/gif',
      format: 'gif',
      mediaKind: 'gif',
      originalSize: file.size,
      compressedSize: file.size,
      savedBytes: 0,
      savedPercent: 0,
      targetBytes: recipe.targetBytes,
      metTarget: true,
      width: decoded.width,
      height: decoded.height,
      originalWidth: decoded.width,
      originalHeight: decoded.height,
      iterations: 0,
      durationMs: Math.round(performance.now() - startedAt),
      passthrough: true,
      note: 'Already under target size',
    };
  }

  // Binary search over GIF_QUALITY_TIERS index (0 .. tiers.length - 1)
  const solved = await solveTargetSize<{
    blob: Blob;
    width: number;
    height: number;
    tier: GifEncodePreset;
  }>({
    targetBytes: recipe.targetBytes,
    minParam: 0,
    maxParam: GIF_QUALITY_TIERS.length - 1,
    maxIterations: 6,
    minStep: 0.5,
    evaluate: async (param) => {
      const idx = Math.max(0, Math.min(GIF_QUALITY_TIERS.length - 1, Math.round(param)));
      const tier = GIF_QUALITY_TIERS[idx];
      const effectiveScale = Math.min(tier.scale, dimScaleCap);
      const encoded = encodeGifFrames(decoded, {
        scale: effectiveScale,
        stride: decoded.frames.length <= 2 ? 1 : tier.stride,
        maxColors: tier.maxColors,
        maxFps: recipe.maxFps,
      });
      const blob = new Blob([encoded.bytes.slice().buffer], { type: 'image/gif' });
      return {
        value: { blob, width: encoded.width, height: encoded.height, tier },
        size: blob.size,
      };
    },
    onIteration: (step) => {
      const idx = Math.round(step.param);
      const tier = GIF_QUALITY_TIERS[idx];
      onProgress?.({
        stage: `Encoding GIF pass ${step.iteration}`,
        percent: Math.min(92, 20 + step.iteration * 12),
        detail: `${Math.round(tier.scale * 100)}% · ${tier.maxColors} colors · 1/${tier.stride} frames`,
      });
    },
  });

  const best = solved.best.value;
  const compressedSize = best.blob.size;
  const savedBytes = file.size - compressedSize;
  const savedPercent = file.size > 0 ? Math.round((savedBytes / file.size) * 1000) / 10 : 0;

  onProgress?.({ stage: 'Done', percent: 100 });

  return {
    blob: best.blob,
    filename: buildOutputFilename(file.name, 'gif', recipe.targetBytes),
    mimeType: 'image/gif',
    format: 'gif',
    mediaKind: 'gif',
    originalSize: file.size,
    compressedSize,
    savedBytes,
    savedPercent,
    targetBytes: recipe.targetBytes,
    metTarget: solved.metTarget,
    width: best.width,
    height: best.height,
    originalWidth: decoded.width,
    originalHeight: decoded.height,
    iterations: solved.iterations,
    durationMs: Math.round(performance.now() - startedAt),
    passthrough: false,
    note: `${best.width}×${best.height} · ${best.tier.maxColors} colors`,
  };
}
