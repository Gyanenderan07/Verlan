import React, { useEffect, useRef, useState } from 'react';
import { Check, Download, FileUp, Plus, QrCode, ScanLine, Share2, Trash2, X } from 'lucide-react';
import { triggerSubtleHaptic } from '../glass';
import type { OpticalZoomStop } from '../../engine/camera';
import {
  NothingCameraPreset,
  importPresetFromFile,
  persistCustomPreset,
  renderNothingQrShareCard,
  scanImageDataForPresetQr,
  serializeLutToCube,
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
  const [view, setView] = useState<'shelf' | 'scan' | 'qr' | 'save'>('shelf');
  const [qrUrl, setQrUrl] = useState('');
  const [customName, setCustomName] = useState('Custom Look');
  const fileRef = useRef<HTMLInputElement | null>(null);
  const scratchRef = useRef<HTMLCanvasElement | null>(null);

  const activePreset = presets.find((p) => p.id === activePresetId) || presets[0];

  useEffect(() => {
    if (!open) {
      setView('shelf');
    }
  }, [open]);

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
          setView('shelf');
          onToast(`Loaded ${scanned.name}`);
        }
      } catch {
        // Continue scanning frames quietly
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
      setView('shelf');
      onToast(`Imported ${imported.name}`);
    } catch {
      onToast('Invalid .CUBE or Preset file');
    }
  };

  const handleSaveCustomLook = async () => {
    const clean = customName.trim() || 'Custom Look';
    const created: NothingCameraPreset = {
      id: `custom_${Date.now()}`,
      name: clean,
      subtitle: `${currentLensStop}x · EV ${currentEv >= 0 ? '+' : ''}${currentEv.toFixed(1)}`,
      swatchColors: activePreset.swatchColors,
      defaultIntensity: lutIntensity,
      recommendedLensStop: currentLensStop,
      recommendedEv: currentEv,
      naturalColor,
      isCustom: true,
      lut: {
        title: clean,
        size: activePreset.lut.size,
        data: new Uint8Array(activePreset.lut.data),
      },
    };
    await persistCustomPreset(created);
    onAddCustomPreset(created);
    onSelectPreset(created);
    setView('shelf');
    onToast(`Saved ${clean}`);
  };

  const handleExportCube = () => {
    const text = serializeLutToCube(activePreset.lut);
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activePreset.name.replace(/\s+/g, '_')}.cube`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onToast(`Exported ${activePreset.name}.cube`);
  };

  const handleSaveQr = () => {
    if (!qrUrl) return;
    const a = document.createElement('a');
    a.href = qrUrl;
    a.download = `VERLAN_${activePreset.name.replace(/\s+/g, '_')}_QR.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    onToast('QR Card Saved');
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
      // Fallback to PNG save
    }
    handleSaveQr();
  };

  // Fullscreen modal overlays only for QR Scan / QR Card / Save Look
  if (view !== 'shelf') {
    return (
      <div
        className="verlan-sheet-backdrop"
        style={{ background: view === 'scan' ? 'rgba(0,0,0,0.28)' : 'rgba(0,0,0,0.62)' }}
        onClick={() => setView('shelf')}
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
                width: 228,
                height: 228,
                borderRadius: 24,
                border: '2px solid #f5c518',
                boxShadow: '0 0 0 9999px rgba(0,0,0,0.52)',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 10,
              }}
            >
              <ScanLine size={38} color="#f5c518" />
              <span
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  padding: '3px 10px',
                  borderRadius: 999,
                  background: 'rgba(0,0,0,0.68)',
                }}
              >
                Align Preset QR Code
              </span>
            </div>
            <div style={{ display: 'flex', gap: 10 }}>
              <button
                type="button"
                className="verlan-opt-btn"
                style={{ padding: '0 16px', height: 40 }}
                onClick={() => fileRef.current?.click()}
              >
                <FileUp size={15} />
                <span>Import File</span>
              </button>
              <button
                type="button"
                className="verlan-opt-btn verlan-opt-btn--danger"
                style={{ padding: '0 16px', height: 40 }}
                onClick={() => setView('shelf')}
              >
                <X size={15} />
                <span>Back</span>
              </button>
            </div>
          </div>
        )}

        {view === 'qr' && (
          <div
            className="verlan-modal-panel"
            style={{ margin: 'auto', maxWidth: 340 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 16, fontWeight: 800 }}>Share Preset QR</span>
              <button
                type="button"
                className="verlan-icon-close"
                onClick={() => setView('shelf')}
                aria-label="Back"
              >
                <X size={17} />
              </button>
            </div>
            {qrUrl ? (
              <img
                src={qrUrl}
                alt={activePreset.name}
                style={{
                  width: '100%',
                  borderRadius: 16,
                  border: '1px solid rgba(255,255,255,0.2)',
                }}
              />
            ) : (
              <div
                style={{
                  height: 280,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <span style={{ fontSize: 13, fontWeight: 700 }}>Encoding QR...</span>
              </div>
            )}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
              <button type="button" className="verlan-opt-btn" onClick={handleSaveQr}>
                <Download size={15} />
                <span>Save PNG</span>
              </button>
              <button
                type="button"
                className="verlan-opt-btn verlan-opt-btn--active"
                onClick={handleShareQr}
              >
                <Share2 size={15} />
                <span>Share</span>
              </button>
            </div>
          </div>
        )}

        {view === 'save' && (
          <div
            className="verlan-modal-panel"
            style={{ margin: 'auto', maxWidth: 340 }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 16, fontWeight: 800 }}>Save Custom Preset</span>
              <button
                type="button"
                className="verlan-icon-close"
                onClick={() => setView('shelf')}
                aria-label="Back"
              >
                <X size={17} />
              </button>
            </div>
            <input
              type="text"
              value={customName}
              maxLength={24}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="Preset Name"
              style={{
                width: '100%',
                height: 42,
                padding: '0 12px',
                borderRadius: 12,
                border: '1px solid rgba(255,255,255,0.25)',
                background: 'rgba(255,255,255,0.08)',
                color: '#ffffff',
                fontSize: 14,
                fontWeight: 700,
                outline: 'none',
              }}
            />
            <button
              type="button"
              className="verlan-opt-btn verlan-opt-btn--active"
              onClick={() => void handleSaveCustomLook()}
            >
              <Check size={15} />
              <span>Save Preset</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  // Non-clipped Docked Presets Shelf floating cleanly above the Bottom Shutter Deck
  return (
    <>
      <div
        style={{
          position: 'fixed',
          inset: 0,
          bottom: 'calc(162px + var(--safe-bottom))',
          zIndex: 54,
          background: 'transparent',
        }}
        onClick={onClose}
      />

      <section
        aria-label="Presets Shelf"
        className="verlan-presets-shelf"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={fileRef}
          type="file"
          accept=".cube,.CUBE,.json,application/json,text/plain"
          style={{ display: 'none' }}
          onChange={handleImport}
        />

        {/* Top Header + Quick QR / .CUBE Actions */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <span style={{ fontSize: 14.5, fontWeight: 800, color: '#ffffff' }}>Presets</span>
            <span
              style={{
                fontSize: 11,
                fontWeight: 700,
                color: '#f5c518',
                whiteSpace: 'nowrap',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
              }}
            >
              {activePreset.name}
            </span>
          </div>

          <button
            type="button"
            className="verlan-icon-close"
            onClick={onClose}
            aria-label="Close Presets"
          >
            <X size={16} />
          </button>
        </div>

        {/* Action Strip: Scan QR, Share QR, Import .CUBE, Save Look, Export .CUBE */}
        <div
          className="no-scrollbar"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            overflowX: 'auto',
            paddingBottom: 2,
          }}
        >
          <button
            type="button"
            className="verlan-chip-btn"
            onClick={() => setView('scan')}
          >
            <ScanLine size={13} />
            <span>Scan QR</span>
          </button>
          <button
            type="button"
            className="verlan-chip-btn"
            onClick={() => setView('qr')}
          >
            <QrCode size={13} />
            <span>Share QR</span>
          </button>
          <button
            type="button"
            className="verlan-chip-btn"
            onClick={() => fileRef.current?.click()}
          >
            <FileUp size={13} />
            <span>Import .CUBE</span>
          </button>
          <button
            type="button"
            className="verlan-chip-btn"
            onClick={() => setView('save')}
          >
            <Plus size={13} />
            <span>Save Look</span>
          </button>
          <button
            type="button"
            className="verlan-chip-btn"
            onClick={handleExportCube}
          >
            <Download size={13} />
            <span>Export .CUBE</span>
          </button>
        </div>

        {/* Scrollable Full-Visibility Preset Cards Row */}
        <div className="verlan-presets-scroll no-scrollbar">
          {presets.map((preset) => {
            const selected = preset.id === activePreset.id;
            return (
              <div
                key={preset.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  void triggerSubtleHaptic(false);
                  onSelectPreset(preset);
                }}
                className={`verlan-preset-card${selected ? ' verlan-preset-card--active' : ''}`}
              >
                <div
                  className="verlan-preset-swatch"
                  style={{
                    background: `linear-gradient(135deg, ${preset.swatchColors[0]} 0%, ${preset.swatchColors[1]} 100%)`,
                  }}
                >
                  <span className="verlan-preset-lens-tag">{preset.recommendedLensStop}x</span>
                  {preset.isCustom && (
                    <button
                      type="button"
                      aria-label={`Delete ${preset.name}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onDeleteCustomPreset(preset.id);
                      }}
                      className="verlan-preset-del"
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>

                <div className="verlan-preset-title">{preset.name}</div>
                <div className="verlan-preset-sub">{preset.subtitle}</div>
              </div>
            );
          })}
        </div>

        {/* Intensity Slider */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontSize: 11.5, fontWeight: 700, color: 'rgba(255,255,255,0.8)' }}>
            Intensity
          </span>
          <input
            type="range"
            aria-label="Preset Intensity"
            className="verlan-range"
            style={{ flex: 1 }}
            min={0}
            max={100}
            step={1}
            value={Math.round(lutIntensity * 100)}
            onChange={(e) => onChangeIntensity(Number(e.target.value) / 100)}
          />
          <span
            style={{
              minWidth: 36,
              textAlign: 'right',
              fontFamily: 'var(--font-mono)',
              fontSize: 11.5,
              fontWeight: 700,
              color: '#f5c518',
            }}
          >
            {Math.round(lutIntensity * 100)}%
          </span>
        </div>
      </section>
    </>
  );
};
