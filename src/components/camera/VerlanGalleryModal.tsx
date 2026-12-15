import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Columns2, Download, Film, Image as ImageIcon, Share2, Trash2, X } from 'lucide-react';
import { LiquidGlassButton, LiquidGlassSurface } from '../glass';
import type { VerlanMediaItem } from '../../engine/camera';

export interface VerlanGalleryModalProps {
  open: boolean;
  items: VerlanMediaItem[];
  onClose: () => void;
  onShare: (item: VerlanMediaItem, aspect: '9x16' | '16x9') => Promise<void>;
  onSaveToPhone: (item: VerlanMediaItem, aspect: '9x16' | '16x9' | 'both') => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

export const VerlanGalleryModal: React.FC<VerlanGalleryModalProps> = ({
  open,
  items,
  onClose,
  onShare,
  onSaveToPhone,
  onDelete,
}) => {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [viewTab, setViewTab] = useState<'side-by-side' | '9x16' | '16x9'>('side-by-side');

  const vid9Ref = useRef<HTMLVideoElement | null>(null);
  const vid16Ref = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (selectedIndex >= items.length) {
      setSelectedIndex(Math.max(0, items.length - 1));
    }
  }, [items.length, selectedIndex]);

  const current = items[selectedIndex] || null;

  const url9x16 = useMemo(() => {
    if (!open || !current) return '';
    return URL.createObjectURL(current.blob9x16);
  }, [open, current]);

  const url16x9 = useMemo(() => {
    if (!open || !current?.blob16x9) return '';
    return URL.createObjectURL(current.blob16x9);
  }, [open, current]);

  useEffect(() => {
    return () => {
      if (url9x16) URL.revokeObjectURL(url9x16);
      if (url16x9) URL.revokeObjectURL(url16x9);
    };
  }, [url9x16, url16x9]);

  if (!open) return null;

  const formatSizeMb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(2)} MB`;

  const syncPlay = () => {
    if (vid9Ref.current && vid16Ref.current) {
      vid16Ref.current.currentTime = vid9Ref.current.currentTime;
      void vid16Ref.current.play().catch(() => undefined);
    }
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 75,
        background: 'rgba(5, 5, 8, 0.92)',
        backdropFilter: 'blur(22px)',
        WebkitBackdropFilter: 'blur(22px)',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: 'var(--safe-top) 14px var(--safe-bottom)',
      }}
    >
      {/* Top Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <div>
          <span className="verlan-title" style={{ fontSize: 18 }}>
            VERLAN Studio Gallery
          </span>
          <div className="verlan-micro" style={{ opacity: 0.65 }}>
            {items.length} Dual-Clarity {items.length === 1 ? 'Capture' : 'Captures'} · DCIM/VERLAN
          </div>
        </div>
        <LiquidGlassButton size="icon" onClick={onClose} aria-label="Close VERLAN Gallery">
          <X size={18} />
        </LiquidGlassButton>
      </div>

      {!current ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            opacity: 0.7,
          }}
        >
          <Columns2 size={38} />
          <span className="verlan-title" style={{ fontSize: 16 }}>
            No Captures Yet
          </span>
          <span className="verlan-micro">
            Press the Liquid Glass shutter to capture 9:16 + 16:9 simultaneously.
          </span>
        </div>
      ) : (
        <>
          {/* Aspect Ratio View Switcher */}
          {current.dualOutput && current.blob16x9 ? (
            <div style={{ display: 'flex', justifyContent: 'center', gap: 8, margin: '10px 0 6px' }}>
              <LiquidGlassButton
                size="xs"
                active={viewTab === 'side-by-side'}
                accent={viewTab === 'side-by-side' ? 'cyan' : 'default'}
                onClick={() => setViewTab('side-by-side')}
              >
                <Columns2 size={13} />
                <span>Side-by-Side Dual</span>
              </LiquidGlassButton>
              <LiquidGlassButton
                size="xs"
                active={viewTab === '9x16'}
                onClick={() => setViewTab('9x16')}
              >
                <span>9:16 Portrait</span>
              </LiquidGlassButton>
              <LiquidGlassButton
                size="xs"
                active={viewTab === '16x9'}
                onClick={() => setViewTab('16x9')}
              >
                <span>16:9 Cinema</span>
              </LiquidGlassButton>
            </div>
          ) : null}

          {/* Main Side-by-Side or Single Media Stage */}
          <div
            style={{
              flex: 1,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              overflow: 'hidden',
              padding: '8px 0',
              flexWrap: 'wrap',
            }}
          >
            {/* 9:16 Portrait Card */}
            {(viewTab === 'side-by-side' || viewTab === '9x16' || !current.blob16x9) && (
              <div
                style={{
                  position: 'relative',
                  height: viewTab === 'side-by-side' && current.blob16x9 ? '58%' : '92%',
                  maxHeight: '58dvh',
                  aspectRatio: '9 / 16',
                  borderRadius: 20,
                  overflow: 'hidden',
                  border: '1px solid rgba(255,255,255,0.22)',
                  boxShadow: '0 18px 44px rgba(0,0,0,0.65)',
                  background: '#000',
                }}
              >
                {current.type === 'photo' ? (
                  <img
                    src={url9x16}
                    alt="9:16 Portrait Capture"
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                ) : (
                  <video
                    ref={vid9Ref}
                    src={url9x16}
                    controls
                    playsInline
                    loop
                    onPlay={syncPlay}
                    onPause={() => vid16Ref.current?.pause()}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                )}
                <span
                  className="verlan-micro"
                  style={{
                    position: 'absolute',
                    top: 10,
                    left: 10,
                    padding: '3px 9px',
                    borderRadius: 999,
                    background: 'rgba(0,0,0,0.6)',
                    fontFamily: 'var(--font-mono)',
                  }}
                >
                  9:16 PORTRAIT
                </span>
              </div>
            )}

            {/* 16:9 Landscape Cinema Card */}
            {current.blob16x9 && (viewTab === 'side-by-side' || viewTab === '16x9') && (
              <div
                style={{
                  position: 'relative',
                  width: viewTab === 'side-by-side' ? 'min(52vw, 320px)' : 'min(92vw, 560px)',
                  aspectRatio: '16 / 9',
                  borderRadius: 20,
                  overflow: 'hidden',
                  border: '1px solid rgba(100, 210, 255, 0.35)',
                  boxShadow: '0 18px 44px rgba(0,0,0,0.65)',
                  background: '#000',
                }}
              >
                {current.type === 'photo' ? (
                  <img
                    src={url16x9}
                    alt="16:9 Cinema Capture"
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                ) : (
                  <video
                    ref={vid16Ref}
                    src={url16x9}
                    controls
                    muted={viewTab === 'side-by-side'}
                    playsInline
                    loop
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                )}
                <span
                  className="verlan-micro"
                  style={{
                    position: 'absolute',
                    top: 10,
                    left: 10,
                    padding: '3px 9px',
                    borderRadius: 999,
                    background: 'rgba(0,0,0,0.6)',
                    color: '#64d2ff',
                    fontFamily: 'var(--font-mono)',
                  }}
                >
                  16:9 CINEMA
                </span>
              </div>
            )}
          </div>

          {/* Metadata & Action Bar */}
          <LiquidGlassSurface
            radius={24}
            padding="14px 16px"
            style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div className="verlan-label" style={{ fontSize: 13.5 }}>
                  {current.presetName} · {current.lensLabel}
                </div>
                <div className="verlan-micro" style={{ opacity: 0.68, marginTop: 2 }}>
                  {current.resolutionLabel} · {formatSizeMb(current.totalBytes)}
                  {current.durationSec ? ` · ${current.durationSec}s` : ''}
                </div>
              </div>
              <span
                className="verlan-micro"
                style={{
                  padding: '3px 9px',
                  borderRadius: 999,
                  background: current.dualOutput
                    ? 'rgba(48, 209, 88, 0.2)'
                    : 'rgba(255,255,255,0.12)',
                  color: current.dualOutput ? '#30d158' : '#fff',
                }}
              >
                {current.dualOutput ? 'Dual 9:16 + 16:9' : 'Single Frame'}
              </span>
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <LiquidGlassButton
                size="sm"
                accent="emerald"
                style={{ flex: 1 }}
                onClick={() =>
                  void onSaveToPhone(
                    current,
                    viewTab === '9x16' ? '9x16' : viewTab === '16x9' ? '16x9' : 'both'
                  )
                }
              >
                <Download size={14} />
                <span>Save to Gallery</span>
              </LiquidGlassButton>

              <LiquidGlassButton
                size="sm"
                accent="cyan"
                style={{ flex: 1 }}
                onClick={() => void onShare(current, viewTab === '16x9' ? '16x9' : '9x16')}
              >
                <Share2 size={14} />
                <span>Share</span>
              </LiquidGlassButton>

              <LiquidGlassButton
                size="sm"
                accent="red"
                onClick={() => void onDelete(current.id)}
                aria-label="Delete Capture"
              >
                <Trash2 size={14} />
              </LiquidGlassButton>
            </div>

            {/* Filmstrip Selector */}
            {items.length > 1 ? (
              <div
                className="no-scrollbar"
                style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingTop: 2 }}
              >
                {items.map((it, idx) => (
                  <LiquidGlassButton
                    key={it.id}
                    size="xs"
                    active={idx === selectedIndex}
                    onClick={() => setSelectedIndex(idx)}
                  >
                    {it.type === 'video' ? <Film size={12} /> : <ImageIcon size={12} />}
                    <span>#{items.length - idx}</span>
                  </LiquidGlassButton>
                ))}
              </div>
            ) : null}
          </LiquidGlassSurface>
        </>
      )}
    </div>
  );
};
