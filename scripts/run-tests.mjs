import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const TMP_DIR = join(process.cwd(), 'node_modules', '.cache', 'verlan-tests');
mkdirSync(TMP_DIR, { recursive: true });

const bundleOut = join(TMP_DIR, 'engine-bundle.mjs');

await build({
  stdin: {
    contents: `
      export * from './src/engine/camera/PhysicalLensResolver.ts';
      export * from './src/engine/camera/HdrServices.ts';
      export { getAspectDimensions } from './src/engine/camera/WebGL2LutRenderer.ts';
      export * from './src/engine/presets/CubeLutParser.ts';
      export { buildSignatureNothingPresets } from './src/engine/presets/NothingPresetLibrary.ts';
      export { encodePresetToQrPayload, decodeNothingOrVerlanQrPayload } from './src/engine/presets/PresetQrEngine.ts';
    `,
    resolveDir: process.cwd(),
    loader: 'ts',
  },
  bundle: true,
  format: 'esm',
  platform: 'node',
  packages: 'external',
  outfile: bundleOut,
});

const engine = await import(pathToFileURL(bundleOut).href);

const CMF_REFERENCE_PROFILE = {
  isNativeAndroid: true,
  sdkInt: 34,
  manufacturer: 'Nothing',
  deviceModel: 'Nothing CMF Phone 2 Pro',
  isNothingCmf: true,
  concurrentCameraSupported: true,
  concurrentCameraPairs: [['0', '1']],
  availableCameraIds: ['0', '1', '2', '3'],
  physicalCameraIds: ['2', '3'],
  physicalLenses: [
    {
      cameraId: '0',
      directlyOpenable: true,
      isLogicalMultiCamera: true,
      facing: 'back',
      lensType: 'main-wide',
      focalLengthMm: 5.4,
      aperture: 1.88,
      sensorWidthMm: 8.1,
      sensorHeightMm: 6.08,
      equiv35mm: 24,
      fovDegrees: 73.7,
      opticalZoomTier: 1.0,
      minZoomRatio: 0.6,
      maxZoomRatio: 20.0,
      maxDigitalZoom: 20.0,
      maxMegapixels: 50.0,
      standardMegapixels: 12.5,
      maxPhotoWidth: 8160,
      maxPhotoHeight: 6120,
      hasFlash: true,
      supports1080p30: true,
      supports1080p60: true,
      supports4k30: true,
      supports4k60: false,
    },
    {
      cameraId: '2',
      directlyOpenable: true,
      isLogicalMultiCamera: false,
      facing: 'back',
      lensType: 'ultra-wide',
      focalLengthMm: 1.95,
      aperture: 2.2,
      sensorWidthMm: 4.5,
      sensorHeightMm: 3.38,
      equiv35mm: 15,
      fovDegrees: 112.0,
      opticalZoomTier: 0.6,
      minZoomRatio: 1.0,
      maxZoomRatio: 4.0,
      maxDigitalZoom: 4.0,
      maxMegapixels: 8.0,
      standardMegapixels: 8.0,
      maxPhotoWidth: 3264,
      maxPhotoHeight: 2448,
      hasFlash: false,
      supports1080p30: true,
      supports1080p60: false,
      supports4k30: false,
      supports4k60: false,
    },
    {
      cameraId: '3',
      directlyOpenable: true,
      isLogicalMultiCamera: false,
      facing: 'back',
      lensType: 'telephoto',
      focalLengthMm: 7.4,
      aperture: 1.85,
      sensorWidthMm: 5.1,
      sensorHeightMm: 3.83,
      equiv35mm: 50,
      fovDegrees: 39.6,
      opticalZoomTier: 2.0,
      minZoomRatio: 1.0,
      maxZoomRatio: 20.0,
      maxDigitalZoom: 20.0,
      maxMegapixels: 50.0,
      standardMegapixels: 12.5,
      maxPhotoWidth: 8160,
      maxPhotoHeight: 6120,
      hasFlash: true,
      supports1080p30: true,
      supports1080p60: true,
      supports4k30: true,
      supports4k60: false,
    },
    {
      cameraId: '1',
      directlyOpenable: true,
      isLogicalMultiCamera: false,
      facing: 'front',
      lensType: 'front',
      focalLengthMm: 3.4,
      aperture: 2.45,
      sensorWidthMm: 5.0,
      sensorHeightMm: 3.75,
      equiv35mm: 24,
      fovDegrees: 73.0,
      opticalZoomTier: 1.0,
      minZoomRatio: 1.0,
      maxZoomRatio: 2.0,
      maxDigitalZoom: 2.0,
      maxMegapixels: 16.0,
      standardMegapixels: 16.0,
      maxPhotoWidth: 4608,
      maxPhotoHeight: 3456,
      hasFlash: false,
      supports1080p30: true,
      supports1080p60: false,
      supports4k30: false,
      supports4k60: false,
    },
  ],
  videoEncoders: {
    hardwareAvc: true,
    hardwareHevc: true,
    hardwareHevc10Bit: false,
    encoderSupports1080p60: true,
    encoderSupports4k30: true,
    encoderSupports4k60: false,
    maxConcurrentInstances: 4,
    supportsSimultaneousDual1080p: true,
  },
  hdrCapabilities: {
    hardwareVideoHdrSupported: false,
    hardwarePhotoHdrSupported: false,
    displayHdrCapable: true,
    supportedProfiles: [],
    photoHdrMode: 'Adaptive HDR Photo',
    videoHdrMode: 'Software HDR Look',
  },
};

test('Hardware Capability: 35mm equivalent focal length calculation from sensor geometry', () => {
  const eq24 = engine.computeEquivalentFocalMm(5.4, 7.8, 5.85);
  assert.equal(eq24, 24);
  assert.equal(engine.computeEquivalentFocalMm(0, 0), undefined);
});

test('Hardware Capability: Triple-camera identification labels 15mm ultra-wide as 0.6x (never fake 0.5x)', () => {
  const mockWebBack = [
    { deviceId: 'web-main', label: 'camera2 0, facing back', kind: 'videoinput', groupId: 'g0' },
    { deviceId: 'web-uw', label: 'camera2 2, facing back ultra wide', kind: 'videoinput', groupId: 'g2' },
    { deviceId: 'web-tele', label: 'camera2 3, facing back tele', kind: 'videoinput', groupId: 'g3' },
  ];
  const stops = engine.resolveRearOpticalStops(CMF_REFERENCE_PROFILE, mockWebBack, { min: 0.6, max: 20 });

  assert.equal(stops.length, 3);
  assert.equal(stops[0].ratio, 0.6);
  assert.equal(stops[0].category, 'ultra-wide');
  assert.equal(stops[0].verifiedFocalMm, 15);

  assert.equal(stops[1].ratio, 1);
  assert.equal(stops[1].category, 'main-wide');
  assert.equal(stops[1].verifiedFocalMm, 24);

  assert.equal(stops[2].ratio, 2);
  assert.equal(stops[2].category, 'telephoto');
  assert.equal(stops[2].verifiedFocalMm, 50);
});

test('Hardware Capability: Single-camera & OEM-restricted physical lenses never report unavailable ultra-wide as active', () => {
  const singleCamProfile = {
    ...CMF_REFERENCE_PROFILE,
    isNothingCmf: false,
    physicalLenses: [
      {
        ...CMF_REFERENCE_PROFILE.physicalLenses[0],
        isLogicalMultiCamera: false,
        minZoomRatio: 1.0,
        maxZoomRatio: 6.0,
      },
      // Restricted auxiliary physical tele that cannot be opened directly or via logical zoom
      {
        ...CMF_REFERENCE_PROFILE.physicalLenses[2],
        directlyOpenable: false,
        opticalZoomTier: 8.0,
      },
    ],
  };

  const stops = engine.resolveRearOpticalStops(
    singleCamProfile,
    [{ deviceId: 'only-main', label: 'back camera', kind: 'videoinput', groupId: 'g' }],
    { min: 1.0, max: 6.0 }
  );

  assert.equal(stops.some((s) => s.ratio < 1), false, 'Must not expose inaccessible ultra-wide');
  assert.equal(stops.some((s) => s.ratio === 8), false, 'Must not expose OEM-restricted 8x auxiliary');
  assert.equal(stops[0].ratio, 1);
});

test('Optical Lens Switching: 1.1x-1.9x stays on 1.0x Main camera and switches to 2.0x Telephoto at 2.0x with hysteresis', () => {
  const stops = [
    { ratio: 0.6, label: '0.6', category: 'ultra-wide', isPhysicalOptical: true, webDeviceId: 'uw' },
    { ratio: 1.0, label: '1', category: 'main-wide', isPhysicalOptical: true, webDeviceId: 'main' },
    { ratio: 2.0, label: '2', category: 'telephoto', isPhysicalOptical: true, webDeviceId: 'tele' },
  ];

  // At 1.5x -> MUST stay on 1.0x main lens (never jump early to 2.0x tele!)
  const at15 = engine.resolveActivePhysicalLens({
    targetZoom: 1.5,
    opticalStops: stops,
    currentStop: stops[1],
    currentWebDeviceId: 'main',
    trackZoomCaps: { min: 1, max: 8 },
    isRecordingVideo: false,
  });
  assert.equal(at15.activeOpticalStop.category, 'main-wide');
  assert.equal(at15.requiresStreamSwitch, false);

  // At 2.0x -> Switches to physical 2.0x telephoto
  const at20 = engine.resolveActivePhysicalLens({
    targetZoom: 2.0,
    opticalStops: stops,
    currentStop: stops[1],
    currentWebDeviceId: 'main',
    trackZoomCaps: { min: 1, max: 10 },
    isRecordingVideo: false,
  });
  assert.equal(at20.activeOpticalStop.category, 'telephoto');
  assert.equal(at20.requiresStreamSwitch, true);

  // Hysteresis check: dipping slightly to 1.96x while already on 2.0x tele stays on tele without thrashing
  const at196FromTele = engine.resolveActivePhysicalLens({
    targetZoom: 1.96,
    opticalStops: stops,
    currentStop: stops[2],
    currentWebDeviceId: 'tele',
    trackZoomCaps: { min: 1, max: 10 },
    isRecordingVideo: false,
  });
  assert.equal(at196FromTele.activeOpticalStop.category, 'telephoto');

  // Recording lock check: zooming to 2.5x while recording on 'main' does NOT reopen stream mid-recording
  const duringRecording = engine.resolveActivePhysicalLens({
    targetZoom: 2.5,
    opticalStops: stops,
    currentStop: stops[1],
    currentWebDeviceId: 'main',
    trackZoomCaps: { min: 1, max: 10 },
    isRecordingVideo: true,
  });
  assert.equal(duringRecording.requiresStreamSwitch, false);
  assert.equal(duringRecording.worldZoom, 2.5);
});

test('Zoom Ruler Scales: Photo (up to 20x), Video (up to 8x), and Front (1.0x / 1.2x) scales are independent', () => {
  const stops = engine.resolveRearOpticalStops(CMF_REFERENCE_PROFILE, [], { min: 0.6, max: 20 });

  const photoScale = engine.buildZoomRulerScale({
    mode: 'photo',
    facing: 'back',
    opticalStops: stops,
    profile: CMF_REFERENCE_PROFILE,
    trackZoomCaps: { min: 0.6, max: 20 },
    videoResolution: '1080p',
    videoFps: 30,
  });
  assert.deepEqual(photoScale.majorStops, [0.6, 1, 2, 3, 4, 5, 6, 10, 20]);

  const videoScale = engine.buildZoomRulerScale({
    mode: 'video',
    facing: 'back',
    opticalStops: stops,
    profile: CMF_REFERENCE_PROFILE,
    trackZoomCaps: { min: 0.6, max: 20 },
    videoResolution: '4k',
    videoFps: 30,
  });
  assert.deepEqual(videoScale.majorStops, [0.6, 1, 2, 3, 4, 5, 6, 8]);

  const frontScale = engine.buildZoomRulerScale({
    mode: 'photo',
    facing: 'front',
    opticalStops: [{ ratio: 1, label: '1x', category: 'front', isPhysicalOptical: true }],
    profile: CMF_REFERENCE_PROFILE,
    videoResolution: '1080p',
    videoFps: 30,
  });
  assert.deepEqual(frontScale.majorStops, [1.0, 1.2]);
});

test('Video Matrix & Truthful Photo Megapixels: Rejects unsupported 4K60 and prevents fake 50MP on 8MP/16MP sensors', () => {
  const rearMatrix = engine.validateVideoConfigMatrix(CMF_REFERENCE_PROFILE, 'back');
  assert.equal(rearMatrix.supports1080p30, true);
  assert.equal(rearMatrix.supports1080p60, true);
  assert.equal(rearMatrix.supports4k30, true);
  assert.equal(rearMatrix.supports4k60, false);

  const frontMatrix = engine.validateVideoConfigMatrix(CMF_REFERENCE_PROFILE, 'front');
  assert.equal(frontMatrix.supports1080p30, true);
  assert.equal(frontMatrix.supports4k30, false);

  const mainPhotoOpts = engine.resolvePhotoQualityOptions(CMF_REFERENCE_PROFILE, 'back', 'main-wide');
  assert.deepEqual(mainPhotoOpts.map((o) => o.label), ['12.5MP', '50MP']);

  const uwPhotoOpts = engine.resolvePhotoQualityOptions(CMF_REFERENCE_PROFILE, 'back', 'ultra-wide');
  assert.deepEqual(uwPhotoOpts.map((o) => o.label), ['8MP']);

  const frontPhotoOpts = engine.resolvePhotoQualityOptions(CMF_REFERENCE_PROFILE, 'front', 'front');
  assert.deepEqual(frontPhotoOpts.map((o) => o.label), ['16MP']);
});

test('HDR Isolation & Computational Fusion: Display HDR alone never fakes Hardware HDR, and AbortSignal preserves SDR', () => {
  const hdrSvc = new engine.HdrCapabilityService();

  const offState = hdrSvc.evaluate(CMF_REFERENCE_PROFILE, 'video', false);
  assert.equal(offState.activeMode, 'SDR');
  assert.equal(offState.enableSoftwareVideoHdrLook, false);

  // Display is HDR-capable, but camera 10-bit HLG10 is false -> MUST report Software HDR Look (NOT Hardware HDR)
  const videoHdr = hdrSvc.evaluate(CMF_REFERENCE_PROFILE, 'video', true);
  assert.equal(videoHdr.activeMode, 'Software HDR Look');
  assert.equal(videoHdr.enableSoftwareVideoHdrLook, true);

  const photoHdr = hdrSvc.evaluate(CMF_REFERENCE_PROFILE, 'photo', true);
  assert.equal(photoHdr.activeMode, 'Adaptive HDR Photo');

  const proc = new engine.HdrPostProcessor();
  const sdr = new Uint8ClampedArray([30, 30, 30, 255, 235, 235, 235, 255]);
  const under = new Uint8ClampedArray([18, 18, 18, 255, 165, 165, 165, 255]);
  const over = new Uint8ClampedArray([46, 46, 46, 255, 255, 255, 255, 255]);

  const fused = proc.fuseExposureBuffers(sdr, under, over);
  assert.equal(fused.fallbackToSdr, false);
  assert.ok(fused.output[0] > sdr[0], 'Shadow pixel should gain recovered detail');
  assert.ok(fused.output[4] < sdr[4], 'Clipped highlight pixel should recover headroom');

  const aborter = new AbortController();
  aborter.abort();
  const cancelled = proc.fuseExposureBuffers(sdr, under, over, aborter.signal);
  assert.equal(cancelled.fallbackToSdr, true);
  assert.deepEqual(cancelled.output, sdr);
});

test('Dual-Aspect Crop Geometry & QR Preset 0.6x Round-Trip', () => {
  const p9x16 = engine.getAspectDimensions('9:16', 1080);
  assert.equal(p9x16.width, 1080);
  assert.equal(p9x16.height, 1920);

  const l16x9 = engine.getAspectDimensions('16:9', 1080);
  assert.equal(l16x9.width, 1920);
  assert.equal(l16x9.height, 1080);

  const presets = engine.buildSignatureNothingPresets();
  assert.equal(presets.length, 5);
  assert.equal(presets[0].name, 'Nothing Classic');

  const uwPreset = { ...presets[0], recommendedLensStop: 0.6, recommendedEv: -0.2 };
  const qrJson = engine.encodePresetToQrPayload(uwPreset);
  const decoded = engine.decodeNothingOrVerlanQrPayload(qrJson);
  assert.equal(decoded.name, 'Nothing Classic');
  assert.equal(decoded.recommendedLensStop, 0.6);
  assert.equal(decoded.lut.size, 17);
});

process.on('exit', () => {
  try {
    rmSync(TMP_DIR, { recursive: true, force: true });
  } catch {
    // Ignore cleanup errors
  }
});
