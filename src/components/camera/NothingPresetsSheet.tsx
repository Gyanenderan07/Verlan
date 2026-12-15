import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Download,
  FileUp,
  Plus,
  QrCode,
  ScanLine,
  Share2,
  Trash2,
  X,
} from 'lucide-react';
import {
  LiquidGlassButton,
  LiquidGlassSlider,
  LiquidGlassSurface,
  triggerSubtleHaptic,
} from '../glass';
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
  const [subModal, setSubModal] = useState<'none' | 'scan' | 'share-qr' | 'create'>('none');
  const [qrCardDataUrl, setQrCardDataUrl] = useState<string>('');
  const [customName, setCustomName] = useState<string>('My Nothing Look');
  const [scanError, setScanError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const scratchCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const activePreset = presets.find((p) => p.id === activePresetId) || presets[0];

  // Real-Time Camera QR Code Preset Scanner Loop
  useEffect(() => {
    if (!open || subModal !== 'scan') return;
    if (!scratchCanvasRef.current) {
      scratchCanvasRef.current = document.createElement('canvas');
    }

    const timer = window.setInterval(() => {
      if (!scratchCanvasRef.current) return;
      const frame = grabQrFrame(scratchCanvasRef.current);
      if (!frame) return;
      try {
        const scanned = scanImageDataForPresetQr(frame);
        if (scanned) {
          void triggerSubtleHaptic(true);
          void persistCustomPreset(scanned);
          onAddCustomPreset(scanned);
          onSelectPreset(scanned);
          setSubModal('none');
          onToast(`Scanned Preset "${scanned.name}"`);
        }
      } catch (err) {
        setScanError(err instanceof Error ? err.message : 'Invalid QR preset format');
      }
    }, 180);

    return () => clearInterval(timer);
  }, [open, subModal, grabQrFrame, onAddCustomPreset, onSelectPreset, onToast]);

  // Generate Nothing Dot-Matrix + Liquid Glass QR Card when Share QR modal opens
  useEffect(() => {
    if (!open || subModal !== 'share-qr' || !activePreset) return;
    let cancelled = false;
    setQrCardDataUrl('');
    renderNothingQrShareCard({
      ...activePreset,
      defaultIntensity: lutIntensity,
      recommendedLensStop: currentLensStop,
      recommendedEv: currentEv,
      naturalColor,
    })
      .then((url) => {
        if (!cancelled) setQrCardDataUrl(url);
      })
      .catch(() => {
        if (!cancelled) onToast('Unable to render QR card');
      });

    return () => {
      cancelled = true;
    };
  }, [open, subModal, activePreset, lutIntensity, currentLensStop, currentEv, naturalColor, onToast]);

  if (!open) return null;

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const imported = await importPresetFromFile(file);
      onAddCustomPreset(imported);
      onSelectPreset(imported);
      setSubModal('none');
      onToast(`Imported "${imported.name}" (${imported.lut.size}³ LUT)`);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to parse LUT/Preset file');
    }
  };

  const handleSaveCurrentCombo = async () => {
    const cleanName = customName.trim() || 'Nothing Custom';
    const created: NothingCameraPreset = {
      id: `user_preset_${Date.now()}`,
      name: cleanName,
      subtitle: `${currentLensStop}x · EV ${currentEv >= 0 ? '+' : ''}${currentEv.toFixed(1)}`,
      swatchColors: activePreset ? activePreset.swatchColors : ['#d71921', '#ffffff'],
      defaultIntensity: lutIntensity,
      recommendedLensStop: currentLensStop,
      recommendedEv: currentEv,
      naturalColor,
      isCustom: true,
      lut: {
        title: cleanName,
        size: activePreset.lut.size,
        data: new Uint8Array(activePreset.lut.data),
      },
    };
    await persistCustomPreset(created);
    onAddCustomPreset(created);
    onSelectPreset(created);
    setSubModal('share-qr');
    onToast(`Saved "${cleanName}" to Nothing Presets`);
  };

  const handleDownloadQrCard = () => {
    if (!qrCardDataUrl) return;
    const a = document.createElement('a');
    a.href = qrCardDataUrl;
    a.download = `VERLAN_${activePreset.name.replace(/\s+/g, '_')}_QR.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    onToast('Saved Nothing QR Preset Card');
  };

  const handleShareQrCard = async () => {
    if (!qrCardDataUrl) return;
    try {
      if (navigator.share) {
        const res = await fetch(qrCardDataUrl);
        const blob = await res.blob();
        const file = new File(
          [blob],
          `VERLAN_${activePreset.name.replace(/\s+/g, '_')}_QR.png`,
          { type: 'image/png' }
        );
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          await navigator.share({
            title: `VERLAN · ${activePreset.name} Preset`,
            text: `Scan in VERLAN Camera to load "${activePreset.name}" 3D LUT`,
            files: [file],
          });
          return;
        }
      }
    } catch {
      // Fall back to direct PNG save
    }
    handleDownloadQrCard();
  };

  const handleExportCube = () => {
    const cubeText = serializeLutToCube(activePreset.lut);
    const blob = new Blob([cubeText], { type: 'text/plain;charset=utf-8' });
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

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 65,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'flex-end',
        padding: '14px 12px calc(var(--safe-bottom) + 8px)',
        background: subModal === 'scan' ? 'rgba(0,0,0,0.22)' : 'rgba(0,0,0,0.42)',
      }}
      onClick={onClose}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".cube,.CUBE,.json,application/json,text/plain"
        style={{ display: 'none' }}
        onChange={handleFileImport}
      />

      {/* Live Camera QR Reticle Overlay when Scanning */}
      {subModal === 'scan' ? (
        <div
          className="verlan-sheet-enter"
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
              width: 248,
              height: 248,
              borderRadius: 32,
              border: '2px solid rgba(255, 255, 255, 0.85)',
              boxShadow: '0 0 0 9999px rgba(0, 0, 0, 0.46), 0 0 32px rgba(215, 25, 33, 0.45)',
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <ScanLine size={42} color="#d71921" />
            <div
              style={{
                position: 'absolute',
                bottom: 14,
                padding: '4px 12px',
                borderRadius: 999,
                background: 'rgba(0,0,0,0.65)',
                fontSize: 11,
                fontFamily: 'var(--font-mono)',
              }}
            >
              ALIGN NOTHING / VERLAN QR
            </div>
          </div>

          {scanError ? (
            <div
              className="verlan-micro"
              style={{
                color: '#ff6961',
                background: 'rgba(0,0,0,0.75)',
                padding: '6px 14px',
                borderRadius: 999,
              }}
            >
              {scanError}
            </div>
          ) : null}

          <div style={{ display: 'flex', gap: 10 }}>
            <LiquidGlassButton size="md" onClick={() => fileInputRef.current?.click()}>
              <FileUp size={15} />
              <span>Import .CUBE / JSON</span>
            </LiquidGlassButton>
            <LiquidGlassButton size="md" accent="red" onClick={() => setSubModal('none')}>
              <X size={15} />
              <span>Cancel</span>
            </LiquidGlassButton>
          </div>
        </div>
      ) : null}

      {/* Share Nothing Dot-Matrix QR Card Modal */}
      {subModal === 'share-qr' ? (
        <div
          className="verlan-sheet-enter"
          style={{
            margin: 'auto',
            maxWidth: 370,
            width: '100%',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <LiquidGlassSurface
            radius={28}
            padding={16}
            style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12 }}
          >
            <div
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <span className="verlan-title" style={{ fontSize: 15 }}>
                Nothing QR Preset Card
              </span>
              <LiquidGlassButton size="icon" onClick={() => setSubModal('none')}>
                <X size={16} />
              </LiquidGlassButton>
            </div>

            {qrCardDataUrl ? (
              <img
                src={qrCardDataUrl}
                alt={`${activePreset.name} QR Preset Card`}
                style={{
                  width: '100%',
                  borderRadius: 20,
                  border: '1px solid rgba(255,255,255,0.18)',
                  boxShadow: '0 16px 38px rgba(0,0,0,0.55)',
                }}
              />
            ) : (
              <div
                style={{
                  width: '100%',
                  height: 340,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <span className="verlan-label">Encoding 3D LUT Lattice...</span>
              </div>
            )}

            <div style={{ display: 'flex', gap: 8, width: '100%' }}>
              <LiquidGlassButton
                size="md"
                style={{ flex: 1 }}
                onClick={handleDownloadQrCard}
              >
                <Download size={15} />
                <span>Save PNG</span>
              </LiquidGlassButton>
              <LiquidGlassButton
                size="md"
                accent="red"
                active
                style={{ flex: 1 }}
                onClick={handleShareQrCard}
              >
                <Share2 size={15} />
                <span>Share QR</span>
              </LiquidGlassButton>
            </div>
          </LiquidGlassSurface>
        </div>
      ) : null}

      {/* Save Custom Preset Modal */}
      {subModal === 'create' ? (
        <div
          className="verlan-sheet-enter"
          style={{ margin: 'auto', maxWidth: 380, width: '100%' }}
          onClick={(e) => e.stopPropagation()}
        >
          <LiquidGlassSurface
            radius={26}
            padding={18}
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span className="verlan-title" style={{ fontSize: 16 }}>
                Save Custom Nothing Preset
              </span>
              <LiquidGlassButton size="icon" onClick={() => setSubModal('none')}>
                <X size={16} />
              </LiquidGlassButton>
            </div>
            <div className="verlan-micro" style={{ opacity: 0.72 }}>
              Saves active 3D LUT ({activePreset.name} @ {Math.round(lutIntensity * 100)}%) +{' '}
              {currentLensStop}x Lens + EV {currentEv >= 0 ? '+' : ''}
              {currentEv.toFixed(1)}
            </div>
            <input
              type="text"
              value={customName}
              maxLength={26}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="Preset Name"
              style={{
                width: '100%',
                padding: '11px 14px',
                borderRadius: 14,
                border: '1px solid rgba(255,255,255,0.24)',
                background: 'rgba(0,0,0,0.4)',
                color: '#ffffff',
                fontFamily: 'var(--font-display)',
                fontWeight: 700,
                fontSize: 14,
                outline: 'none',
              }}
            />
            <LiquidGlassButton size="md" accent="red" active onClick={handleSaveCurrentCombo}>
              <Check size={16} />
              <span>Save &amp; Generate QR Card</span>
            </LiquidGlassButton>
          </LiquidGlassSurface>
        </div>
      ) : null}

      {/* Main Bottom Nothing Presets Tray */}
      {subModal === 'none' ? (
        <div
          className="verlan-sheet-enter"
          style={{ maxWidth: 500, width: '100%', margin: '0 auto' }}
          onClick={(e) => e.stopPropagation()}
        >
          <LiquidGlassSurface
            radius={28}
            padding="16px 16px 18px"
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            {/* Header */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span
                  style={{
                    width: 8,
                    height: 8,
                    borderRadius: '50%',
                    background: '#d71921',
                    boxShadow: '0 0 8px #d71921',
                  }}
                />
                <span className="verlan-title" style={{ fontSize: 16 }}>
                  Nothing Presets
                </span>
                <span
                  className="verlan-micro"
                  style={{
                    fontFamily: 'var(--font-mono)',
                    padding: '2px 7px',
                    borderRadius: 999,
                    background: 'rgba(255,255,255,0.1)',
                  }}
                >
                  {activePreset.lut.size}³ WebGL2 LUT
                </span>
              </div>

              <LiquidGlassButton size="icon" onClick={onClose} aria-label="Close Nothing Presets">
                <X size={16} />
              </LiquidGlassButton>
            </div>

            {/* Action Toolbar: Scan QR, Import .CUBE, Save Look, Share QR */}
            <div
              className="no-scrollbar"
              style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 2 }}
            >
              <LiquidGlassButton
                size="sm"
                accent="red"
                onClick={() => {
                  setScanError(null);
                  setSubModal('scan');
                }}
              >
                <ScanLine size={14} />
                <span>Scan QR</span>
              </LiquidGlassButton>

              <LiquidGlassButton size="sm" onClick={() => setSubModal('share-qr')}>
                <QrCode size={14} />
                <span>Share QR</span>
              </LiquidGlassButton>

              <LiquidGlassButton size="sm" onClick={() => fileInputRef.current?.click()}>
                <FileUp size={14} />
                <span>Import .CUBE</span>
              </LiquidGlassButton>

              <LiquidGlassButton size="sm" onClick={() => setSubModal('create')}>
                <Plus size={14} />
                <span>Save Look</span>
              </LiquidGlassButton>

              <LiquidGlassButton size="sm" onClick={handleExportCube}>
                <Download size={14} />
                <span>.CUBE</span>
              </LiquidGlassButton>
            </div>

            {/* Horizontal Preset Cards Carousel */}
            <div
              className="no-scrollbar"
              style={{
                display: 'flex',
                gap: 10,
                overflowX: 'auto',
                padding: '2px 1px 4px',
              }}
            >
              {presets.map((preset) => {
                const isSelected = preset.id === activePreset.id;
                return (
                  <div
                    key={preset.id}
                    onClick={() => {
                      void triggerSubtleHaptic(false);
                      onSelectPreset(preset);
                    }}
                    style={{
                      minWidth: 132,
                      cursor: 'pointer',
                      borderRadius: 20,
                      padding: 11,
                      background: isSelected
                        ? 'rgba(255, 255, 255, 0.20)'
                        : 'rgba(255, 255, 255, 0.07)',
                      border: isSelected
                        ? '1.5px solid rgba(255, 255, 255, 0.72)'
                        : '1px solid rgba(255, 255, 255, 0.14)',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                      position: 'relative',
                      transition: 'all 0.2s ease',
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                      }}
                    >
                      <div
                        style={{
                          width: 30,
                          height: 30,
                          borderRadius: '50%',
                          background: `linear-gradient(135deg, ${preset.swatchColors[0]} 0%, ${preset.swatchColors[1]} 100%)`,
                          border: '1.5px solid rgba(255,255,255,0.5)',
                          boxShadow: '0 4px 10px rgba(0,0,0,0.35)',
                        }}
                      />
                      <span
                        className="verlan-micro"
                        style={{ fontFamily: 'var(--font-mono)', opacity: 0.75 }}
                      >
                        {preset.recommendedLensStop}x
                      </span>
                    </div>

                    <div>
                      <div
                        className="verlan-label"
                        style={{
                          fontSize: 12.5,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {preset.name}
                      </div>
                      <div
                        className="verlan-micro"
                        style={{
                          opacity: 0.65,
                          marginTop: 2,
                          whiteSpace: 'nowrap',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                        }}
                      >
                        {preset.subtitle}
                      </div>
                    </div>

                    {preset.isCustom ? (
                      <button
                        type="button"
                        aria-label={`Delete ${preset.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteCustomPreset(preset.id);
                        }}
                        style={{
                          position: 'absolute',
                          top: 8,
                          right: 8,
                          background: 'rgba(0,0,0,0.45)',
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
                    ) : null}
                  </div>
                );
              })}
            </div>

            {/* Real-Time GPU LUT Intensity Slider */}
            <LiquidGlassSlider
              label="3D LUT Color Grade Intensity"
              value={Math.round(lutIntensity * 100)}
              min={0}
              max={100}
              step={1}
              unit="%"
              decimals={0}
              onChange={(pct) => onChangeIntensity(pct / 100)}
            />
          </LiquidGlassSurface>
        </div>
      ) : null}
    </div>
  );
};
