import { compressGif } from './gifCompressor';
import { compressImage, type ImageCodecBackend, type ImageOutputFormat } from './imageCompressor';
import { compressVideo, type VideoOutputFormat } from './videoCompressor';
import type {
  CompressionProgress,
  CompressionResult,
  MediaKind,
  OutputFormat,
  ParsedRecipe,
} from './types';

export function detectMediaKind(file: Pick<File, 'name' | 'type'>): MediaKind | null {
  const mime = (file.type || '').toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';

  if (mime === 'image/gif' || ext === 'gif') {
    return 'gif';
  }
  if (
    mime.startsWith('video/') ||
    ['mp4', 'webm', 'mov', 'm4v', 'mkv', 'ogv'].includes(ext)
  ) {
    return 'video';
  }
  if (
    mime.startsWith('image/') ||
    ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'avif'].includes(ext)
  ) {
    return 'image';
  }
  return null;
}

export function resolveOutputFormat(
  kind: MediaKind,
  requested: OutputFormat,
  sourceMime: string,
): Exclude<OutputFormat, 'auto'> {
  if (requested !== 'auto') {
    // Prevent nonsensical conversions (e.g., still image -> mp4)
    if (kind === 'image' && (requested === 'mp4' || requested === 'webm')) {
      return 'webp';
    }
    if (kind === 'video' && (requested === 'webp' || requested === 'jpg' || requested === 'png')) {
      return 'mp4';
    }
    return requested;
  }

  if (kind === 'video') {
    return sourceMime.toLowerCase() === 'video/webm' ? 'webm' : 'mp4';
  }
  if (kind === 'gif') {
    return 'gif';
  }
  // For images in auto mode, WebP offers the best compression-to-quality ratio
  return 'webp';
}

export interface CompressMediaOptions {
  file: File;
  recipe: ParsedRecipe;
  onProgress?: (progress: CompressionProgress) => void;
  imageBackend?: ImageCodecBackend;
}

export async function compressMedia(options: CompressMediaOptions): Promise<CompressionResult> {
  const { file, recipe, onProgress, imageBackend } = options;
  const kind = detectMediaKind(file);
  if (!kind) {
    throw new Error(`Unsupported file type: ${file.name} (${file.type || 'unknown'})`);
  }

  const resolvedFormat = resolveOutputFormat(kind, recipe.format, file.type);

  if (resolvedFormat === 'gif' && kind === 'gif') {
    return compressGif({ file, recipe, onProgress });
  }

  if (kind === 'video' && (resolvedFormat === 'mp4' || resolvedFormat === 'webm')) {
    return compressVideo({
      file,
      recipe,
      targetFormat: resolvedFormat as VideoOutputFormat,
      onProgress,
    });
  }

  // Image path (also handles GIF -> WebP/JPG/PNG first-frame conversion if user requested e.g. "webp 500kb" on a GIF)
  const imgFormat: ImageOutputFormat =
    resolvedFormat === 'jpg' || resolvedFormat === 'png' || resolvedFormat === 'webp'
      ? resolvedFormat
      : 'webp';

  return compressImage({
    file,
    recipe,
    targetFormat: imgFormat,
    onProgress,
    backend: imageBackend,
  });
}
