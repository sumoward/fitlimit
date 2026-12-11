import { findPresetByAlias, GB, KB, MB } from './presets';
import type { OutputFormat, RecipeParseOutcome } from './types';

const FORMAT_ALIASES: Record<string, OutputFormat> = {
  auto: 'auto',
  webp: 'webp',
  jpg: 'jpg',
  jpeg: 'jpg',
  png: 'png',
  gif: 'gif',
  mp4: 'mp4',
  h264: 'mp4',
  webm: 'webm',
  vp9: 'webm',
};

const SIZE_RE = /^(\d+(?:\.\d+)?)\s*(b|kb|kib|k|mb|mib|m|gb|gib|g)$/i;
const DIM_RE = /^(?:(?:max|w|h|size)[:=])?(\d{2,5})px$/i;
const DIM_PREFIX_RE = /^(?:max|dim|res)[:=](\d{2,5})(?:px)?$/i;
const FPS_RE = /^(\d{1,3})fps$/i;

export function parseSizeToBytes(input: string): number | null {
  const m = input.trim().match(SIZE_RE);
  if (!m) return null;
  const value = Number.parseFloat(m[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = m[2].toLowerCase();

  let multiplier = 1;
  if (unit === 'b') multiplier = 1;
  else if (unit === 'kb' || unit === 'kib' || unit === 'k') multiplier = KB;
  else if (unit === 'mb' || unit === 'mib' || unit === 'm') multiplier = MB;
  else if (unit === 'gb' || unit === 'gib' || unit === 'g') multiplier = GB;

  return Math.floor(value * multiplier);
}

/**
 * Parses OmaConvert-inspired recipes such as:
 * - "webp 500kb"
 * - "mp4 10mb"
 * - "gif 8mb 15fps"
 * - "jpg 2.5mb 1920px"
 * - "discord" / "github webp" / "slack mp4"
 * - "8mb" (auto format)
 */
export function parseRecipe(rawInput: string): RecipeParseOutcome {
  const raw = rawInput.trim();
  if (!raw) {
    return { ok: false, error: 'Enter a target size or recipe (e.g. "webp 500kb", "mp4 10mb", "discord").' };
  }

  // Merge spaced size tokens like "500 kb" or "10 mb" into "500kb", "10mb"
  const normalized = raw.replace(
    /(\d+(?:\.\d+)?)\s+(b|kb|kib|k|mb|mib|m|gb|gib|g|px|fps)\b/gi,
    '$1$2',
  );
  const tokens = normalized.split(/[\s,]+/).filter(Boolean);

  let format: OutputFormat | undefined;
  let targetBytes: number | undefined;
  let maxDimension: number | undefined;
  let maxFps: number | undefined;
  let presetId: string | undefined;
  const unknownTokens: string[] = [];

  for (const token of tokens) {
    const lower = token.toLowerCase();

    if (lower in FORMAT_ALIASES) {
      format = FORMAT_ALIASES[lower];
      continue;
    }

    const sizeBytes = parseSizeToBytes(lower);
    if (sizeBytes !== null) {
      targetBytes = sizeBytes;
      continue;
    }

    const dimMatch = lower.match(DIM_RE) ?? lower.match(DIM_PREFIX_RE);
    if (dimMatch) {
      const px = Number.parseInt(dimMatch[1], 10);
      if (px >= 16 && px <= 16384) {
        maxDimension = px;
        continue;
      }
      return { ok: false, error: `Invalid dimension "${token}" (must be 16–16384px).` };
    }

    const fpsMatch = lower.match(FPS_RE);
    if (fpsMatch) {
      const fps = Number.parseInt(fpsMatch[1], 10);
      if (fps >= 1 && fps <= 60) {
        maxFps = fps;
        continue;
      }
      return { ok: false, error: `Invalid frame rate "${token}" (must be 1–60fps).` };
    }

    const preset = findPresetByAlias(lower);
    if (preset) {
      presetId = preset.id;
      if (targetBytes === undefined) {
        targetBytes = preset.targetBytes;
      }
      if (format === undefined) {
        format = preset.defaultFormat;
      }
      if (preset.id === 'avatar' && maxDimension === undefined) {
        maxDimension = 512;
      }
      continue;
    }

    unknownTokens.push(token);
  }

  if (unknownTokens.length > 0) {
    return {
      ok: false,
      error: `Unrecognized recipe token${unknownTokens.length > 1 ? 's' : ''}: ${unknownTokens.join(', ')}. Try "webp 500kb", "mp4 10mb", or "discord".`,
    };
  }

  if (targetBytes === undefined) {
    return {
      ok: false,
      error: 'Missing target size. Include a limit like "500kb", "8mb", or a preset like "discord".',
    };
  }

  if (targetBytes < 1024) {
    return {
      ok: false,
      error: 'Target size must be at least 1 KB.',
    };
  }

  return {
    ok: true,
    recipe: {
      raw,
      format: format ?? 'auto',
      targetBytes,
      maxDimension,
      maxFps,
      presetId,
    },
  };
}
