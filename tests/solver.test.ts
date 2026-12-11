import { describe, expect, it } from 'vitest';
import { MB } from '../src/engine/presets';
import {
  computeVideoBitratePlan,
  solveTargetSize,
  solveWithScaleFallback,
} from '../src/engine/solver';

describe('solveTargetSize', () => {
  it('returns in 1 iteration when maxParam already fits targetBytes', async () => {
    const res = await solveTargetSize({
      targetBytes: 1_000_000,
      minParam: 0.1,
      maxParam: 0.95,
      evaluate: async (q) => ({ value: `q=${q}`, size: Math.round(q * 500_000) }),
    });

    expect(res.metTarget).toBe(true);
    expect(res.iterations).toBe(1);
    expect(res.best.param).toBe(0.95);
    expect(res.best.size).toBeLessThanOrEqual(1_000_000);
  });

  it('binary searches to find the highest quality <= targetBytes', async () => {
    const targetBytes = 500_000;
    const res = await solveTargetSize({
      targetBytes,
      minParam: 0.05,
      maxParam: 0.95,
      maxIterations: 10,
      toleranceRatio: 0.96,
      evaluate: async (q) => ({
        value: q,
        // Monotonic non-linear curve: 100 KB at q=0, 1.1 MB at q=1
        size: Math.round(100_000 + q * q * 1_000_000),
      }),
    });

    expect(res.metTarget).toBe(true);
    expect(res.best.size).toBeLessThanOrEqual(targetBytes);
    // Expected q around sqrt(0.4) ~= 0.632
    expect(res.best.param).toBeGreaterThan(0.58);
    expect(res.best.param).toBeLessThanOrEqual(0.64);
  });

  it('reports metTarget=false and returns smallest candidate if even minParam exceeds limit', async () => {
    const res = await solveTargetSize({
      targetBytes: 50_000,
      minParam: 0.1,
      maxParam: 0.9,
      maxIterations: 6,
      evaluate: async (q) => ({ value: q, size: Math.round(100_000 + q * 500_000) }),
    });

    expect(res.metTarget).toBe(false);
    expect(res.best.param).toBe(0.1);
  });
});

describe('solveWithScaleFallback', () => {
  it('stays at full resolution when quality reduction is enough', async () => {
    const res = await solveWithScaleFallback({
      targetBytes: 400_000,
      minQuality: 0.1,
      maxQuality: 0.94,
      evaluate: async (scale, quality) => ({
        value: { scale, quality },
        size: Math.round(scale * scale * (100_000 + quality * 900_000)),
      }),
    });

    expect(res.metTarget).toBe(true);
    expect(res.scale).toBe(1.0);
    expect(res.size).toBeLessThanOrEqual(400_000);
  });

  it('downscales when minQuality at full resolution still exceeds targetBytes', async () => {
    const res = await solveWithScaleFallback({
      targetBytes: 200_000,
      minQuality: 0.1,
      maxQuality: 0.94,
      evaluate: async (scale, quality) => ({
        value: { scale, quality },
        // At scale=1, min size is 500 KB -> must downscale!
        size: Math.round(scale * scale * (500_000 + quality * 2_000_000)),
      }),
    });

    expect(res.metTarget).toBe(true);
    expect(res.scale).toBeLessThan(1.0);
    expect(res.size).toBeLessThanOrEqual(200_000);
  });

  it('solves lossless formats by binary searching scale directly', async () => {
    const res = await solveWithScaleFallback({
      targetBytes: 300_000,
      minQuality: 1,
      maxQuality: 1,
      supportsQuality: false,
      evaluate: async (scale) => ({
        value: scale,
        size: Math.round(scale * scale * 1_200_000),
      }),
    });

    expect(res.metTarget).toBe(true);
    expect(res.scale).toBeCloseTo(0.5, 1);
    expect(res.size).toBeLessThanOrEqual(300_000);
  });
});

describe('computeVideoBitratePlan', () => {
  it('computes even dimensions and appropriate bitrate for target size and duration', () => {
    const plan = computeVideoBitratePlan({
      targetBytes: 8 * MB,
      durationSeconds: 30,
      sourceWidth: 1921,
      sourceHeight: 1081,
      hasAudio: true,
    });

    expect(plan.targetWidth % 2).toBe(0);
    expect(plan.targetHeight % 2).toBe(0);
    const estimatedBytes = ((plan.videoBitrate + plan.audioBitrate) * 30) / 8;
    expect(estimatedBytes).toBeLessThanOrEqual(8 * MB);
  });

  it('reduces resolution and fps under tight bitrate budgets', () => {
    const plan = computeVideoBitratePlan({
      targetBytes: 2 * MB,
      durationSeconds: 60,
      sourceWidth: 1920,
      sourceHeight: 1080,
      hasAudio: false,
    });

    expect(plan.targetWidth).toBeLessThanOrEqual(480);
    expect(plan.fps).toBeLessThanOrEqual(15);
  });

  it('respects user maxDimension and maxFps overrides', () => {
    const plan = computeVideoBitratePlan({
      targetBytes: 25 * MB,
      durationSeconds: 10,
      sourceWidth: 3840,
      sourceHeight: 2160,
      hasAudio: false,
      maxDimension: 1280,
      maxFps: 24,
    });

    expect(Math.max(plan.targetWidth, plan.targetHeight)).toBeLessThanOrEqual(1280);
    expect(plan.fps).toBeLessThanOrEqual(24);
  });
});
