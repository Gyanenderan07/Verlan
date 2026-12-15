import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { VerlanConcurrentCamera } from './NativeConcurrentCamera';

export interface VerlanMediaItem {
  id: string;
  type: 'photo' | 'video';
  captureMode: 'photo' | 'video' | 'slow-mo' | 'time-lapse';
  createdAt: number;
  presetName: string;
  lensLabel: string;
  resolutionLabel: string;
  durationSec?: number;
  dualOutput: boolean;
  mimeType: string;
  blob9x16: Blob;
  blob16x9?: Blob;
  dcimPath9x16?: string;
  dcimPath16x9?: string;
  totalBytes: number;
}

export interface StorageQuotaInfo {
  freeBytes: number;
  usedBytes: number;
  totalBytes: number;
  freeGbFormatted: string;
  estimatedMinutesRemaining: number;
}

const DB_NAME = 'verlan_gallery_db_v1';
const STORE_NAME = 'captures';
const DB_VERSION = 1;

function openGalleryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function blobToBase64Pure(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = reader.result;
      if (typeof res === 'string') {
        const comma = res.indexOf(',');
        resolve(comma >= 0 ? res.slice(comma + 1) : res);
      } else {
        reject(new Error('Failed to encode media blob'));
      }
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

function formatTimestampToken(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(
    d.getHours()
  )}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

export class StorageGalleryManager {
  public async getStorageQuota(activeMbps: number, dualOutput: boolean): Promise<StorageQuotaInfo> {
    let freeBytes = 32 * 1024 * 1024 * 1024; // Fallback 32 GB estimate if browser masks quota
    let usedBytes = 0;
    let totalBytes = freeBytes;

    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        if (est.quota && est.quota > 0) {
          totalBytes = est.quota;
          usedBytes = est.usage || 0;
          freeBytes = Math.max(0, totalBytes - usedBytes);
        }
      } catch {
        // Ignore restricted origin quota query
      }
    }

    const effectiveMbps = Math.max(8, activeMbps * (dualOutput ? 1.85 : 1.0));
    const bytesPerSecond = (effectiveMbps * 1_000_000) / 8;
    const estimatedSeconds = freeBytes / bytesPerSecond;
    const estimatedMinutesRemaining = Math.max(0, Math.floor(estimatedSeconds / 60));
    const freeGb = freeBytes / (1024 * 1024 * 1024);

    return {
      freeBytes,
      usedBytes,
      totalBytes,
      freeGbFormatted: freeGb >= 10 ? `${freeGb.toFixed(1)} GB` : `${freeGb.toFixed(2)} GB`,
      estimatedMinutesRemaining,
    };
  }

  /**
   * Writes captured 9:16 and 16:9 files to native Android DCIM/VERLAN/ storage
   * and persists in IndexedDB for instant side-by-side VERLAN Gallery playback.
   */
  public async saveCapture(
    item: Omit<VerlanMediaItem, 'id' | 'totalBytes' | 'dcimPath9x16' | 'dcimPath16x9'>
  ): Promise<VerlanMediaItem> {
    const id = `verlan_${item.createdAt}_${Math.random().toString(36).slice(2, 8)}`;
    const token = formatTimestampToken(item.createdAt);
    const ext =
      item.type === 'photo'
        ? item.mimeType.includes('png')
          ? 'png'
          : 'jpg'
        : item.mimeType.includes('mp4')
        ? 'mp4'
        : 'webm';

    const file9x16 = `VERLAN_${token}_9x16.${ext}`;
    const file16x9 = `VERLAN_${token}_16x9.${ext}`;

    let dcimPath9x16: string | undefined;
    let dcimPath16x9: string | undefined;

    if (Capacitor.isNativePlatform()) {
      dcimPath9x16 = await this.writeBlobToDcim(file9x16, item.blob9x16, item.mimeType);
      if (item.dualOutput && item.blob16x9) {
        dcimPath16x9 = await this.writeBlobToDcim(file16x9, item.blob16x9, item.mimeType);
      }
    }

    const totalBytes = item.blob9x16.size + (item.blob16x9?.size || 0);
    const record: VerlanMediaItem = {
      ...item,
      id,
      dcimPath9x16,
      dcimPath16x9,
      totalBytes,
    };

    try {
      const db = await openGalleryDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put(record);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {
      // Keep working in-memory even if private browsing blocks IndexedDB
    }

    return record;
  }

  private async writeBlobToDcim(
    fileName: string,
    blob: Blob,
    mimeType: string
  ): Promise<string | undefined> {
    const relPath = `DCIM/VERLAN/${fileName}`;
    try {
      await Filesystem.mkdir({
        path: 'DCIM/VERLAN',
        directory: Directory.ExternalStorage,
        recursive: true,
      }).catch(() => undefined);

      const base64Data = await blobToBase64Pure(blob);
      const saved = await Filesystem.writeFile({
        path: relPath,
        data: base64Data,
        directory: Directory.ExternalStorage,
        recursive: true,
      });

      await VerlanConcurrentCamera.scanMediaFile({
        path: saved.uri,
        mimeType,
      }).catch(() => undefined);

      return saved.uri || relPath;
    } catch {
      // Fallback to Documents/VERLAN on scoped Android 14+ without MANAGE_EXTERNAL_STORAGE if ExternalStorage throws
      try {
        const base64Data = await blobToBase64Pure(blob);
        const savedDoc = await Filesystem.writeFile({
          path: `VERLAN/${fileName}`,
          data: base64Data,
          directory: Directory.Documents,
          recursive: true,
        });
        await VerlanConcurrentCamera.scanMediaFile({
          path: savedDoc.uri,
          mimeType,
        }).catch(() => undefined);
        return savedDoc.uri;
      } catch {
        return undefined;
      }
    }
  }

  public async listCaptures(): Promise<VerlanMediaItem[]> {
    try {
      const db = await openGalleryDb();
      const items = await new Promise<VerlanMediaItem[]>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const req = tx.objectStore(STORE_NAME).getAll();
        req.onsuccess = () => resolve((req.result as VerlanMediaItem[]) || []);
        req.onerror = () => reject(req.error);
      });
      db.close();
      return items.sort((a, b) => b.createdAt - a.createdAt);
    } catch {
      return [];
    }
  }

  public async deleteCapture(id: string): Promise<void> {
    try {
      const db = await openGalleryDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      db.close();
    } catch {
      // Safe no-op
    }
  }

  public async exportToPhoneGallery(
    item: VerlanMediaItem,
    aspect: '9x16' | '16x9' | 'both' = 'both'
  ): Promise<string> {
    const token = formatTimestampToken(item.createdAt);
    const ext =
      item.type === 'photo'
        ? item.mimeType.includes('png')
          ? 'png'
          : 'jpg'
        : item.mimeType.includes('mp4')
        ? 'mp4'
        : 'webm';

    if (Capacitor.isNativePlatform()) {
      const savedPaths: string[] = [];
      if (aspect === '9x16' || aspect === 'both') {
        const p1 = await this.writeBlobToDcim(`VERLAN_${token}_9x16.${ext}`, item.blob9x16, item.mimeType);
        if (p1) savedPaths.push('9:16');
      }
      if ((aspect === '16x9' || aspect === 'both') && item.blob16x9) {
        const p2 = await this.writeBlobToDcim(`VERLAN_${token}_16x9.${ext}`, item.blob16x9, item.mimeType);
        if (p2) savedPaths.push('16:9');
      }
      return savedPaths.length > 0
        ? `Saved (${savedPaths.join(' + ')}) to DCIM/VERLAN`
        : 'Saved to VERLAN Device Gallery';
    }

    // Browser download fallback
    const triggerDownload = (blob: Blob, filename: string) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    };

    if (aspect === '9x16' || aspect === 'both') {
      triggerDownload(item.blob9x16, `VERLAN_${token}_9x16.${ext}`);
    }
    if ((aspect === '16x9' || aspect === 'both') && item.blob16x9) {
      setTimeout(() => {
        if (item.blob16x9) {
          triggerDownload(item.blob16x9, `VERLAN_${token}_16x9.${ext}`);
        }
      }, 220);
    }

    return item.dualOutput && aspect === 'both'
      ? 'Downloaded 9:16 + 16:9 Dual Output Files'
      : 'Downloaded Full Clarity Media';
  }

  public async shareCapture(item: VerlanMediaItem, aspect: '9x16' | '16x9' = '9x16'): Promise<void> {
    const blob = aspect === '16x9' && item.blob16x9 ? item.blob16x9 : item.blob9x16;
    const token = formatTimestampToken(item.createdAt);
    const ext =
      item.type === 'photo'
        ? item.mimeType.includes('png')
          ? 'png'
          : 'jpg'
        : item.mimeType.includes('mp4')
        ? 'mp4'
        : 'webm';
    const filename = `VERLAN_${token}_${aspect}.${ext}`;

    if (Capacitor.isNativePlatform()) {
      const uri =
        aspect === '16x9'
          ? item.dcimPath16x9 || (await this.writeBlobToDcim(filename, blob, item.mimeType))
          : item.dcimPath9x16 || (await this.writeBlobToDcim(filename, blob, item.mimeType));
      if (uri) {
        await Share.share({
          title: `VERLAN ${aspect.replace('x', ':')} Capture`,
          text: `Shot on VERLAN · ${item.presetName} · ${item.lensLabel}`,
          url: uri,
          dialogTitle: 'Share VERLAN Capture',
        });
        return;
      }
    }

    if (typeof navigator !== 'undefined' && navigator.share) {
      const file = new File([blob], filename, { type: item.mimeType });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: 'VERLAN Capture',
          text: `Shot on VERLAN · ${item.presetName}`,
          files: [file],
        });
        return;
      }
    }

    await this.exportToPhoneGallery(item, aspect);
  }
}
