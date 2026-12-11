import { useEffect, useState } from 'react';
import { formatBytes } from '../engine/presets';
import type { CompressionResult } from '../engine/types';

export interface PreviewModalProps {
  file: File;
  result: CompressionResult;
  onClose: () => void;
  onDownload: () => void;
  onCopy?: () => void;
  copied?: boolean;
}

export function PreviewModal({
  file,
  result,
  onClose,
  onDownload,
  onCopy,
  copied,
}: PreviewModalProps) {
  const [originalUrl, setOriginalUrl] = useState<string>('');
  const [compressedUrl, setCompressedUrl] = useState<string>('');
  const [viewMode, setViewMode] = useState<'split' | 'side'>('split');
  const [splitPos, setSplitPos] = useState<number>(50);

  useEffect(() => {
    const u1 = URL.createObjectURL(file);
    const u2 = URL.createObjectURL(result.blob);
    setOriginalUrl(u1);
    setCompressedUrl(u2);
    return () => {
      URL.revokeObjectURL(u1);
      URL.revokeObjectURL(u2);
    };
  }, [file, result.blob]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const isVideo = result.mediaKind === 'video';

  return (
    <div className="modal-backdrop" onClick={onClose} role="dialog" aria-modal="true">
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div>
            <h2 className="modal-title" title={result.filename}>
              {result.filename}
            </h2>
            <p className="modal-sub">
              {formatBytes(result.originalSize)} ({result.originalWidth}×{result.originalHeight})
              {' → '}
              <strong>{formatBytes(result.compressedSize)}</strong> ({result.width}×{result.height}
              ) ·{' '}
              <span className={result.savedBytes >= 0 ? 'text-emerald' : 'text-amber'}>
                {result.savedBytes >= 0
                  ? `-${result.savedPercent}%`
                  : `+${Math.abs(result.savedPercent)}%`}
              </span>
            </p>
          </div>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close preview">
            ✕
          </button>
        </div>

        {!isVideo && (
          <div className="modal-toolbar">
            <div className="segmented">
              <button
                type="button"
                className={viewMode === 'split' ? 'active' : ''}
                onClick={() => setViewMode('split')}
              >
                Split Compare
              </button>
              <button
                type="button"
                className={viewMode === 'side' ? 'active' : ''}
                onClick={() => setViewMode('side')}
              >
                Side by Side
              </button>
            </div>
            {viewMode === 'split' && (
              <label className="slider-control">
                <span>Split</span>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={splitPos}
                  onChange={(e) => setSplitPos(Number(e.target.value))}
                />
              </label>
            )}
          </div>
        )}

        <div className="modal-stage">
          {isVideo ? (
            <div className="side-by-side">
              <figure className="compare-pane">
                <figcaption>Original · {formatBytes(result.originalSize)}</figcaption>
                {originalUrl && <video src={originalUrl} controls muted loop playsInline />}
              </figure>
              <figure className="compare-pane">
                <figcaption>
                  Compressed ({result.format.toUpperCase()}) · {formatBytes(result.compressedSize)}
                </figcaption>
                {compressedUrl && <video src={compressedUrl} controls muted loop playsInline />}
              </figure>
            </div>
          ) : viewMode === 'split' ? (
            <div className="split-stage">
              {compressedUrl && (
                <img src={compressedUrl} alt="Compressed" className="split-img base" />
              )}
              {originalUrl && (
                <div
                  className="split-overlay"
                  style={{ clipPath: `inset(0 ${100 - splitPos}% 0 0)` }}
                >
                  <img src={originalUrl} alt="Original" className="split-img" />
                </div>
              )}
              <div className="split-divider" style={{ left: `${splitPos}%` }} />
              <span className="split-label left">Original · {formatBytes(result.originalSize)}</span>
              <span className="split-label right">
                {result.format.toUpperCase()} · {formatBytes(result.compressedSize)}
              </span>
            </div>
          ) : (
            <div className="side-by-side">
              <figure className="compare-pane">
                <figcaption>Original · {formatBytes(result.originalSize)}</figcaption>
                {originalUrl && <img src={originalUrl} alt="Original" />}
              </figure>
              <figure className="compare-pane">
                <figcaption>
                  {result.format.toUpperCase()} · {formatBytes(result.compressedSize)}
                </figcaption>
                {compressedUrl && <img src={compressedUrl} alt="Compressed" />}
              </figure>
            </div>
          )}
        </div>

        <div className="modal-footer">
          <span className="meta-note">
            {result.note ? `${result.note} · ` : ''}
            {result.iterations} pass{result.iterations === 1 ? '' : 'es'} · {result.durationMs}ms
          </span>
          <div className="modal-actions">
            {!isVideo && onCopy && (
              <button type="button" className="btn-secondary" onClick={onCopy}>
                {copied ? 'Copied!' : 'Copy Image'}
              </button>
            )}
            <button type="button" className="btn-primary" onClick={onDownload}>
              Download
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
