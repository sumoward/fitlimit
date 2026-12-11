import { ArrayBufferTarget as Mp4ArrayBufferTarget, Muxer as Mp4Muxer } from 'mp4-muxer';
import { ArrayBufferTarget as WebmArrayBufferTarget, Muxer as WebmMuxer } from 'webm-muxer';
import { buildOutputFilename, formatToMime } from './presets';
import { computeVideoBitratePlan } from './solver';
import type { CompressionProgress, CompressionResult, ParsedRecipe } from './types';

export type VideoOutputFormat = 'mp4' | 'webm';

interface LoadedVideo {
  element: HTMLVideoElement;
  url: string;
  duration: number;
  width: number;
  height: number;
  cleanup: () => void;
}

async function loadVideoElement(file: File): Promise<LoadedVideo> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;

  try {
    await new Promise<void>((resolve, reject) => {
      const onLoaded = () => {
        cleanupListeners();
        resolve();
      };
      const onError = () => {
        cleanupListeners();
        reject(new Error('Browser could not decode this video file'));
      };
      const cleanupListeners = () => {
        video.removeEventListener('loadedmetadata', onLoaded);
        video.removeEventListener('error', onError);
      };
      video.addEventListener('loadedmetadata', onLoaded);
      video.addEventListener('error', onError);
    });
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }

  return {
    element: video,
    url,
    duration: Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1,
    width: video.videoWidth || 1280,
    height: video.videoHeight || 720,
    cleanup: () => {
      video.pause();
      video.removeAttribute('src');
      video.load();
      URL.revokeObjectURL(url);
    },
  };
}

async function seekVideo(video: HTMLVideoElement, timeSeconds: number): Promise<void> {
  if (Math.abs(video.currentTime - timeSeconds) < 0.001) return;
  await new Promise<void>((resolve, reject) => {
    const onSeeked = () => {
      cleanup();
      resolve();
    };
    const onError = () => {
      cleanup();
      reject(new Error('Failed seeking video frame'));
    };
    const cleanup = () => {
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };
    video.addEventListener('seeked', onSeeked);
    video.addEventListener('error', onError);
    video.currentTime = timeSeconds;
  });
}

async function pickSupportedVideoCodec(
  format: VideoOutputFormat,
  width: number,
  height: number,
  bitrate: number,
  fps: number,
): Promise<{ codec: string; muxerCodec: 'avc' | 'V_VP9' | 'V_VP8' } | null> {
  if (typeof VideoEncoder === 'undefined') return null;

  const candidates: Array<{ codec: string; muxerCodec: 'avc' | 'V_VP9' | 'V_VP8' }> =
    format === 'mp4'
      ? [
          { codec: 'avc1.42001f', muxerCodec: 'avc' },
          { codec: 'avc1.4d0028', muxerCodec: 'avc' },
          { codec: 'avc1.640028', muxerCodec: 'avc' },
        ]
      : [
          { codec: 'vp09.00.10.08', muxerCodec: 'V_VP9' },
          { codec: 'vp8', muxerCodec: 'V_VP8' },
        ];

  for (const candidate of candidates) {
    try {
      const support = await VideoEncoder.isConfigSupported({
        codec: candidate.codec,
        width,
        height,
        bitrate,
        framerate: fps,
        bitrateMode: 'variable',
      });
      if (support.supported) {
        return candidate;
      }
    } catch {
      // Try next codec candidate
    }
  }
  return null;
}

async function encodeVideoWithWebCodecs(params: {
  loaded: LoadedVideo;
  format: VideoOutputFormat;
  width: number;
  height: number;
  bitrate: number;
  fps: number;
  onFrameProgress?: (ratio: number) => void;
}): Promise<Blob> {
  const { loaded, format, width, height, bitrate, fps, onFrameProgress } = params;
  const codecChoice = await pickSupportedVideoCodec(format, width, height, bitrate, fps);
  if (!codecChoice) {
    throw new Error(`WebCodecs encoder unavailable for ${format.toUpperCase()}`);
  }

  let mp4Muxer: Mp4Muxer<Mp4ArrayBufferTarget> | null = null;
  let webmMuxer: WebmMuxer<WebmArrayBufferTarget> | null = null;
  const mp4Target = new Mp4ArrayBufferTarget();
  const webmTarget = new WebmArrayBufferTarget();

  if (format === 'mp4') {
    mp4Muxer = new Mp4Muxer({
      target: mp4Target,
      video: { codec: 'avc', width, height },
      fastStart: 'in-memory',
      firstTimestampBehavior: 'offset',
    });
  } else {
    webmMuxer = new WebmMuxer({
      target: webmTarget,
      video: {
        codec: codecChoice.muxerCodec === 'V_VP9' ? 'V_VP9' : 'V_VP8',
        width,
        height,
        frameRate: fps,
      },
      firstTimestampBehavior: 'offset',
    });
  }

  let encoderError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (mp4Muxer) mp4Muxer.addVideoChunk(chunk, meta);
      else if (webmMuxer) webmMuxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure({
    codec: codecChoice.codec,
    width,
    height,
    bitrate,
    framerate: fps,
    bitrateMode: 'variable',
    latencyMode: 'quality',
  });

  const canvas =
    typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(width, height)
      : Object.assign(document.createElement('canvas'), { width, height });
  const ctx = canvas.getContext('2d') as
    | OffscreenCanvasRenderingContext2D
    | CanvasRenderingContext2D
    | null;
  if (!ctx) {
    encoder.close();
    throw new Error('Could not create 2D canvas context for video encoding');
  }

  const totalFrames = Math.max(1, Math.floor(loaded.duration * fps));
  const frameDurationUs = Math.round(1_000_000 / fps);
  const keyFrameInterval = Math.max(1, Math.round(fps * 2));

  try {
    for (let i = 0; i < totalFrames; i++) {
      if (encoderError) throw encoderError;
      const t = Math.min(loaded.duration - 0.001, i / fps);
      await seekVideo(loaded.element, Math.max(0, t));
      ctx.drawImage(loaded.element, 0, 0, width, height);

      const frame = new VideoFrame(canvas, {
        timestamp: i * frameDurationUs,
        duration: frameDurationUs,
      });

      // Backpressure so we don't exhaust encoder queues on long videos
      while (encoder.encodeQueueSize > 8) {
        await new Promise((r) => setTimeout(r, 10));
      }

      encoder.encode(frame, { keyFrame: i % keyFrameInterval === 0 });
      frame.close();
      onFrameProgress?.((i + 1) / totalFrames);
    }

    await encoder.flush();
    if (encoderError) throw encoderError;
  } finally {
    if (encoder.state !== 'closed') {
      encoder.close();
    }
  }

  if (mp4Muxer) {
    mp4Muxer.finalize();
    return new Blob([mp4Target.buffer], { type: 'video/mp4' });
  }
  webmMuxer!.finalize();
  return new Blob([webmTarget.buffer], { type: 'video/webm' });
}

async function encodeVideoWithMediaRecorderFallback(params: {
  loaded: LoadedVideo;
  width: number;
  height: number;
  bitrate: number;
  fps: number;
  onFrameProgress?: (ratio: number) => void;
}): Promise<Blob> {
  const { loaded, width, height, bitrate, fps, onFrameProgress } = params;
  if (typeof MediaRecorder === 'undefined') {
    throw new Error('Neither WebCodecs nor MediaRecorder is available in this browser');
  }

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to acquire 2D context for fallback video recorder');

  const mimeCandidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? 'video/webm';

  const stream = canvas.captureStream(fps);
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: bitrate,
  });

  const chunks: Blob[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunks.push(ev.data);
  };

  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
    recorder.onerror = () => reject(new Error('MediaRecorder failed while compressing video'));
  });

  loaded.element.currentTime = 0;
  recorder.start(250);
  await loaded.element.play();

  const drawLoop = () => {
    if (loaded.element.paused || loaded.element.ended) return;
    ctx.drawImage(loaded.element, 0, 0, width, height);
    onFrameProgress?.(Math.min(1, loaded.element.currentTime / loaded.duration));
    requestAnimationFrame(drawLoop);
  };
  drawLoop();

  await new Promise<void>((resolve) => {
    loaded.element.onended = () => resolve();
  });

  recorder.stop();
  return stopped;
}

export async function compressVideo(options: {
  file: File;
  recipe: ParsedRecipe;
  targetFormat: VideoOutputFormat;
  onProgress?: (progress: CompressionProgress) => void;
}): Promise<CompressionResult> {
  const { file, recipe, targetFormat, onProgress } = options;
  const startedAt = performance.now();

  onProgress?.({ stage: 'Reading video metadata', percent: 5 });
  const loaded = await loadVideoElement(file);

  try {
    const inputMatchesFormat = file.type.toLowerCase() === formatToMime(targetFormat);
    const longest = Math.max(loaded.width, loaded.height, 1);
    const fitsDim = !recipe.maxDimension || longest <= recipe.maxDimension;

    if (file.size <= recipe.targetBytes && inputMatchesFormat && fitsDim && !recipe.maxFps) {
      onProgress?.({ stage: 'Already under limit', percent: 100 });
      return {
        blob: file,
        filename: file.name,
        mimeType: formatToMime(targetFormat),
        format: targetFormat,
        mediaKind: 'video',
        originalSize: file.size,
        compressedSize: file.size,
        savedBytes: 0,
        savedPercent: 0,
        targetBytes: recipe.targetBytes,
        metTarget: true,
        width: loaded.width,
        height: loaded.height,
        originalWidth: loaded.width,
        originalHeight: loaded.height,
        iterations: 0,
        durationMs: Math.round(performance.now() - startedAt),
        passthrough: true,
        note: 'Already under target size',
      };
    }

    let bitrateScale = 1.0;
    let bestBlob: Blob | null = null;
    let bestWidth = loaded.width;
    let bestHeight = loaded.height;
    let actualFormat: VideoOutputFormat = targetFormat;
    let iterations = 0;
    let usedFallback = false;

    const maxPasses = 3;
    for (let pass = 1; pass <= maxPasses; pass++) {
      iterations = pass;
      const plan = computeVideoBitratePlan({
        targetBytes: recipe.targetBytes,
        durationSeconds: loaded.duration,
        sourceWidth: loaded.width,
        sourceHeight: loaded.height,
        hasAudio: false, // WebCodecs path encodes video track cleanly without audio demux overhead
        maxDimension: recipe.maxDimension,
        maxFps: recipe.maxFps,
        bitrateScale,
      });

      const passBasePct = Math.round(((pass - 1) / maxPasses) * 85) + 10;
      const passSpanPct = Math.round(85 / maxPasses);

      onProgress?.({
        stage: `Encoding video pass ${pass}`,
        percent: passBasePct,
        detail: `${plan.targetWidth}×${plan.targetHeight} · ${Math.round(plan.videoBitrate / 1000)} kbps · ${plan.fps} fps`,
      });

      let blob: Blob;
      try {
        blob = await encodeVideoWithWebCodecs({
          loaded,
          format: targetFormat,
          width: plan.targetWidth,
          height: plan.targetHeight,
          bitrate: plan.videoBitrate,
          fps: plan.fps,
          onFrameProgress: (r) => {
            onProgress?.({
              stage: `Encoding video pass ${pass}`,
              percent: Math.min(96, Math.round(passBasePct + r * passSpanPct)),
              detail: `${plan.targetWidth}×${plan.targetHeight} · ${Math.round(plan.videoBitrate / 1000)} kbps`,
            });
          },
        });
        actualFormat = targetFormat;
      } catch {
        usedFallback = true;
        actualFormat = 'webm';
        blob = await encodeVideoWithMediaRecorderFallback({
          loaded,
          width: plan.targetWidth,
          height: plan.targetHeight,
          bitrate: plan.videoBitrate,
          fps: plan.fps,
          onFrameProgress: (r) => {
            onProgress?.({
              stage: `Fallback encode pass ${pass}`,
              percent: Math.min(96, Math.round(passBasePct + r * passSpanPct)),
            });
          },
        });
      }

      if (!bestBlob || (blob.size <= recipe.targetBytes && bestBlob.size > recipe.targetBytes) || blob.size < bestBlob.size) {
        bestBlob = blob;
        bestWidth = plan.targetWidth;
        bestHeight = plan.targetHeight;
      }

      if (blob.size <= recipe.targetBytes) {
        break;
      }

      // Overshot target: scale bitrate proportionally with safety headroom
      const ratio = recipe.targetBytes / Math.max(blob.size, 1);
      bitrateScale *= Math.min(0.85, ratio * 0.9);
    }

    const finalBlob = bestBlob!;
    const compressedSize = finalBlob.size;
    const savedBytes = file.size - compressedSize;
    const savedPercent = file.size > 0 ? Math.round((savedBytes / file.size) * 1000) / 10 : 0;

    onProgress?.({ stage: 'Done', percent: 100 });

    return {
      blob: finalBlob,
      filename: buildOutputFilename(file.name, actualFormat, recipe.targetBytes),
      mimeType: formatToMime(actualFormat),
      format: actualFormat,
      mediaKind: 'video',
      originalSize: file.size,
      compressedSize,
      savedBytes,
      savedPercent,
      targetBytes: recipe.targetBytes,
      metTarget: compressedSize <= recipe.targetBytes,
      width: bestWidth,
      height: bestHeight,
      originalWidth: loaded.width,
      originalHeight: loaded.height,
      iterations,
      durationMs: Math.round(performance.now() - startedAt),
      passthrough: false,
      note: usedFallback
        ? `${bestWidth}×${bestHeight} (MediaRecorder WebM fallback)`
        : `${bestWidth}×${bestHeight} · WebCodecs ${actualFormat.toUpperCase()}`,
    };
  } finally {
    loaded.cleanup();
  }
}
