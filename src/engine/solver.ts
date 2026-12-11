import type { SolverCandidate, SolverResult, SolverStep } from './types';

export interface SolveTargetSizeOptions<T> {
  targetBytes: number;
  minParam: number;
  maxParam: number;
  evaluate: (param: number) => Promise<{ value: T; size: number }>;
  maxIterations?: number;
  /** Stop early if a valid candidate reaches at least this fraction of targetBytes (default 0.94). */
  toleranceRatio?: number;
  /** Stop early if the search interval width shrinks below this value. */
  minStep?: number;
  onIteration?: (step: SolverStep) => void;
}

/**
 * Iterative binary-search solver that finds the highest parameter value
 * (e.g., quality, bitrate, or scale) whose encoded byte size is <= targetBytes.
 *
 * Strategy:
 * 1. Probe maxParam first — if it already fits, return immediately (highest quality, 1 pass).
 * 2. Binary search [minParam, maxParam], always keeping track of the highest-param valid candidate
 *    (size <= targetBytes) and the smallest-size candidate overall (fallback if even minParam > targetBytes).
 */
export async function solveTargetSize<T>(
  options: SolveTargetSizeOptions<T>,
): Promise<SolverResult<T>> {
  const {
    targetBytes,
    minParam,
    maxParam,
    evaluate,
    maxIterations = 8,
    toleranceRatio = 0.94,
    minStep = 0.01,
    onIteration,
  } = options;

  if (targetBytes <= 0) {
    throw new Error('targetBytes must be positive');
  }
  if (minParam > maxParam) {
    throw new Error('minParam must be <= maxParam');
  }

  const history: SolverStep[] = [];
  let bestValid: SolverCandidate<T> | null = null;
  let smallestOverall: SolverCandidate<T> | null = null;

  const probe = async (param: number): Promise<SolverCandidate<T>> => {
    const { value, size } = await evaluate(param);
    const step: SolverStep = { iteration: history.length + 1, param, size };
    history.push(step);
    onIteration?.(step);

    const candidate: SolverCandidate<T> = { value, size, param };
    if (!smallestOverall || size < smallestOverall.size) {
      smallestOverall = candidate;
    }
    if (size <= targetBytes) {
      if (!bestValid || param > bestValid.param) {
        bestValid = candidate;
      }
    }
    return candidate;
  };

  // Step 1: try maximum quality/bitrate first
  const highCandidate = await probe(maxParam);
  if (highCandidate.size <= targetBytes || maxIterations <= 1 || minParam === maxParam) {
    return {
      best: bestValid ?? smallestOverall!,
      metTarget: bestValid !== null,
      iterations: history.length,
      history,
    };
  }

  // Step 2: binary search between minParam and maxParam
  let lo = minParam;
  let hi = maxParam;

  while (history.length < maxIterations && hi - lo > minStep) {
    const mid = (lo + hi) / 2;
    const candidate = await probe(mid);

    if (candidate.size <= targetBytes) {
      lo = mid;
      if (candidate.size >= targetBytes * toleranceRatio) {
        break;
      }
    } else {
      hi = mid;
    }
  }

  // If we still haven't met target, probe minParam directly so we guarantee testing the floor
  if (!bestValid && history[history.length - 1]?.param !== minParam) {
    await probe(minParam);
  }

  return {
    best: bestValid ?? smallestOverall!,
    metTarget: bestValid !== null,
    iterations: history.length,
    history,
  };
}

export interface ScaleFallbackOptions<T> {
  targetBytes: number;
  minQuality: number;
  maxQuality: number;
  initialScale?: number;
  minScale?: number;
  maxScaleSteps?: number;
  qualityIterations?: number;
  supportsQuality?: boolean;
  evaluate: (scale: number, quality: number) => Promise<{ value: T; size: number }>;
  onProgress?: (scale: number, quality: number, size: number, attempt: number) => void;
}

export interface ScaleFallbackResult<T> {
  value: T;
  size: number;
  scale: number;
  quality: number;
  metTarget: boolean;
  iterations: number;
}

/**
 * Two-stage solver for images:
 * - Stage 1: Binary search quality at initialScale (typically 1.0).
 * - Stage 2: If even minQuality exceeds targetBytes (or format is lossless like PNG),
 *   shrink dimensions iteratively using an area-proportional heuristic and re-solve quality.
 */
export async function solveWithScaleFallback<T>(
  options: ScaleFallbackOptions<T>,
): Promise<ScaleFallbackResult<T>> {
  const {
    targetBytes,
    minQuality,
    maxQuality,
    initialScale = 1.0,
    minScale = 0.1,
    maxScaleSteps = 6,
    qualityIterations = 7,
    supportsQuality = true,
    evaluate,
    onProgress,
  } = options;

  let totalIterations = 0;
  let currentScale = initialScale;
  let lastResult: ScaleFallbackResult<T> | null = null;

  for (let scaleStep = 0; scaleStep < maxScaleSteps; scaleStep++) {
    if (supportsQuality) {
      const solved = await solveTargetSize({
        targetBytes,
        minParam: minQuality,
        maxParam: maxQuality,
        maxIterations: scaleStep === 0 ? qualityIterations : Math.max(5, qualityIterations - 1),
        minStep: 0.015,
        evaluate: (q) => evaluate(currentScale, q),
        onIteration: (step) => {
          totalIterations++;
          onProgress?.(currentScale, step.param, step.size, totalIterations);
        },
      });

      lastResult = {
        value: solved.best.value,
        size: solved.best.size,
        scale: currentScale,
        quality: solved.best.param,
        metTarget: solved.metTarget,
        iterations: totalIterations,
      };

      if (solved.metTarget) {
        return lastResult;
      }

      if (currentScale <= minScale) {
        return lastResult;
      }

      // Heuristic: byte size roughly scales with pixel area (scale^2)
      const ratio = Math.sqrt(targetBytes / Math.max(solved.best.size, 1));
      const nextScale = Math.max(
        minScale,
        Math.min(currentScale * 0.8, currentScale * ratio * 0.92),
      );
      if (Math.abs(nextScale - currentScale) < 0.01) {
        return lastResult;
      }
      currentScale = nextScale;
    } else {
      // Lossless format (e.g., PNG): binary search directly on scale!
      const solved = await solveTargetSize({
        targetBytes,
        minParam: minScale,
        maxParam: initialScale,
        maxIterations: 8,
        minStep: 0.02,
        evaluate: (s) => evaluate(s, 1.0),
        onIteration: (step) => {
          totalIterations++;
          onProgress?.(step.param, 1.0, step.size, totalIterations);
        },
      });

      return {
        value: solved.best.value,
        size: solved.best.size,
        scale: solved.best.param,
        quality: 1.0,
        metTarget: solved.metTarget,
        iterations: totalIterations,
      };
    }
  }

  return lastResult!;
}

export interface VideoBitratePlan {
  videoBitrate: number;
  audioBitrate: number;
  targetWidth: number;
  targetHeight: number;
  fps: number;
}

/**
 * Computes an appropriate video bitrate, resolution, and FPS plan to fit targetBytes
 * given the video's duration and source dimensions.
 */
export function computeVideoBitratePlan(params: {
  targetBytes: number;
  durationSeconds: number;
  sourceWidth: number;
  sourceHeight: number;
  hasAudio: boolean;
  maxDimension?: number;
  maxFps?: number;
  bitrateScale?: number;
}): VideoBitratePlan {
  const duration = Math.max(params.durationSeconds, 0.25);
  const overheadFactor = 0.93; // reserve ~7% for container & VBR headroom
  const totalBitsPerSec = ((params.targetBytes * 8) / duration) * overheadFactor;

  // Choose audio bitrate proportionally so short/tiny targets don't starve video
  let audioBitrate = 0;
  if (params.hasAudio) {
    if (totalBitsPerSec < 250_000) audioBitrate = 32_000;
    else if (totalBitsPerSec < 600_000) audioBitrate = 64_000;
    else if (totalBitsPerSec < 1_500_000) audioBitrate = 96_000;
    else audioBitrate = 128_000;
  }

  const rawVideoBitrate = Math.max(
    80_000,
    Math.floor((totalBitsPerSec - audioBitrate) * (params.bitrateScale ?? 1.0)),
  );
  // Cap at 16 Mbps to avoid huge bloat when target is generous
  const videoBitrate = Math.min(16_000_000, rawVideoBitrate);

  // Pick a sensible max dimension for the available bitrate so frames don't turn into macroblock soup
  let autoMaxDim = 1920;
  if (videoBitrate < 350_000) autoMaxDim = 480;
  else if (videoBitrate < 750_000) autoMaxDim = 640;
  else if (videoBitrate < 1_500_000) autoMaxDim = 854;
  else if (videoBitrate < 3_000_000) autoMaxDim = 1280;

  const effectiveMaxDim = params.maxDimension
    ? Math.min(params.maxDimension, autoMaxDim)
    : autoMaxDim;

  const longest = Math.max(params.sourceWidth, params.sourceHeight, 1);
  const scale = longest > effectiveMaxDim ? effectiveMaxDim / longest : 1;

  // H.264/VP9 require even dimensions (multiples of 2)
  const makeEven = (n: number) => Math.max(2, Math.floor(n / 2) * 2);
  const targetWidth = makeEven(Math.round(params.sourceWidth * scale));
  const targetHeight = makeEven(Math.round(params.sourceHeight * scale));

  let fps = params.maxFps ?? 30;
  if (videoBitrate < 300_000) fps = Math.min(fps, 15);
  else if (videoBitrate < 650_000) fps = Math.min(fps, 24);

  return {
    videoBitrate,
    audioBitrate,
    targetWidth,
    targetHeight,
    fps,
  };
}
