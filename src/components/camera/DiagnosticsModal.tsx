import React from 'react';
import { Activity, Cpu, X } from 'lucide-react';
import type { HardwareDiagnosticsReport } from '../../engine/camera';

export interface DiagnosticsModalProps {
  open: boolean;
  report: HardwareDiagnosticsReport | null;
  onClose: () => void;
}

export const DiagnosticsModal: React.FC<DiagnosticsModalProps> = ({
  open,
  report,
  onClose,
}) => {
  if (!open || !report) return null;

  const { metrics } = report;

  return (
    <div className="verlan-sheet-backdrop" style={{ zIndex: 88 }} onClick={onClose}>
      <div
        className="verlan-modal-panel"
        style={{ maxHeight: '84dvh', overflowY: 'auto', fontSize: 12 }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Cpu size={16} color="#f5c518" />
            <span style={{ fontSize: 15.5, fontWeight: 800 }}>Hardware Diagnostics</span>
          </div>
          <button
            type="button"
            className="verlan-icon-close"
            onClick={onClose}
            aria-label="Close Diagnostics"
          >
            <X size={16} />
          </button>
        </div>

        {/* Device & Active Session Summary */}
        <div className="verlan-diag-card">
          <div className="verlan-diag-row">
            <span>Device</span>
            <strong>{report.deviceModel}</strong>
          </div>
          <div className="verlan-diag-row">
            <span>Android API</span>
            <strong>{report.sdkInt > 0 ? `API ${report.sdkInt}` : 'Web / Non-Native'}</strong>
          </div>
          <div className="verlan-diag-row">
            <span>Camera2 Logical IDs</span>
            <strong>{report.availableCameraIds.join(', ') || 'WebRTC Enumerated'}</strong>
          </div>
          <div className="verlan-diag-row">
            <span>Backing Physical IDs</span>
            <strong>{report.physicalCameraIds.join(', ') || 'None Exposed'}</strong>
          </div>
          <div className="verlan-diag-row">
            <span>Active Camera2 ID</span>
            <strong>{report.activePhysicalCameraId}</strong>
          </div>
          <div className="verlan-diag-row">
            <span>Active HDR Pipeline</span>
            <strong style={{ color: '#f5c518' }}>{report.activeHdrMode}</strong>
          </div>
          <div className="verlan-diag-row">
            <span>Supported HDR Profiles</span>
            <strong>{report.supportedHdrProfiles.join(', ') || 'Software / Adaptive'}</strong>
          </div>
          <div className="verlan-diag-row">
            <span>Video Modes</span>
            <strong>{report.supportedVideoModes.join(' · ')}</strong>
          </div>
          <div className="verlan-diag-row">
            <span>Photo Modes</span>
            <strong>{report.supportedPhotoResolutions.join(' · ')}</strong>
          </div>
        </div>

        {/* Discovered Physical / Logical Lenses */}
        <div style={{ fontWeight: 800, fontSize: 12, color: 'rgba(255,255,255,0.75)' }}>
          Detected Lenses ({report.detectedLenses.length || report.resolvedOpticalStops.length})
        </div>
        <div className="verlan-diag-card">
          {report.detectedLenses.length > 0 ? (
            report.detectedLenses.map((l) => (
              <div
                key={l.id}
                style={{
                  padding: '6px 0',
                  borderBottom: '1px solid rgba(255,255,255,0.08)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <strong>
                    ID {l.id} · {l.type} ({l.facing})
                  </strong>
                  <span style={{ color: l.directlyOpenable ? '#30d158' : '#ff9f0a' }}>
                    {l.directlyOpenable ? 'Openable' : 'Logical-Sub Only'}
                  </span>
                </div>
                <div style={{ color: 'rgba(255,255,255,0.68)', fontFamily: 'var(--font-mono)', fontSize: 11 }}>
                  {l.nativeFocalMm}mm ({l.equivFocalMm}mm eq) · {l.maxMp}MP · Zoom {l.zoomRange} · Flash{' '}
                  {l.hasFlash ? 'Yes' : 'No'}
                </div>
              </div>
            ))
          ) : (
            report.resolvedOpticalStops.map((s) => (
              <div key={s.ratio} className="verlan-diag-row">
                <span>
                  {s.ratio}x ({s.category})
                </span>
                <strong>{s.isPhysicalOptical ? 'Physical / Logical' : 'Digital Crop'}</strong>
              </div>
            ))
          )}
        </div>

        {/* Live Telemetry & Frame Cadence */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800 }}>
          <Activity size={14} color="#30d158" />
          <span>Runtime Performance Telemetry</span>
        </div>
        <div className="verlan-diag-card">
          <div className="verlan-diag-row">
            <span>Startup → Camera Init</span>
            <strong>{metrics.launchToInitMs} ms</strong>
          </div>
          <div className="verlan-diag-row">
            <span>Startup → First Frame</span>
            <strong>{metrics.launchToFirstFrameMs} ms</strong>
          </div>
          <div className="verlan-diag-row">
            <span>Preview FPS</span>
            <strong>{metrics.measuredPreviewFps} fps</strong>
          </div>
          <div className="verlan-diag-row">
            <span>Encoded Video FPS</span>
            <strong>
              {metrics.measuredRecordingFps} / {metrics.requestedRecordingFps} fps
            </strong>
          </div>
          <div className="verlan-diag-row">
            <span>Dropped Preview Frames</span>
            <strong>{metrics.droppedFrames}</strong>
          </div>
          <div className="verlan-diag-row">
            <span>Last Lens Switch</span>
            <strong>{metrics.lastLensSwitchMs} ms</strong>
          </div>
          <div className="verlan-diag-row">
            <span>Last Shutter / Save</span>
            <strong>
              {metrics.lastShutterResponseMs} ms / {metrics.lastPhotoSaveMs} ms
            </strong>
          </div>
          <div className="verlan-diag-row">
            <span>Thermal / Memory</span>
            <strong>
              {metrics.thermalStatus.toUpperCase()}
              {metrics.availableSystemRamMb > 0
                ? ` · ${Math.round(metrics.availableSystemRamMb)} MB free`
                : metrics.jsHeapUsedMb > 0
                ? ` · ${metrics.jsHeapUsedMb} MB heap`
                : ''}
            </strong>
          </div>
        </div>
      </div>
    </div>
  );
};
