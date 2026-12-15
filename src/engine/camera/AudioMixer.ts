export interface AudioMeterSnapshot {
  rms: number; // 0..1 normalized
  peak: number; // 0..1 normalized
  db: number; // -60..0 dBFS
  clipping: boolean;
}

/**
 * Real-time Web Audio DSP Pipeline:
 * Mic Stream -> Wind Noise High-Pass Filter (115Hz) -> Mic Gain (0..2.5x)
 *            -> Studio Peak Limiter -> AnalyserNode -> Muxed Encoder Stream
 */
export class AudioMixer {
  private ctx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private highPassNode: BiquadFilterNode | null = null;
  private lowShelfNode: BiquadFilterNode | null = null;
  private gainNode: GainNode | null = null;
  private compressorNode: DynamicsCompressorNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private destinationNode: MediaStreamAudioDestinationNode | null = null;
  private timeData: Float32Array | null = null;

  private micGain = 1.0;
  private windFilterEnabled = true;
  private muted = false;

  public attachStream(rawAudioStream: MediaStream): MediaStream {
    this.disposeNodesOnly();

    const audioTracks = rawAudioStream.getAudioTracks();
    if (audioTracks.length === 0 || typeof window === 'undefined') {
      return new MediaStream();
    }

    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!this.ctx || this.ctx.state === 'closed') {
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    this.sourceNode = this.ctx.createMediaStreamSource(new MediaStream([audioTracks[0]]));

    // Wind Noise Reduction Filter (Butterworth 2nd-order High-Pass + Rumble Shelf)
    this.highPassNode = this.ctx.createBiquadFilter();
    this.highPassNode.type = 'highpass';
    this.highPassNode.frequency.value = this.windFilterEnabled ? 115 : 22;
    this.highPassNode.Q.value = 0.707;

    this.lowShelfNode = this.ctx.createBiquadFilter();
    this.lowShelfNode.type = 'lowshelf';
    this.lowShelfNode.frequency.value = 175;
    this.lowShelfNode.gain.value = this.windFilterEnabled ? -5.5 : 0;

    this.gainNode = this.ctx.createGain();
    this.gainNode.gain.value = this.muted ? 0 : this.micGain;

    // Transparent Brickwall Limiter to protect DualCam audio against concert/wind peaks
    this.compressorNode = this.ctx.createDynamicsCompressor();
    this.compressorNode.threshold.value = -5.5;
    this.compressorNode.knee.value = 6;
    this.compressorNode.ratio.value = 12;
    this.compressorNode.attack.value = 0.003;
    this.compressorNode.release.value = 0.14;

    this.analyserNode = this.ctx.createAnalyser();
    this.analyserNode.fftSize = 256;
    this.analyserNode.smoothingTimeConstant = 0.76;
    this.timeData = new Float32Array(this.analyserNode.fftSize);

    this.destinationNode = this.ctx.createMediaStreamDestination();

    this.sourceNode.connect(this.highPassNode);
    this.highPassNode.connect(this.lowShelfNode);
    this.lowShelfNode.connect(this.gainNode);
    this.gainNode.connect(this.compressorNode);
    this.compressorNode.connect(this.analyserNode);
    this.compressorNode.connect(this.destinationNode);

    return this.destinationNode.stream;
  }

  public setMicGain(gain: number): void {
    this.micGain = Math.max(0, Math.min(2.5, gain));
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setTargetAtTime(this.muted ? 0 : this.micGain, this.ctx.currentTime, 0.02);
    }
  }

  public getMicGain(): number {
    return this.micGain;
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setTargetAtTime(muted ? 0 : this.micGain, this.ctx.currentTime, 0.02);
    }
  }

  public isMuted(): boolean {
    return this.muted;
  }

  public setWindFilter(enabled: boolean): void {
    this.windFilterEnabled = enabled;
    if (this.highPassNode && this.lowShelfNode && this.ctx) {
      this.highPassNode.frequency.setTargetAtTime(enabled ? 115 : 22, this.ctx.currentTime, 0.03);
      this.lowShelfNode.gain.setTargetAtTime(enabled ? -5.5 : 0, this.ctx.currentTime, 0.03);
    }
  }

  public isWindFilterEnabled(): boolean {
    return this.windFilterEnabled;
  }

  public getProcessedStream(): MediaStream | null {
    return this.destinationNode?.stream ?? null;
  }

  public readMeter(): AudioMeterSnapshot {
    if (!this.analyserNode || !this.timeData || this.muted) {
      return { rms: 0, peak: 0, db: -60, clipping: false };
    }

    this.analyserNode.getFloatTimeDomainData(this.timeData);
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < this.timeData.length; i++) {
      const abs = Math.abs(this.timeData[i]);
      sumSq += abs * abs;
      if (abs > peak) peak = abs;
    }

    const rms = Math.min(1, Math.sqrt(sumSq / this.timeData.length) * 2.1);
    const rawDb = rms > 0.0001 ? 20 * Math.log10(rms) : -60;
    const db = Math.max(-60, Math.min(0, rawDb));

    return {
      rms,
      peak: Math.min(1, peak),
      db,
      clipping: peak > 0.96,
    };
  }

  private disposeNodesOnly(): void {
    try {
      this.sourceNode?.disconnect();
      this.highPassNode?.disconnect();
      this.lowShelfNode?.disconnect();
      this.gainNode?.disconnect();
      this.compressorNode?.disconnect();
      this.analyserNode?.disconnect();
    } catch {
      // Safe cleanup
    }
    this.sourceNode = null;
    this.highPassNode = null;
    this.lowShelfNode = null;
    this.gainNode = null;
    this.compressorNode = null;
    this.analyserNode = null;
    this.destinationNode = null;
  }

  public dispose(): void {
    this.disposeNodesOnly();
    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close();
    }
    this.ctx = null;
  }
}
