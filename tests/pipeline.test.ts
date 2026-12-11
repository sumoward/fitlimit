import { GIFEncoder } from 'gifenc';
import { describe, expect, it } from 'vitest';
import type { ImageCodecBackend } from '../src/engine/imageCompressor';
import { compressMedia, detectMediaKind, resolveOutputFormat } from '../src/engine/pipeline';
import { buildOutputFilename, formatBytes, KB, MB } from '../src/engine/presets';
import { parseRecipe } from '../src/engine/recipeParser';

function createMockImageBackend(sourceWidth: number, sourceHeight: number): ImageCodecBackend {
  return {
    async decode() {
      return {
        width: sourceWidth,
        height: sourceHeight,
        raw: {} as CanvasImageSource,
      };
    },
    async encode(_source, width, height, mimeType, quality) {
      const areaFactor = (width * height) / (sourceWidth * sourceHeight);
      const qFactor = mimeType === 'image/png' ? 1.0 : 0.15 + quality * 0.85;
      const bytes = Math.max(1024, Math.round(2_000_000 * areaFactor * qFactor));
      return new Blob([new Uint8Array(bytes)], { type: mimeType });
    },
  };
}

function generateSyntheticGif(width: number, height: number, frameCount: number): Uint8Array {
  const gif = GIFEncoder();
  const palette: number[][] = [];
  for (let i = 0; i < 64; i++) {
    palette.push([(i * 17) & 255, (i * 43) & 255, (i * 89) & 255]);
  }
  for (let f = 0; f < frameCount; f++) {
    const indexed = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        indexed[y * width + x] = (x + y * 3 + f * 7) & 63;
      }
    }
    gif.writeFrame(indexed, width, height, {
      palette: f === 0 ? palette : undefined,
      delay: 60,
      repeat: 0,
    });
  }
  gif.finish();
  return gif.bytes();
}

describe('media detection & format resolution', () => {
  it('detects image, gif, and video files by mime or extension', () => {
    expect(detectMediaKind({ name: 'shot.png', type: 'image/png' })).toBe('image');
    expect(detectMediaKind({ name: 'anim.gif', type: 'image/gif' })).toBe('gif');
    expect(detectMediaKind({ name: 'clip.mp4', type: 'video/mp4' })).toBe('video');
    expect(detectMediaKind({ name: 'clip.mov', type: '' })).toBe('video');
    expect(detectMediaKind({ name: 'notes.txt', type: 'text/plain' })).toBeNull();
  });

  it('resolves auto format sensibly and prevents invalid cross-kind formats', () => {
    expect(resolveOutputFormat('image', 'auto', 'image/png')).toBe('webp');
    expect(resolveOutputFormat('gif', 'auto', 'image/gif')).toBe('gif');
    expect(resolveOutputFormat('video', 'auto', 'video/mp4')).toBe('mp4');
    expect(resolveOutputFormat('video', 'auto', 'video/webm')).toBe('webm');
    expect(resolveOutputFormat('image', 'mp4', 'image/png')).toBe('webp');
    expect(resolveOutputFormat('video', 'webp', 'video/mp4')).toBe('mp4');
  });

  it('formats sizes and output filenames cleanly', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(500 * KB)).toBe('500 KB');
    expect(formatBytes(8 * MB)).toBe('8.00 MB');
    expect(buildOutputFilename('screenshot.png', 'webp', 500 * KB)).toBe('screenshot-500kb.webp');
    expect(buildOutputFilename('demo.mov', 'mp4', 10 * MB)).toBe('demo-10mb.mp4');
  });
});

describe('compressMedia pipeline', () => {
  it('compresses an oversized image under targetBytes via binary search', async () => {
    const parsed = parseRecipe('webp 500kb');
    if (!parsed.ok) throw new Error('expected valid recipe');

    const file = new File([new Uint8Array(2_000_000)], 'photo.png', { type: 'image/png' });
    const result = await compressMedia({
      file,
      recipe: parsed.recipe,
      imageBackend: createMockImageBackend(2400, 1600),
    });

    expect(result.metTarget).toBe(true);
    expect(result.format).toBe('webp');
    expect(result.compressedSize).toBeLessThanOrEqual(500 * KB);
    expect(result.filename).toBe('photo-500kb.webp');
    expect(result.passthrough).toBe(false);
    expect(result.iterations).toBeGreaterThan(0);
  });

  it('passes through an image that already meets format and size limits', async () => {
    const parsed = parseRecipe('webp 1mb');
    if (!parsed.ok) throw new Error('expected valid recipe');

    const file = new File([new Uint8Array(200_000)], 'already-small.webp', {
      type: 'image/webp',
    });
    const result = await compressMedia({
      file,
      recipe: parsed.recipe,
      imageBackend: createMockImageBackend(800, 600),
    });

    expect(result.passthrough).toBe(true);
    expect(result.metTarget).toBe(true);
    expect(result.iterations).toBe(0);
    expect(result.compressedSize).toBe(200_000);
  });

  it('compresses a real multi-frame animated GIF under a tight target limit', async () => {
    const rawGif = generateSyntheticGif(128, 128, 10);
    const file = new File([rawGif.slice().buffer], 'loop.gif', { type: 'image/gif' });
    const targetBytes = Math.max(4 * KB, Math.floor(rawGif.byteLength * 0.45));

    const parsed = parseRecipe(`gif ${Math.ceil(targetBytes / KB)}kb`);
    if (!parsed.ok) throw new Error('expected valid recipe');

    const result = await compressMedia({
      file,
      recipe: parsed.recipe,
    });

    expect(result.mediaKind).toBe('gif');
    expect(result.format).toBe('gif');
    expect(result.metTarget).toBe(true);
    expect(result.compressedSize).toBeLessThanOrEqual(parsed.recipe.targetBytes);

    // Verify valid GIF89a header
    const header = new TextDecoder().decode(new Uint8Array(await result.blob.arrayBuffer()).slice(0, 6));
    expect(header).toBe('GIF89a');
  });
});
