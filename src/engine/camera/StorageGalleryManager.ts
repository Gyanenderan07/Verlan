import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { VerlanConcurrentCamera } from './NativeConcurrentCamera';

export interface VerlanMediaItem {
  id: string;
  type: 'photo' | 'video';
  createdAt: number;
  presetName: string;
  lensLabel: string;
  durationSec?: number;
  dualOutput: boolean;
  aspectLabel: string;
  hdrMode?: string;
  mimeType: string;
  blob9x16?: Blob;
  blob16x9?: Blob;
  dcimPath9x16?: string;
  dcimPath16x9?: string;
  totalBytes: number;
}

const DB_NAME = 'verlan_gallery_db_v2';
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

function blobToBase64Pure(blob: Blob): Promise<string> {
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

function formatToken(ts: number): string {
  const d = new Date(ts);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(
    d.getMinutes()
  )}${p(d.getSeconds())}`;
}

export class StorageGalleryManager {
  public async checkLowStorageWarning(): Promise<string | null> {
    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        if (est.quota && est.quota > 0) {
          const freeBytes = est.quota - (est.usage || 0);
          if (freeBytes < 120 * 1024 * 1024) {
            return 'Low device storage (< 120 MB free)';
          }
        }
      } catch {
        // Ignore restricted storage estimate
      }
    }
    return null;
  }

  public async saveCapture(
    item: Omit<VerlanMediaItem, 'id' | 'totalBytes' | 'dcimPath9x16' | 'dcimPath16x9'>
  ): Promise<VerlanMediaItem> {
    const id = `verlan_${item.createdAt}_${Math.random().toString(36).slice(2, 7)}`;
    const token = formatToken(item.createdAt);
    const ext =
      item.type === 'photo'
        ? 'jpg'
        : item.mimeType.includes('mp4')
        ? 'mp4'
        : 'webm';
    const isVideo = item.type === 'video';

    let dcimPath9x16: string | undefined;
    let dcimPath16x9: string | undefined;

    if (Capacitor.isNativePlatform()) {
      if (item.blob9x16) {
        dcimPath9x16 = await this.writeBlobToDcim(
          `VERLAN_Portrait_9x16_${token}.${ext}`,
          item.blob9x16,
          item.mimeType,
          isVideo
        );
      }
      if (item.blob16x9) {
        dcimPath16x9 = await this.writeBlobToDcim(
          `VERLAN_Landscape_16x9_${token}.${ext}`,
          item.blob16x9,
          item.mimeType,
          isVideo
        );
      }
    }

    const totalBytes = (item.blob9x16?.size || 0) + (item.blob16x9?.size || 0);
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
      // Safe fallback in restricted browser contexts
    }

    return record;
  }

  private async writeBlobToDcim(
    fileName: string,
    blob: Blob,
    mimeType: string,
    isVideo: boolean
  ): Promise<string | undefined> {
    let base64Data = '';
    try {
      base64Data = await blobToBase64Pure(blob);
    } catch {
      return undefined;
    }

    // 1. Prefer Android 10+ Scoped Storage MediaStore insertion (DCIM/VERLAN)
    try {
      const ms = await VerlanConcurrentCamera.saveToMediaStore({
        fileName,
        base64Data,
        mimeType,
        isVideo,
      });
      if (ms.saved && ms.uri) {
        return ms.uri;
      }
    } catch {
      // Fall through to legacy Filesystem + MediaScanner
    }

    // 2. Legacy ExternalStorage / Documents fallback
    const relPath = `DCIM/VERLAN/${fileName}`;
    try {
      await Filesystem.mkdir({
        path: 'DCIM/VERLAN',
        directory: Directory.ExternalStorage,
        recursive: true,
      }).catch(() => undefined);

      const saved = await Filesystem.writeFile({
        path: relPath,
        data: base64Data,
        directory: Directory.ExternalStorage,
        recursive: true,
      });

      await VerlanConcurrentCamera.scanMediaFile({ path: saved.uri, mimeType }).catch(
        () => undefined
      );
      return saved.uri || relPath;
    } catch {
      try {
        const savedDoc = await Filesystem.writeFile({
          path: `VERLAN/${fileName}`,
          data: base64Data,
          directory: Directory.Documents,
          recursive: true,
        });
        await VerlanConcurrentCamera.scanMediaFile({ path: savedDoc.uri, mimeType }).catch(
          () => undefined
        );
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
    const token = formatToken(item.createdAt);
    const ext = item.type === 'photo' ? 'jpg' : item.mimeType.includes('mp4') ? 'mp4' : 'webm';
    const isVideo = item.type === 'video';

    if (Capacitor.isNativePlatform()) {
      const saved: string[] = [];
      if ((aspect === '9x16' || aspect === 'both') && item.blob9x16) {
        const p = await this.writeBlobToDcim(
          `VERLAN_Portrait_9x16_${token}.${ext}`,
          item.blob9x16,
          item.mimeType,
          isVideo
        );
        if (p) saved.push('Portrait');
      }
      if ((aspect === '16x9' || aspect === 'both') && item.blob16x9) {
        const p = await this.writeBlobToDcim(
          `VERLAN_Landscape_16x9_${token}.${ext}`,
          item.blob16x9,
          item.mimeType,
          isVideo
        );
        if (p) saved.push('Landscape');
      }
      return saved.length > 0 ? `Saved ${saved.join(' + ')} to DCIM/VERLAN` : 'Saved';
    }

    const downloadBlob = (blob: Blob, name: string) => {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    if ((aspect === '9x16' || aspect === 'both') && item.blob9x16) {
      downloadBlob(item.blob9x16, `VERLAN_Portrait_9x16_${token}.${ext}`);
    }
    if ((aspect === '16x9' || aspect === 'both') && item.blob16x9) {
      setTimeout(() => {
        if (item.blob16x9) downloadBlob(item.blob16x9, `VERLAN_Landscape_16x9_${token}.${ext}`);
      }, 200);
    }

    return item.dualOutput && aspect === 'both' ? 'Saved Dual Files' : 'Saved';
  }

  public async shareCapture(item: VerlanMediaItem, aspect: '9x16' | '16x9'): Promise<void> {
    const blob = aspect === '16x9' ? item.blob16x9 || item.blob9x16 : item.blob9x16 || item.blob16x9;
    if (!blob) return;

    const token = formatToken(item.createdAt);
    const ext = item.type === 'photo' ? 'jpg' : item.mimeType.includes('mp4') ? 'mp4' : 'webm';
    const isVideo = item.type === 'video';
    const fileName =
      aspect === '16x9'
        ? `VERLAN_Landscape_16x9_${token}.${ext}`
        : `VERLAN_Portrait_9x16_${token}.${ext}`;

    if (Capacitor.isNativePlatform()) {
      const uri =
        aspect === '16x9'
          ? item.dcimPath16x9 || (await this.writeBlobToDcim(fileName, blob, item.mimeType, isVideo))
          : item.dcimPath9x16 || (await this.writeBlobToDcim(fileName, blob, item.mimeType, isVideo));
      if (uri) {
        await Share.share({ title: 'VERLAN', url: uri });
        return;
      }
    }

    if (typeof navigator !== 'undefined' && navigator.share) {
      const file = new File([blob], fileName, { type: item.mimeType });
      if (!navigator.canShare || navigator.canShare({ files: [file] })) {
        await navigator.share({ title: 'VERLAN', files: [file] });
        return;
      }
    }

    await this.exportToPhoneGallery(item, aspect);
  }
}
