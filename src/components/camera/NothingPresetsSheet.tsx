import React, { useEffect, useRef, useState } from 'react';
import { Download, FileUp, QrCode, ScanLine, Share2, Trash2, X } from 'lucide-react';
import { LiquidGlassButton, LiquidGlassSurface, triggerSubtleHaptic } from '../glass';
import type { OpticalZoomStop } from '../../engine/camera';
import {
  NothingCameraPreset,
  importPresetFromFile,
  persistCustomPreset,
  renderNothingQrShareCard,
  scanImageDataForPresetQr,
} from '../../engine/presets';

export interface NothingPresetsSheetProps {
  open: boolean;
  presets: NothingCameraPreset[];
  activePresetId: string;
  lutIntensity: number;
  currentLensStop: OpticalZoomStop;
  currentEv: number;
  naturalColor: boolean;
  onClose: () => void;
  onSelectPreset: (preset: NothingCameraPreset) => void;
  onChangeIntensity: (intensity: number) => void;
  onAddCustomPreset: (preset: NothingCameraPreset) => void;
  onDeleteCustomPreset: (id: string) => void;
  grabQrFrame: (scratchCanvas: HTMLCanvasElement) => ImageData | null;
  onToast: (msg: string) => void;
}

export const NothingPresetsSheet: React.FC<NothingPresetsSheetProps> = ({
  open,
  presets,
  activePresetId,
  lutIntensity,
  currentLensStop,
  currentEv,
  naturalColor,
  onClose,
  onSelectPreset,
  onChangeIntensity,
  onAddCustomPreset,
  onDeleteCustomPreset,
  grabQrFrame,
  onToast,
}) => {
  const [view, setView] = useState<'list' | 'scan' | 'qr'>('list');
  const [qrUrl, setQrUrl] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const scratchRef = useRef<HTMLCanvasElement | null>(null);

  const activePreset = presets.find((p) => p.id === activePresetId) || presets[0];

  useEffect(() => {
    if (!open || view !== 'scan') return;
    if (!scratchRef.current) scratchRef.current = document.createElement('canvas');

    const timer = window.setInterval(() => {
      if (!scratchRef.current) return;
      const frame = grabQrFrame(scratchRef.current);
      if (!frame) return;
      try {
        const scanned = scanImageDataForPresetQr(frame);
        if (scanned) {
          void triggerSubtleHaptic(true);
          void persistCustomPreset(scanned);
          onAddCustomPreset(scanned);
          onSelectPreset(scanned);
          setView('list');
          onToast(scanned.name);
        }
      } catch {
        // Keep scanning quietly
      }
    }, 200);

    return () => window.clearInterval(timer);
  }, [open, view, grabQrFrame, onAddCustomPreset, onSelectPreset, onToast]);

  useEffect(() => {
    if (!open || view !== 'qr' || !activePreset) return;
    let cancelled = false;
    setQrUrl('');
    renderNothingQrShareCard({
      ...activePreset,
      defaultIntensity: lutIntensity,
      recommendedLensStop: currentLensStop,
      recommendedEv: currentEv,
      naturalColor,
    })
      .then((u) => {
        if (!cancelled) setQrUrl(u);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [open, view, activePreset, lutIntensity, currentLensStop, currentEv, naturalColor]);

  if (!open) return null;

  const handleImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const imported = await importPresetFromFile(file);
      onAddCustomPreset(imported);
      onSelectPreset(imported);
      setView('list');
      onToast(imported.name);
    } catch {
      onToast('Invalid LUT');
    }
  };

  const handleSaveQr = () => {
    if (!qrUrl) return;
    const a = document.createElement('a');
    a.href = qrUrl;
    a.download = `VERLAN_${activePreset.name.replace(/\s+/g, '_')}_QR.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    onToast('QR Saved');
  };

  const handleShareQr = async () => {
    if (!qrUrl) return;
    try {
      if (navigator.share) {
        const blob = await (await fetch(qrUrl)).blob();
        const file = new File([blob], `VERLAN_${activePreset.name.replace(/\s+/g, '_')}_QR.png`, {
          type: 'image/png',
        });
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          await navigator.share({ title: activePreset.name, files: [file] });
          return;
        }
      }
    } catch {
      // Fallback to download
    }
    handleSaveQr();
  };

  return (
    <div
      className="verlan-sheet-backdrop"
      style={{ background: view === 'scan' ? 'rgba(0,0,0,0.22)' : 'rgba(0,0,0,0.56)' }}
      onClick={onClose}
    >
      <input
        ref={fileRef}
        type="file"
        accept=".cube,.CUBE,.json,application/json,text/plain"
        style={{ display: 'none' }}
        onChange={handleImport}
      />

      {view === 'scan' && (
        <div
          style={{
            margin: 'auto',
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 16,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div
            style={{
              width: 232,
              height: 232,
              borderRadius: 28,
              border: '2px solid #f5c518',
              boxShadow: '0 0 0 9999px rgba(0,0,0,0.5)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <ScanLine size={40} color="#f5c518" />
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <LiquidGlassButton size="md" onClick={() => fileRef.current?.click()}>
              <FileUp size={15} />
              <span>Import</span>
            </LiquidGlassButton>
            <LiquidGlassButton size="md" tone="red" active onClick={() => setView('list')}>
              <X size={15} />
              <span>Cancel</span>
            </LiquidGlassButton>
          </div>
        </div>
      )}

      {view === 'qr' && (
        <LiquidGlassSurface
          sheet
          className="verlan-sheet-card"
          style={{
            margin: 'auto',
            maxWidth: 340,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            gap: 12,
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <div
            style={{
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <span style={{ fontSize: 16, fontWeight: 800 }}>Share QR</span>
            <LiquidGlassButton size="icon" onClick={() => setView('list')}>
              <X size={17} />
            </LiquidGlassButton>
          </div>
          {qrUrl ? (
            <img
              src={qrUrl}
              alt={activePreset.name}
              style={{ width: '100%', borderRadius: 18, border: '1px solid rgba(255,255,255,0.2)' }}
            />
          ) : (
            <div style={{ height: 300, display: 'flex', alignItems: 'center' }}>
              <span style={{ fontSize: 13, fontWeight: 700 }}>Generating...</span>
            </div>
          )}
          <div style={{ display: 'flex', gap: 8, width: '100%' }}>
            <LiquidGlassButton size="md" style={{ flex: 1 }} onClick={handleSaveQr}>
              <Download size={15} />
              <span>Save</span>
            </LiquidGlassButton>
            <LiquidGlassButton size="md" active style={{ flex: 1 }} onClick={handleShareQr}>
              <Share2 size={15} />
              <span>Share</span>
            </LiquidGlassButton>
          </div>
        </LiquidGlassSurface>
      )}

      {view === 'list' && (
        <LiquidGlassSurface
          sheet
          className="verlan-sheet-card"
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          onClick={(e) => e.stopPropagation()}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <span style={{ fontSize: 17, fontWeight: 800 }}>Presets</span>
            <LiquidGlassButton size="icon" onClick={onClose} aria-label="Close">
              <X size={18} />
            </LiquidGlassButton>
          </div>

          <div style={{ display: 'flex', gap: 8 }}>
            <LiquidGlassButton size="sm" onClick={() => setView('scan')}>
              <ScanLine size={14} />
              <span>Scan QR</span>
            </LiquidGlassButton>
            <LiquidGlassButton size="sm" onClick={() => setView('qr')}>
              <QrCode size={14} />
              <span>Share QR</span>
            </LiquidGlassButton>
            <LiquidGlassButton size="sm" onClick={() => fileRef.current?.click()}>
              <FileUp size={14} />
              <span>.CUBE</span>
            </LiquidGlassButton>
          </div>

          <div
            className="no-scrollbar"
            style={{ display: 'flex', gap: 10, overflowX: 'auto', paddingBottom: 2 }}
          >
            {presets.map((preset) => {
              const selected = preset.id === activePreset.id;
              return (
                <div
                  key={preset.id}
                  onClick={() => {
                    void triggerSubtleHaptic(false);
                    onSelectPreset(preset);
                  }}
                  style={{
                    minWidth: 118,
                    padding: 12,
                    borderRadius: 16,
                    cursor: 'pointer',
                    position: 'relative',
                    background: selected
                      ? 'rgba(245, 197, 24, 0.2)'
                      : 'rgba(255, 255, 255, 0.08)',
                    border: selected
                      ? '1.5px solid #f5c518'
                      : '1px solid rgba(255, 255, 255, 0.14)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div
                    style={{
                      width: 26,
                      height: 26,
                      borderRadius: '50%',
                      background: `linear-gradient(135deg, ${preset.swatchColors[0]}, ${preset.swatchColors[1]})`,
                      border: '1.5px solid rgba(255,255,255,0.5)',
                    }}
                  />
                  <span
                    style={{
                      fontSize: 12.5,
                      fontWeight: 700,
                      color: selected ? '#f5c518' : '#ffffff',
                      whiteSpace: 'nowrap',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                    }}
                  >
                    {preset.name}
                  </span>
                  {preset.isCustom && (
                    <button
                      type="button"
                      aria-label="Delete"
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteCustomPreset(preset.id);
                      }}
                      style={{
                        position: 'absolute',
                        top: 8,
                        right: 8,
                        background: 'rgba(0,0,0,0.55)',
                        border: 'none',
                        borderRadius: '50%',
                        width: 22,
                        height: 22,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        color: '#ff6961',
                        cursor: 'pointer',
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
              <span style={{ fontWeight: 700, color: 'rgba(255,255,255,0.82)' }}>Intensity</span>
              <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, color: '#f5c518' }}>
                {Math.round(lutIntensity * 100)}%
              </span>
            </div>
            <input
              type="range"
              className="verlan-range"
              min={0}
              max={100}
              step={1}
              value={Math.round(lutIntensity * 100)}
              onChange={(e) => onChangeIntensity(Number(e.target.value) / 100)}
            />
          </div>
        </LiquidGlassSurface>
      )}
    </div>
  );
};
