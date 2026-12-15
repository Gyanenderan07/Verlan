/// <reference types="vite/client" />

interface MediaTrackCapabilities {
  zoom?: {
    min: number;
    max: number;
    step: number;
  };
  torch?: boolean;
  focusMode?: string[];
  exposureMode?: string[];
  exposureCompensation?: {
    min: number;
    max: number;
    step: number;
  };
  colorTemperature?: {
    min: number;
    max: number;
    step: number;
  };
}

interface MediaTrackConstraintSet {
  zoom?: number;
  torch?: boolean;
  focusMode?: string;
  exposureMode?: string;
  exposureCompensation?: number;
  pointsOfInterest?: Array<{ x: number; y: number }>;
}

interface HTMLCanvasElement {
  captureStream(frameRate?: number): MediaStream;
}

interface CanvasCaptureMediaStreamTrack extends MediaStreamTrack {
  requestFrame(): void;
}
