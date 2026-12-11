import JSZip from 'jszip';
import { detectMediaKind } from '../engine/pipeline';

interface FileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: FileSystemEntryLike[]) => void,
      error?: (err: unknown) => void,
    ) => void;
  };
}

async function readEntryRecursively(entry: FileSystemEntryLike): Promise<File[]> {
  if (entry.isFile && entry.file) {
    return new Promise<File[]>((resolve) => {
      entry.file!(
        (file) => resolve([file]),
        () => resolve([]),
      );
    });
  }

  if (entry.isDirectory && entry.createReader) {
    const reader = entry.createReader();
    const allEntries: FileSystemEntryLike[] = [];

    // readEntries may return batches of up to 100 entries until empty
    while (true) {
      const batch = await new Promise<FileSystemEntryLike[]>((resolve) => {
        reader.readEntries(
          (entries) => resolve(entries),
          () => resolve([]),
        );
      });
      if (batch.length === 0) break;
      allEntries.push(...batch);
    }

    const nested = await Promise.all(allEntries.map(readEntryRecursively));
    return nested.flat();
  }

  return [];
}

/**
 * Extracts supported media files from a drag-and-drop DataTransfer,
 * recursively traversing any dropped folders.
 */
export async function extractFilesFromDataTransfer(dt: DataTransfer): Promise<File[]> {
  const items = Array.from(dt.items ?? []);
  const entries: FileSystemEntryLike[] = [];

  for (const item of items) {
    const withEntry = item as DataTransferItem & {
      webkitGetAsEntry?: () => FileSystemEntryLike | null;
    };
    const entry = withEntry.webkitGetAsEntry?.();
    if (entry) {
      entries.push(entry);
    }
  }

  let files: File[];
  if (entries.length > 0) {
    const nested = await Promise.all(entries.map(readEntryRecursively));
    files = nested.flat();
  } else {
    files = Array.from(dt.files ?? []);
  }

  return files.filter((f) => detectMediaKind(f) !== null);
}

/**
 * Extracts pasted image/video files from a ClipboardEvent (e.g., Ctrl+V screenshot).
 */
export function extractFilesFromClipboard(clipboardData: DataTransfer | null): File[] {
  if (!clipboardData) return [];
  const files: File[] = [];
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);

  for (const item of Array.from(clipboardData.items ?? [])) {
    if (item.kind !== 'file') continue;
    const raw = item.getAsFile();
    if (!raw) continue;
    if (detectMediaKind(raw) === null) continue;

    // Screenshots pasted from OS clipboard often have generic name "image.png"
    const ext = raw.type.split('/')[1]?.replace('jpeg', 'jpg') || 'png';
    const name =
      !raw.name || raw.name === 'image.png' ? `clipboard-${timestamp}.${ext}` : raw.name;
    files.push(new File([raw], name, { type: raw.type || `image/${ext}` }));
  }

  return files;
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function downloadAllAsZip(
  items: Array<{ blob: Blob; filename: string }>,
  zipName = 'fitlimit-batch.zip',
): Promise<void> {
  const zip = new JSZip();
  const usedNames = new Map<string, number>();

  for (const item of items) {
    let name = item.filename;
    const count = usedNames.get(name) ?? 0;
    if (count > 0) {
      const dot = name.lastIndexOf('.');
      name =
        dot > 0
          ? `${name.slice(0, dot)}-${count + 1}${name.slice(dot)}`
          : `${name}-${count + 1}`;
    }
    usedNames.set(item.filename, count + 1);
    zip.file(name, item.blob);
  }

  const zipBlob = await zip.generateAsync({ type: 'blob' });
  downloadBlob(zipBlob, zipName);
}

/**
 * Copies an image blob to the system clipboard.
 * Chrome's Clipboard API natively supports `image/png`, so WebP/JPEG blobs are
 * converted to PNG on the fly when needed.
 */
export async function copyImageBlobToClipboard(blob: Blob): Promise<void> {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error('Clipboard write API unavailable');
  }

  let pngBlob = blob;
  if (blob.type !== 'image/png') {
    const bitmap = await createImageBitmap(blob);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas context unavailable');
      ctx.drawImage(bitmap, 0, 0);
      pngBlob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed converting image for clipboard'))),
          'image/png',
        );
      });
    } finally {
      bitmap.close();
    }
  }

  await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
}
