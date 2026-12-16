import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Film, Image as ImageIcon, Share2, Trash2, X } from 'lucide-react';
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
  const [index, setIndex] = useState(0);
  const [tab, setTab] = useState<'both' | '9x16' | '16x9'>('both');
  const v9Ref = useRef<HTMLVideoElement | null>(null);
  const v16Ref = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (index >= items.length) setIndex(Math.max(0, items.length - 1));
  }, [items.length, index]);

  const current = items[index] || null;

  const url9 = useMemo(() => {
    if (!open || !current?.blob9x16) return '';
    return URL.createObjectURL(current.blob9x16);
  }, [open, current]);

  const url16 = useMemo(() => {
    if (!open || !current?.blob16x9) return '';
    return URL.createObjectURL(current.blob16x9);
  }, [open, current]);

  useEffect(() => {
    return () => {
      if (url9) URL.revokeObjectURL(url9);
      if (url16) URL.revokeObjectURL(url16);
    };
  }, [url9, url16]);

  if (!open) return null;

  const show9 = Boolean(url9 && (tab === 'both' || tab === '9x16' || !url16));
  const show16 = Boolean(url16 && (tab === 'both' || tab === '16x9' || !url9));

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 80,
        background: 'rgba(10, 10, 14, 0.96)',
        backdropFilter: 'blur(32px)',
        WebkitBackdropFilter: 'blur(32px)',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        padding: 'max(14px, var(--safe-top)) 14px max(14px, var(--safe-bottom))',
      }}
    >
      {/* Top Row */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <span style={{ fontSize: 18, fontWeight: 800 }}>Gallery</span>
        <LiquidGlassButton size="icon" onClick={onClose} aria-label="Close">
          <X size={18} />
        </LiquidGlassButton>
      </div>

      {!current ? (
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            color: 'rgba(255,255,255,0.6)',
            fontSize: 15,
            fontWeight: 700,
          }}
        >
          Empty
        </div>
      ) : (
        <>
          {current.dualOutput && url9 && url16 && (
            <div style={{ display: 'flex', justifyContent: 'center', gap: 8, margin: '8px 0' }}>
              <LiquidGlassButton size="xs" active={tab === 'both'} onClick={() => setTab('both')}>
                Both
              </LiquidGlassButton>
              <LiquidGlassButton size="xs" active={tab === '9x16'} onClick={() => setTab('9x16')}>
                9:16
              </LiquidGlassButton>
              <LiquidGlassButton size="xs" active={tab === '16x9'} onClick={() => setTab('16x9')}>
                16:9
              </LiquidGlassButton>
            </div>
          )}

          <div
            style={{
              flex: 1,
              minHeight: 0,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 12,
              flexWrap: 'wrap',
              padding: '8px 0',
              overflow: 'hidden',
            }}
          >
            {show9 && (
              <div
                style={{
                  position: 'relative',
                  height: tab === 'both' && url16 ? '54%' : '90%',
                  maxHeight: '58dvh',
                  aspectRatio: '9 / 16',
                  borderRadius: 16,
                  overflow: 'hidden',
                  border: '1px solid rgba(255,255,255,0.22)',
                  background: '#000',
                }}
              >
                {current.type === 'photo' ? (
                  <img
                    src={url9}
                    alt="9:16"
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                ) : (
                  <video
                    ref={v9Ref}
                    src={url9}
                    controls
                    playsInline
                    loop
                    onPlay={() => {
                      if (v9Ref.current && v16Ref.current) {
                        v16Ref.current.currentTime = v9Ref.current.currentTime;
                        void v16Ref.current.play().catch(() => undefined);
                      }
                    }}
                    onPause={() => v16Ref.current?.pause()}
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                )}
                <span className="verlan-guide-tag">9:16</span>
              </div>
            )}

            {show16 && (
              <div
                style={{
                  position: 'relative',
                  width: tab === 'both' && url9 ? 'min(48vw, 320px)' : 'min(92vw, 540px)',
                  aspectRatio: '16 / 9',
                  borderRadius: 16,
                  overflow: 'hidden',
                  border: '1px solid rgba(245, 197, 24, 0.5)',
                  background: '#000',
                }}
              >
                {current.type === 'photo' ? (
                  <img
                    src={url16}
                    alt="16:9"
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                ) : (
                  <video
                    ref={v16Ref}
                    src={url16}
                    controls
                    muted={tab === 'both' && Boolean(url9)}
                    playsInline
                    loop
                    style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                  />
                )}
                <span className="verlan-guide-tag verlan-guide-tag--yellow">16:9</span>
              </div>
            )}
          </div>

          <LiquidGlassSurface
            sheet
            radius={22}
            padding={14}
            style={{ display: 'flex', flexDirection: 'column', gap: 10 }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: 13, fontWeight: 700 }}>
                {current.presetName} · {current.lensLabel}
              </span>
              <span style={{ fontSize: 11, fontWeight: 700, color: '#f5c518' }}>
                {current.aspectLabel}
              </span>
            </div>

            <div style={{ display: 'flex', gap: 8 }}>
              <LiquidGlassButton
                size="md"
                active
                style={{ flex: 1 }}
                onClick={() =>
                  void onSaveToPhone(
                    current,
                    tab === '9x16' ? '9x16' : tab === '16x9' ? '16x9' : 'both'
                  )
                }
              >
                <Download size={15} />
                <span>Save</span>
              </LiquidGlassButton>

              <LiquidGlassButton
                size="md"
                style={{ flex: 1 }}
                onClick={() => void onShare(current, tab === '16x9' ? '16x9' : '9x16')}
              >
                <Share2 size={15} />
                <span>Share</span>
              </LiquidGlassButton>

              <LiquidGlassButton
                size="md"
                tone="red"
                active
                onClick={() => void onDelete(current.id)}
                aria-label="Delete"
              >
                <Trash2 size={15} />
              </LiquidGlassButton>
            </div>

            {items.length > 1 && (
              <div className="no-scrollbar" style={{ display: 'flex', gap: 6, overflowX: 'auto' }}>
                {items.map((it, idx) => (
                  <LiquidGlassButton
                    key={it.id}
                    size="xs"
                    active={idx === index}
                    onClick={() => setIndex(idx)}
                  >
                    {it.type === 'video' ? <Film size={12} /> : <ImageIcon size={12} />}
                    <span>#{items.length - idx}</span>
                  </LiquidGlassButton>
                ))}
              </div>
            )}
          </LiquidGlassSurface>
        </>
      )}
    </div>
  );
};
