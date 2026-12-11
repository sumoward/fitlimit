import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { compressMedia, detectMediaKind } from '../engine/pipeline';
import { formatBytes, PRESETS } from '../engine/presets';
import { parseRecipe } from '../engine/recipeParser';
import type { CompressionProgress, CompressionResult, MediaKind, ParsedRecipe } from '../engine/types';
import {
  copyImageBlobToClipboard,
  downloadAllAsZip,
  downloadBlob,
  extractFilesFromClipboard,
  extractFilesFromDataTransfer,
} from './fileUtils';
import { PreviewModal } from './PreviewModal';

type ItemStatus = 'queued' | 'processing' | 'done' | 'error';

interface QueueItem {
  id: string;
  file: File;
  kind: MediaKind;
  thumbUrl: string;
  status: ItemStatus;
  progress: CompressionProgress;
  result?: CompressionResult;
  error?: string;
}

const STORAGE_KEY = 'fitlimit_last_recipe';

function loadSavedRecipe(cb: (val: string) => void) {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    chrome.storage.local.get(STORAGE_KEY, (data) => {
      if (typeof data[STORAGE_KEY] === 'string' && data[STORAGE_KEY].trim()) {
        cb(data[STORAGE_KEY]);
      }
    });
    return;
  }
  const local = window.localStorage.getItem(STORAGE_KEY);
  if (local) cb(local);
}

function saveRecipe(val: string) {
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    chrome.storage.local.set({ [STORAGE_KEY]: val }).catch(() => {});
  } else {
    window.localStorage.setItem(STORAGE_KEY, val);
  }
}

export function App({ mode }: { mode: 'popup' | 'sidepanel' }) {
  const [recipeInput, setRecipeInput] = useState<string>('8mb');
  const [items, setItems] = useState<QueueItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [zipBusy, setZipBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const itemsRef = useRef<QueueItem[]>([]);
  itemsRef.current = items;

  const parsed = useMemo(() => parseRecipe(recipeInput), [recipeInput]);

  useEffect(() => {
    loadSavedRecipe((saved) => setRecipeInput(saved));
  }, []);

  useEffect(() => {
    if (parsed.ok) {
      saveRecipe(recipeInput.trim());
    }
  }, [parsed.ok, recipeInput]);

  // Revoke object URLs on unmount
  useEffect(() => {
    return () => {
      for (const item of itemsRef.current) {
        URL.revokeObjectURL(item.thumbUrl);
      }
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2600);
  }, []);

  const runCompressionForItem = useCallback(async (item: QueueItem, recipe: ParsedRecipe) => {
    setItems((prev) =>
      prev.map((it) =>
        it.id === item.id
          ? {
              ...it,
              status: 'processing',
              error: undefined,
              progress: { stage: 'Starting…', percent: 5 },
            }
          : it,
      ),
    );

    try {
      const result = await compressMedia({
        file: item.file,
        recipe,
        onProgress: (progress) => {
          setItems((prev) =>
            prev.map((it) => (it.id === item.id ? { ...it, progress } : it)),
          );
        },
      });

      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? {
                ...it,
                status: 'done',
                result,
                progress: { stage: 'Done', percent: 100 },
              }
            : it,
        ),
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Compression failed';
      setItems((prev) =>
        prev.map((it) =>
          it.id === item.id
            ? {
                ...it,
                status: 'error',
                error: message,
                progress: { stage: 'Failed', percent: 0 },
              }
            : it,
        ),
      );
    }
  }, []);

  const enqueueFiles = useCallback(
    (incoming: File[]) => {
      const supported = incoming
        .map((file) => ({ file, kind: detectMediaKind(file) }))
        .filter((x): x is { file: File; kind: MediaKind } => x.kind !== null);

      if (supported.length === 0) {
        showToast('No supported images, GIFs, or videos found');
        return;
      }

      const created: QueueItem[] = supported.map(({ file, kind }) => ({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        file,
        kind,
        thumbUrl: URL.createObjectURL(file),
        status: 'queued',
        progress: { stage: 'Queued', percent: 0 },
      }));

      setItems((prev) => [...created, ...prev]);

      if (parsed.ok) {
        // Compress sequentially so we don't overwhelm GPU/memory on large video batches
        void (async () => {
          for (const item of created) {
            await runCompressionForItem(item, parsed.recipe);
          }
        })();
      }
    },
    [parsed, runCompressionForItem, showToast],
  );

  // Global Ctrl+V clipboard paste listener for screenshots and copied images
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const files = extractFilesFromClipboard(e.clipboardData);
      if (files.length > 0) {
        e.preventDefault();
        enqueueFiles(files);
        showToast(`Pasted ${files.length} item${files.length > 1 ? 's' : ''} from clipboard`);
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [enqueueFiles, showToast]);

  const handleDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      const files = await extractFilesFromDataTransfer(e.dataTransfer);
      enqueueFiles(files);
    },
    [enqueueFiles],
  );

  const handleRecompressAll = useCallback(() => {
    if (!parsed.ok) return;
    const snapshot = [...itemsRef.current];
    void (async () => {
      for (const item of snapshot) {
        await runCompressionForItem(item, parsed.recipe);
      }
    })();
  }, [parsed, runCompressionForItem]);

  const handleRemoveItem = useCallback((id: string) => {
    setItems((prev) => {
      const target = prev.find((i) => i.id === id);
      if (target) URL.revokeObjectURL(target.thumbUrl);
      return prev.filter((i) => i.id !== id);
    });
    setPreviewId((prev) => (prev === id ? null : prev));
  }, []);

  const handleClearAll = useCallback(() => {
    for (const item of itemsRef.current) {
      URL.revokeObjectURL(item.thumbUrl);
    }
    setItems([]);
    setPreviewId(null);
  }, []);

  const handleCopyItem = useCallback(
    async (item: QueueItem) => {
      if (!item.result) return;
      try {
        await copyImageBlobToClipboard(item.result.blob);
        setCopiedId(item.id);
        showToast('Copied image to clipboard');
        setTimeout(() => setCopiedId((prev) => (prev === item.id ? null : prev)), 1800);
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Copy failed');
      }
    },
    [showToast],
  );

  const handleDownloadZip = useCallback(async () => {
    const ready = items.filter((i) => i.status === 'done' && i.result);
    if (ready.length === 0) return;
    setZipBusy(true);
    try {
      await downloadAllAsZip(
        ready.map((i) => ({ blob: i.result!.blob, filename: i.result!.filename })),
      );
    } finally {
      setZipBusy(false);
    }
  }, [items]);

  const handleOpenSidePanel = useCallback(async () => {
    if (typeof chrome === 'undefined') return;
    try {
      const win = await chrome.windows.getCurrent();
      if (chrome.sidePanel?.open && typeof win.id === 'number') {
        await chrome.sidePanel.open({ windowId: win.id });
        window.close();
      } else if (chrome.runtime?.sendMessage) {
        chrome.runtime.sendMessage({ type: 'OPEN_SIDE_PANEL', windowId: win.id });
      }
    } catch {
      showToast('Open the Side Panel from Chrome’s toolbar');
    }
  }, [showToast]);

  const completedItems = items.filter((i) => i.status === 'done' && i.result);
  const totalOriginal = completedItems.reduce((acc, i) => acc + (i.result?.originalSize ?? 0), 0);
  const totalCompressed = completedItems.reduce(
    (acc, i) => acc + (i.result?.compressedSize ?? 0),
    0,
  );
  const totalSaved = Math.max(0, totalOriginal - totalCompressed);
  const previewItem = items.find((i) => i.id === previewId && i.result);

  return (
    <div className={`app-shell mode-${mode}`}>
      <header className="app-header">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            ⇥⇤
          </div>
          <div>
            <h1>FitLimit</h1>
            <span className="privacy-pill">100% Local · Zero Uploads</span>
          </div>
        </div>
        {mode === 'popup' && (
          <button
            type="button"
            className="btn-ghost"
            onClick={handleOpenSidePanel}
            title="Open persistent Side Panel for batch workflows"
          >
            Side Panel ↗
          </button>
        )}
      </header>

      <section className="recipe-section">
        <label className="recipe-label" htmlFor="recipe-input">
          <span>Target Recipe</span>
          <span className="recipe-hint">e.g. webp 500kb · mp4 10mb · gif 8mb · discord</span>
        </label>
        <div className={`recipe-input-wrap ${parsed.ok ? 'valid' : 'invalid'}`}>
          <input
            id="recipe-input"
            type="text"
            value={recipeInput}
            onChange={(e) => setRecipeInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && parsed.ok && items.length > 0) {
                handleRecompressAll();
              }
            }}
            placeholder="webp 500kb, mp4 10mb, gif 8mb, discord..."
            spellCheck={false}
            autoComplete="off"
          />
          {parsed.ok && (
            <span className="recipe-badge">
              {parsed.recipe.format.toUpperCase()} ≤ {formatBytes(parsed.recipe.targetBytes)}
              {parsed.recipe.maxDimension ? ` · ${parsed.recipe.maxDimension}px` : ''}
              {parsed.recipe.maxFps ? ` · ${parsed.recipe.maxFps}fps` : ''}
            </span>
          )}
        </div>
        {!parsed.ok && <p className="recipe-error">{parsed.error}</p>}

        <div className="preset-row" role="group" aria-label="Upload limit presets">
          {PRESETS.map((preset) => {
            const active =
              parsed.ok &&
              parsed.recipe.targetBytes === preset.targetBytes &&
              (parsed.recipe.presetId === preset.id ||
                recipeInput.trim().toLowerCase() === preset.recipeText);
            return (
              <button
                key={preset.id}
                type="button"
                className={`preset-pill ${active ? 'active' : ''}`}
                title={preset.description}
                onClick={() => setRecipeInput(preset.recipeText)}
              >
                <span className="preset-name">{preset.label}</span>
                <span className="preset-size">{formatBytes(preset.targetBytes)}</span>
              </button>
            );
          })}
        </div>
      </section>

      <section
        className={`dropzone ${isDragging ? 'dragging' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        onClick={() => fileInputRef.current?.click()}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept="image/*,video/*"
          className="sr-only"
          onChange={(e) => {
            if (e.target.files) enqueueFiles(Array.from(e.target.files));
            e.target.value = '';
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          webkitdirectory=""
          className="sr-only"
          onChange={(e) => {
            if (e.target.files) enqueueFiles(Array.from(e.target.files));
            e.target.value = '';
          }}
        />
        <div className="dropzone-main">
          <strong>Drop images, GIFs, videos, or folders</strong>
          <span>
            or click to browse · press <kbd>Ctrl+V</kbd> to paste a screenshot
          </span>
        </div>
        <button
          type="button"
          className="btn-folder"
          onClick={(e) => {
            e.stopPropagation();
            folderInputRef.current?.click();
          }}
        >
          Pick Folder
        </button>
      </section>

      {items.length > 0 && (
        <section className="queue-section">
          <div className="queue-bar">
            <div className="queue-stats">
              <strong>
                {items.length} file{items.length === 1 ? '' : 's'}
              </strong>
              {totalSaved > 0 && (
                <span className="text-emerald">Saved {formatBytes(totalSaved)}</span>
              )}
            </div>
            <div className="queue-actions">
              <button
                type="button"
                className="btn-xs"
                disabled={!parsed.ok}
                onClick={handleRecompressAll}
                title="Re-compress all queued files with current recipe"
              >
                Re-run
              </button>
              {completedItems.length >= 2 && (
                <button
                  type="button"
                  className="btn-xs btn-accent"
                  disabled={zipBusy}
                  onClick={handleDownloadZip}
                >
                  {zipBusy ? 'Zipping…' : `ZIP (${completedItems.length})`}
                </button>
              )}
              <button type="button" className="btn-xs" onClick={handleClearAll}>
                Clear
              </button>
            </div>
          </div>

          <ul className="queue-list">
            {items.map((item) => {
              const res = item.result;
              return (
                <li key={item.id} className={`queue-card status-${item.status}`}>
                  <div className="thumb-box">
                    {item.kind === 'video' ? (
                      <video src={item.thumbUrl} muted playsInline />
                    ) : (
                      <img src={item.thumbUrl} alt="" />
                    )}
                    <span className="kind-tag">{item.kind.toUpperCase()}</span>
                  </div>

                  <div className="card-body">
                    <div className="card-top">
                      <span className="card-name" title={item.file.name}>
                        {res ? res.filename : item.file.name}
                      </span>
                      <button
                        type="button"
                        className="btn-remove"
                        aria-label="Remove item"
                        onClick={() => handleRemoveItem(item.id)}
                      >
                        ✕
                      </button>
                    </div>

                    {item.status === 'processing' || item.status === 'queued' ? (
                      <div className="progress-wrap">
                        <div className="progress-meta">
                          <span>{item.progress.stage}</span>
                          {item.progress.detail && <span>{item.progress.detail}</span>}
                        </div>
                        <div className="progress-track">
                          <div
                            className="progress-fill"
                            style={{ width: `${Math.max(4, item.progress.percent)}%` }}
                          />
                        </div>
                      </div>
                    ) : item.status === 'error' ? (
                      <p className="card-error">{item.error}</p>
                    ) : res ? (
                      <>
                        <div className="size-row">
                          <span className="mono">{formatBytes(res.originalSize)}</span>
                          <span className="arrow">→</span>
                          <strong className="mono">{formatBytes(res.compressedSize)}</strong>
                          <span
                            className={`delta-pill ${res.savedBytes >= 0 ? 'saved' : 'grew'}`}
                          >
                            {res.savedBytes >= 0
                              ? `-${res.savedPercent}%`
                              : `+${Math.abs(res.savedPercent)}%`}
                          </span>
                          <span
                            className={`target-pill ${res.metTarget ? 'ok' : 'warn'}`}
                            title={
                              res.metTarget
                                ? `Fits under ${formatBytes(res.targetBytes)}`
                                : `Closest achievable fit for ${formatBytes(res.targetBytes)}`
                            }
                          >
                            {res.metTarget ? 'Fits' : 'Closest'}
                          </span>
                        </div>
                        <div className="card-actions">
                          <button
                            type="button"
                            className="btn-xs"
                            onClick={() => setPreviewId(item.id)}
                          >
                            Preview
                          </button>
                          {item.kind !== 'video' && (
                            <button
                              type="button"
                              className="btn-xs"
                              onClick={() => handleCopyItem(item)}
                            >
                              {copiedId === item.id ? 'Copied!' : 'Copy'}
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn-xs btn-accent"
                            onClick={() => downloadBlob(res.blob, res.filename)}
                          >
                            Download
                          </button>
                        </div>
                      </>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {toast && <div className="toast">{toast}</div>}

      {previewItem && previewItem.result && (
        <PreviewModal
          file={previewItem.file}
          result={previewItem.result}
          onClose={() => setPreviewId(null)}
          onDownload={() =>
            downloadBlob(previewItem.result!.blob, previewItem.result!.filename)
          }
          onCopy={
            previewItem.kind !== 'video' ? () => handleCopyItem(previewItem) : undefined
          }
          copied={copiedId === previewItem.id}
        />
      )}
    </div>
  );
}
