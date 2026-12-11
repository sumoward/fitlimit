import { buildOutputFilename, formatToMime } from './presets';
import { solveWithScaleFallback } from './solver';
import type { CompressionProgress, CompressionResult, ParsedRecipe } from './types';

export type ImageOutputFormat = 'webp' | 'jpg' | 'png';

export interface DecodedImageSource {
  width: number;
  height: number;
  close?: () => void;
  raw: CanvasImageSource;
}

export interface ImageCodecBackend {
  decode(blob: Blob): Promise<DecodedImageSource>;
  encode(
    source: DecodedImageSource,
    width: number,
    height: number,
    mimeType: string,
    quality: number,
    flattenAlpha: boolean,
  ): Promise<Blob>;
}

export const browserImageBackend: ImageCodecBackend = {
  async decode(blob: Blob): Promise<DecodedImageSource> {
    if (typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      return {
        width: bitmap.width,
        height: bitmap.height,
        close: () => bitmap.close(),
        raw: bitmap,
      };
    }

    const url = URL.createObjectURL(blob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Failed to decode image'));
        el.src = url;
      });
      return {
        width: img.naturalWidth || img.width,
        height: img.naturalHeight || img.height,
        raw: img,
      };
    } finally {
      URL.revokeObjectURL(url);
    }
  },

  async encode(
    source: DecodedImageSource,
    width: number,
    height: number,
    mimeType: string,
    quality: number,
    flattenAlpha: boolean,
  ): Promise<Blob> {
    const w = Math.max(1, Math.round(width));
    const h = Math.max(1, Math.round(height));

    if (typeof OffscreenCanvas !== 'undefined') {
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Unable to acquire 2D context on OffscreenCanvas');
      if (flattenAlpha) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, w, h);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source.raw, 0, 0, w, h);
      return canvas.convertToBlob({ type: mimeType, quality });
    }

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to acquire 2D context on Canvas');
    if (flattenAlpha) {
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
    }
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source.raw, 0, 0, w, h);

    return new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error(`Canvas failed to encode ${mimeType}`));
        },
        mimeType,
        quality,
      );
    });
  },
};

export interface CompressImageOptions {
  file: File;
  recipe: ParsedRecipe;
  targetFormat: ImageOutputFormat;
  onProgress?: (progress: CompressionProgress) => void;
  backend?: ImageCodecBackend;
}

export async function compressImage(options: CompressImageOptions): Promise<CompressionResult> {
  const { file, recipe, targetFormat, onProgress, backend = browserImageBackend } = options;
  const startedAt = performance.now();
  const mimeType = formatToMime(targetFormat);

  onProgress?.({ stage: 'Decoding image', percent: 10 });
  const decoded = await backend.decode(file);

  try {
    const originalWidth = decoded.width;
    const originalHeight = decoded.height;
    const longest = Math.max(originalWidth, originalHeight, 1);
    const initialScale =
      recipe.maxDimension && longest > recipe.maxDimension
        ? recipe.maxDimension / longest
        : 1.0;

    // Fast passthrough when file already satisfies size, format, and maxDimension
    const inputMatchesFormat =
      file.type.toLowerCase() === mimeType ||
      (targetFormat === 'jpg' && file.type.toLowerCase() === 'image/jpg');
    if (file.size <= recipe.targetBytes && inputMatchesFormat && initialScale === 1.0) {
      onProgress?.({ stage: 'Already under limit', percent: 100 });
      return {
        blob: file,
        filename: file.name,
        mimeType,
        format: targetFormat,
        mediaKind: 'image',
        originalSize: file.size,
        compressedSize: file.size,
        savedBytes: 0,
        savedPercent: 0,
        targetBytes: recipe.targetBytes,
        metTarget: true,
        width: originalWidth,
        height: originalHeight,
        originalWidth,
        originalHeight,
        iterations: 0,
        durationMs: Math.round(performance.now() - startedAt),
        passthrough: true,
        note: 'Already under target size',
      };
    }

    const supportsQuality = targetFormat !== 'png';
    const flattenAlpha = targetFormat === 'jpg';
    let finalWidth = Math.max(1, Math.round(originalWidth * initialScale));
    let finalHeight = Math.max(1, Math.round(originalHeight * initialScale));

    const solved = await solveWithScaleFallback<Blob>({
      targetBytes: recipe.targetBytes,
      minQuality: 0.08,
      maxQuality: 0.94,
      initialScale,
      minScale: 0.1,
      maxScaleSteps: 6,
      qualityIterations: 7,
      supportsQuality,
      evaluate: async (scale, quality) => {
        const w = Math.max(1, Math.round(originalWidth * scale));
        const h = Math.max(1, Math.round(originalHeight * scale));
        const blob = await backend.encode(decoded, w, h, mimeType, quality, flattenAlpha);
        return { value: blob, size: blob.size };
      },
      onProgress: (scale, quality, _size, attempt) => {
        const pct = Math.min(95, 15 + attempt * 8);
        const detail = supportsQuality
          ? `${Math.round(scale * 100)}% scale · q=${Math.round(quality * 100)}`
          : `${Math.round(scale * 100)}% scale`;
        onProgress?.({ stage: `Solving pass ${attempt}`, percent: pct, detail });
      },
    });

    finalWidth = Math.max(1, Math.round(originalWidth * solved.scale));
    finalHeight = Math.max(1, Math.round(originalHeight * solved.scale));

    const compressedSize = solved.value.size;
    const savedBytes = file.size - compressedSize;
    const savedPercent = file.size > 0 ? Math.round((savedBytes / file.size) * 1000) / 10 : 0;

    onProgress?.({ stage: 'Done', percent: 100 });

    return {
      blob: solved.value,
      filename: buildOutputFilename(file.name, targetFormat, recipe.targetBytes),
      mimeType,
      format: targetFormat,
      mediaKind: 'image',
      originalSize: file.size,
      compressedSize,
      savedBytes,
      savedPercent,
      targetBytes: recipe.targetBytes,
      metTarget: solved.metTarget,
      width: finalWidth,
      height: finalHeight,
      originalWidth,
      originalHeight,
      iterations: solved.iterations,
      durationMs: Math.round(performance.now() - startedAt),
      passthrough: false,
      note:
        solved.scale < 0.999
          ? `Resized to ${finalWidth}×${finalHeight}${supportsQuality ? ` (q=${Math.round(solved.quality * 100)})` : ''}`
          : supportsQuality
            ? `Quality ${Math.round(solved.quality * 100)}%`
            : undefined,
    };
  } finally {
    decoded.close?.();
  }
}
