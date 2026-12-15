export type ViewfinderLayoutMode = 'pip' | 'split' | 'dual-guide' | 'cinema-16x9';

export interface Lut3DPayload {
  title: string;
  size: number; // e.g. 17 or 33
  data: Uint8Array; // length = size * size * size * 3 (RGB8 ordered R-fastest, G-mid, B-slowest)
}

export interface PipNormalizedRect {
  x: number; // 0..1 from left
  y: number; // 0..1 from top
  w: number; // 0..1 width fraction
  h: number; // 0..1 height fraction
}

export interface RenderFrameUniforms {
  layoutMode: ViewfinderLayoutMode;
  swapped: boolean;
  singleSensorFallback: boolean;
  mainMirrored: boolean;
  secMirrored: boolean;
  shaderZoom: number;
  ev: number;
  lutIntensity: number;
  naturalColorCalibration: boolean;
  eisEnabled: boolean;
  eisRollRadians: number;
  sharpenAmount: number;
  pipRect: PipNormalizedRect;
}

const VERTEX_SHADER_300 = `#version 300 es
precision highp float;

const vec2 POSITIONS[4] = vec2[4](
  vec2(-1.0, -1.0),
  vec2( 1.0, -1.0),
  vec2(-1.0,  1.0),
  vec2( 1.0,  1.0)
);

const vec2 UVS[4] = vec2[4](
  vec2(0.0, 1.0),
  vec2(1.0, 1.0),
  vec2(0.0, 0.0),
  vec2(1.0, 0.0)
);

out vec2 v_uv;

void main() {
  v_uv = UVS[gl_VertexID];
  gl_Position = vec4(POSITIONS[gl_VertexID], 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_300 = `#version 300 es
precision highp float;
precision highp sampler3D;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_mainTex;
uniform sampler2D u_secTex;
uniform sampler3D u_lutTex;

uniform vec2 u_canvasSize;
uniform vec2 u_mainSize;
uniform vec2 u_secSize;

uniform int u_mode; // 0 = PiP, 1 = Split 50/50, 2 = Dual Guide, 3 = Cinema 16:9
uniform int u_hasSec;
uniform int u_singleFallback;
uniform int u_mainMirror;
uniform int u_secMirror;
uniform int u_naturalCal;

uniform float u_zoom;
uniform float u_ev;
uniform float u_lutIntensity;
uniform float u_lutSize;
uniform float u_eisRoll;
uniform float u_eisZoom;
uniform float u_sharpen;
uniform vec4 u_pipRect; // x, y, w, h in top-left UV [0..1]

vec2 computeCoverUv(vec2 uv, float targetAspect, float srcAspect, float zoomFactor, int mirrorX, float rollRad) {
  vec2 centered = uv - 0.5;

  // Apply EIS horizon counter-rotation in aspect-corrected space
  if (abs(rollRad) > 0.0005) {
    centered.x *= targetAspect;
    float c = cos(rollRad);
    float s = sin(rollRad);
    centered = mat2(c, -s, s, c) * centered;
    centered.x /= targetAspect;
  }

  vec2 scale = vec2(1.0);
  if (targetAspect > srcAspect) {
    // Target is wider than source -> crop top/bottom
    scale.y = srcAspect / targetAspect;
  } else {
    // Target is taller than source -> crop left/right
    scale.x = targetAspect / srcAspect;
  }

  vec2 mapped = centered * scale / max(1.0, zoomFactor) + 0.5;
  if (mirrorX == 1) {
    mapped.x = 1.0 - mapped.x;
  }
  return clamp(mapped, vec2(0.001), vec2(0.999));
}

vec3 sampleSharpened(sampler2D tex, vec2 uv, vec2 texSize, float amount) {
  vec3 center = texture(tex, uv).rgb;
  if (amount <= 0.001) return center;

  vec2 stepUv = 1.0 / max(texSize, vec2(640.0));
  vec3 n = texture(tex, clamp(uv + vec2(0.0, -stepUv.y), 0.001, 0.999)).rgb;
  vec3 s = texture(tex, clamp(uv + vec2(0.0,  stepUv.y), 0.001, 0.999)).rgb;
  vec3 e = texture(tex, clamp(uv + vec2( stepUv.x, 0.0), 0.001, 0.999)).rgb;
  vec3 w = texture(tex, clamp(uv + vec2(-stepUv.x, 0.0), 0.001, 0.999)).rgb;

  vec3 blur = 0.25 * (n + s + e + w);
  vec3 detail = center - blur;
  return clamp(center + detail * amount, 0.0, 1.0);
}

vec3 gradeColor(vec3 rawColor) {
  vec3 c = rawColor;

  // Nothing CMF Phone 2 Pro Natural Color Calibration (tames ISP green spike & balances skin warmth)
  if (u_naturalCal == 1) {
    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float greenExcess = max(0.0, c.g - max(c.r, c.b));
    c.g -= greenExcess * 0.14;
    c.r += greenExcess * 0.035;
    c = mix(vec3(luma), c, 0.985);
  }

  // Smooth EV exposure compensation with filmic highlight shoulder roll-off
  if (abs(u_ev) > 0.005) {
    float gain = exp2(u_ev);
    vec3 linearApprox = pow(max(c, vec3(0.0)), vec3(2.2)) * gain;
    // Soft shoulder compression above 0.82 so highlights retain texture
    linearApprox = linearApprox / (1.0 + max(vec3(0.0), linearApprox - 0.82) * 0.38);
    c = pow(clamp(linearApprox, 0.0, 1.0), vec3(1.0 / 2.2));
  }

  // Real-Time 3D .CUBE LUT Trilinear Lookup
  if (u_lutIntensity > 0.001 && u_lutSize > 1.0) {
    float scale = (u_lutSize - 1.0) / u_lutSize;
    float offset = 0.5 / u_lutSize;
    vec3 lutCoord = clamp(c, 0.0, 1.0) * scale + offset;
    vec3 graded = texture(u_lutTex, lutCoord).rgb;
    c = mix(c, graded, clamp(u_lutIntensity, 0.0, 1.0));
  }

  return clamp(c, 0.0, 1.0);
}

float roundedRectSdf(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

void main() {
  float canvasAspect = u_canvasSize.x / max(1.0, u_canvasSize.y);
  float mainAspect = u_mainSize.x / max(1.0, u_mainSize.y);
  float secAspect = u_secSize.x / max(1.0, u_secSize.y);
  float totalMainZoom = u_zoom * u_eisZoom;

  vec3 composed = vec3(0.04);

  if (u_mode == 1 && u_hasSec == 1) {
    // Split View 50/50 (Top/Bottom on portrait target, Left/Right on landscape target)
    bool isLandscapeTarget = canvasAspect > 1.05;
    if (!isLandscapeTarget) {
      if (v_uv.y < 0.5) {
        vec2 localUv = vec2(v_uv.x, v_uv.y * 2.0);
        float halfAspect = canvasAspect * 2.0;
        vec2 mUv = computeCoverUv(localUv, halfAspect, mainAspect, totalMainZoom, u_mainMirror, u_eisRoll);
        composed = sampleSharpened(u_mainTex, mUv, u_mainSize, u_sharpen);
      } else {
        vec2 localUv = vec2(v_uv.x, (v_uv.y - 0.5) * 2.0);
        float halfAspect = canvasAspect * 2.0;
        float secZoom = u_singleFallback == 1 ? max(1.8, totalMainZoom * 1.85) : u_eisZoom;
        vec2 sUv = computeCoverUv(localUv, halfAspect, secAspect, secZoom, u_secMirror, u_eisRoll * 0.5);
        composed = sampleSharpened(u_secTex, sUv, u_secSize, u_sharpen);
      }
      composed = gradeColor(composed);
      // Optical Glass Hairline Divider
      float distLine = abs(v_uv.y - 0.5) * u_canvasSize.y;
      if (distLine < 1.8) {
        composed = mix(vec3(0.92, 0.96, 1.0), composed, distLine / 1.8);
      }
    } else {
      if (v_uv.x < 0.5) {
        vec2 localUv = vec2(v_uv.x * 2.0, v_uv.y);
        float halfAspect = canvasAspect * 0.5;
        vec2 mUv = computeCoverUv(localUv, halfAspect, mainAspect, totalMainZoom, u_mainMirror, u_eisRoll);
        composed = sampleSharpened(u_mainTex, mUv, u_mainSize, u_sharpen);
      } else {
        vec2 localUv = vec2((v_uv.x - 0.5) * 2.0, v_uv.y);
        float halfAspect = canvasAspect * 0.5;
        float secZoom = u_singleFallback == 1 ? max(1.8, totalMainZoom * 1.85) : u_eisZoom;
        vec2 sUv = computeCoverUv(localUv, halfAspect, secAspect, secZoom, u_secMirror, u_eisRoll * 0.5);
        composed = sampleSharpened(u_secTex, sUv, u_secSize, u_sharpen);
      }
      composed = gradeColor(composed);
      float distLine = abs(v_uv.x - 0.5) * u_canvasSize.x;
      if (distLine < 1.8) {
        composed = mix(vec3(0.92, 0.96, 1.0), composed, distLine / 1.8);
      }
    }
  } else {
    // Base Full-Bleed Primary Feed (PiP, Dual-Guide, Cinema 16:9)
    vec2 mUv = computeCoverUv(v_uv, canvasAspect, mainAspect, totalMainZoom, u_mainMirror, u_eisRoll);
    composed = gradeColor(sampleSharpened(u_mainTex, mUv, u_mainSize, u_sharpen));

    // Overlay Secondary PiP Window in PiP Mode (baked cleanly into both 9:16 and 16:9 captures)
    if (u_mode == 0 && u_hasSec == 1) {
      vec2 pipCenterPx = (u_pipRect.xy + u_pipRect.zw * 0.5) * u_canvasSize;
      vec2 pipHalfPx = (u_pipRect.zw * 0.5) * u_canvasSize;
      vec2 fragPx = v_uv * u_canvasSize;
      float cornerR = min(pipHalfPx.x, pipHalfPx.y) * 0.24;
      float d = roundedRectSdf(fragPx - pipCenterPx, pipHalfPx, cornerR);

      // Soft ambient drop shadow around PiP frame
      if (d > 0.0 && d < 18.0) {
        float sh = exp(-d * 0.22) * 0.36;
        composed *= (1.0 - sh);
      }

      if (d <= 1.2) {
        vec2 localPipUv = clamp((v_uv - u_pipRect.xy) / max(u_pipRect.zw, vec2(0.01)), 0.0, 1.0);
        float pipAspect = (u_pipRect.z * u_canvasSize.x) / max(1.0, u_pipRect.w * u_canvasSize.y);
        float secZoom = u_singleFallback == 1 ? max(1.85, totalMainZoom * 1.9) : 1.0;
        vec2 sUv = computeCoverUv(localPipUv, pipAspect, secAspect, secZoom, u_secMirror, 0.0);
        vec3 pipColor = gradeColor(sampleSharpened(u_secTex, sUv, u_secSize, u_sharpen));

        // Specular Liquid Glass Rim Highlight along PiP edge
        float borderMix = smoothstep(-2.4, -0.4, d);
        vec3 glassBorder = mix(vec3(0.75, 0.92, 1.0), vec3(1.0, 0.85, 0.92), localPipUv.x);
        pipColor = mix(pipColor, glassBorder, borderMix * 0.72);

        float edgeAlpha = 1.0 - smoothstep(0.0, 1.2, d);
        composed = mix(composed, pipColor, edgeAlpha);
      }
    }
  }

  outColor = vec4(composed, 1.0);
}
`;

interface GlTargetPipeline {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  program: WebGLProgram;
  vao: WebGLVertexArrayObject;
  mainTex: WebGLTexture;
  secTex: WebGLTexture;
  lutTex: WebGLTexture;
  currentLutTitle: string;
  currentLutSize: number;
  uniforms: {
    mainTex: WebGLUniformLocation | null;
    secTex: WebGLUniformLocation | null;
    lutTex: WebGLUniformLocation | null;
    canvasSize: WebGLUniformLocation | null;
    mainSize: WebGLUniformLocation | null;
    secSize: WebGLUniformLocation | null;
    mode: WebGLUniformLocation | null;
    hasSec: WebGLUniformLocation | null;
    singleFallback: WebGLUniformLocation | null;
    mainMirror: WebGLUniformLocation | null;
    secMirror: WebGLUniformLocation | null;
    naturalCal: WebGLUniformLocation | null;
    zoom: WebGLUniformLocation | null;
    ev: WebGLUniformLocation | null;
    lutIntensity: WebGLUniformLocation | null;
    lutSize: WebGLUniformLocation | null;
    eisRoll: WebGLUniformLocation | null;
    eisZoom: WebGLUniformLocation | null;
    sharpen: WebGLUniformLocation | null;
    pipRect: WebGLUniformLocation | null;
  };
}

function compileShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Unable to allocate WebGL2 shader');
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(shader) || 'Unknown shader compile error';
    gl.deleteShader(shader);
    throw new Error(log);
  }
  return shader;
}

function create2DVideoTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error('Unable to create 2D video texture');
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  // Initialize with 1x1 dark pixel so texture is complete immediately before first video frame
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    1,
    1,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    new Uint8Array([10, 11, 14, 255])
  );
  return tex;
}

function createIdentityLut3DTexture(gl: WebGL2RenderingContext): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error('Unable to create 3D LUT texture');
  gl.bindTexture(gl.TEXTURE_3D, tex);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  // 2x2x2 identity 3D LUT default
  const id = new Uint8Array([
    0, 0, 0, 255, 0, 0, 0, 255, 0, 255, 255, 0,
    0, 0, 255, 255, 0, 255, 0, 255, 255, 255, 255, 255,
  ]);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, 2, 2, 2, 0, gl.RGB, gl.UNSIGNED_BYTE, id);
  return tex;
}

/**
 * Hardware-Accelerated WebGL2 Dual-Aspect (9:16 Portrait + 16:9 Landscape) 3D LUT Renderer.
 * Zero 2D canvas pixel loops, zero downscaling blur, full 60fps trilinear LUT grading.
 */
export class WebGL2LutRenderer {
  private portraitTarget: GlTargetPipeline | null = null;
  private landscapeTarget: GlTargetPipeline | null = null;
  private activeLut: Lut3DPayload | null = null;

  public initializeTargets(
    canvas9x16: HTMLCanvasElement,
    canvas16x9: HTMLCanvasElement
  ): boolean {
    this.dispose();
    this.portraitTarget = this.initSingleTarget(canvas9x16);
    this.landscapeTarget = this.initSingleTarget(canvas16x9);

    if (this.activeLut) {
      this.setLut(this.activeLut);
    }

    return Boolean(this.portraitTarget && this.landscapeTarget);
  }

  private initSingleTarget(canvas: HTMLCanvasElement): GlTargetPipeline | null {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });

    if (!gl) return null;

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERTEX_SHADER_300);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER_300);
    const program = gl.createProgram();
    if (!program) return null;

    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);

    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }

    const vao = gl.createVertexArray();
    if (!vao) return null;

    const mainTex = create2DVideoTexture(gl);
    const secTex = create2DVideoTexture(gl);
    const lutTex = createIdentityLut3DTexture(gl);

    return {
      canvas,
      gl,
      program,
      vao,
      mainTex,
      secTex,
      lutTex,
      currentLutTitle: 'identity',
      currentLutSize: 2,
      uniforms: {
        mainTex: gl.getUniformLocation(program, 'u_mainTex'),
        secTex: gl.getUniformLocation(program, 'u_secTex'),
        lutTex: gl.getUniformLocation(program, 'u_lutTex'),
        canvasSize: gl.getUniformLocation(program, 'u_canvasSize'),
        mainSize: gl.getUniformLocation(program, 'u_mainSize'),
        secSize: gl.getUniformLocation(program, 'u_secSize'),
        mode: gl.getUniformLocation(program, 'u_mode'),
        hasSec: gl.getUniformLocation(program, 'u_hasSec'),
        singleFallback: gl.getUniformLocation(program, 'u_singleFallback'),
        mainMirror: gl.getUniformLocation(program, 'u_mainMirror'),
        secMirror: gl.getUniformLocation(program, 'u_secMirror'),
        naturalCal: gl.getUniformLocation(program, 'u_naturalCal'),
        zoom: gl.getUniformLocation(program, 'u_zoom'),
        ev: gl.getUniformLocation(program, 'u_ev'),
        lutIntensity: gl.getUniformLocation(program, 'u_lutIntensity'),
        lutSize: gl.getUniformLocation(program, 'u_lutSize'),
        eisRoll: gl.getUniformLocation(program, 'u_eisRoll'),
        eisZoom: gl.getUniformLocation(program, 'u_eisZoom'),
        sharpen: gl.getUniformLocation(program, 'u_sharpen'),
        pipRect: gl.getUniformLocation(program, 'u_pipRect'),
      },
    };
  }

  public setTargetResolutions(shortEdge: number, longEdge: number): void {
    if (this.portraitTarget) {
      if (
        this.portraitTarget.canvas.width !== shortEdge ||
        this.portraitTarget.canvas.height !== longEdge
      ) {
        this.portraitTarget.canvas.width = shortEdge;
        this.portraitTarget.canvas.height = longEdge;
      }
    }
    if (this.landscapeTarget) {
      if (
        this.landscapeTarget.canvas.width !== longEdge ||
        this.landscapeTarget.canvas.height !== shortEdge
      ) {
        this.landscapeTarget.canvas.width = longEdge;
        this.landscapeTarget.canvas.height = shortEdge;
      }
    }
  }

  public setLut(lut: Lut3DPayload): void {
    this.activeLut = lut;
    this.uploadLutToPipeline(this.portraitTarget, lut);
    this.uploadLutToPipeline(this.landscapeTarget, lut);
  }

  private uploadLutToPipeline(target: GlTargetPipeline | null, lut: Lut3DPayload): void {
    if (!target) return;
    const { gl } = target;
    gl.bindTexture(gl.TEXTURE_3D, target.lutTex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage3D(
      gl.TEXTURE_3D,
      0,
      gl.RGB8,
      lut.size,
      lut.size,
      lut.size,
      0,
      gl.RGB,
      gl.UNSIGNED_BYTE,
      lut.data
    );
    target.currentLutTitle = lut.title;
    target.currentLutSize = lut.size;
  }

  public renderFrame(
    primaryVideo: HTMLVideoElement | null,
    secondaryVideo: HTMLVideoElement | null,
    uniforms: RenderFrameUniforms,
    renderBothTargets: boolean
  ): void {
    const mainVid = uniforms.swapped && secondaryVideo ? secondaryVideo : primaryVideo;
    const secVid = uniforms.swapped
      ? primaryVideo
      : uniforms.singleSensorFallback
      ? primaryVideo
      : secondaryVideo;

    const mainMirror = uniforms.swapped ? uniforms.secMirrored : uniforms.mainMirrored;
    const secMirror = uniforms.swapped
      ? uniforms.mainMirrored
      : uniforms.singleSensorFallback
      ? uniforms.mainMirrored
      : uniforms.secMirrored;

    const renderPortrait =
      renderBothTargets || uniforms.layoutMode !== 'cinema-16x9';
    const renderLandscape =
      renderBothTargets || uniforms.layoutMode === 'cinema-16x9';

    if (renderPortrait && this.portraitTarget) {
      this.drawTarget(this.portraitTarget, mainVid, secVid, uniforms, mainMirror, secMirror, false);
    }
    if (renderLandscape && this.landscapeTarget) {
      this.drawTarget(this.landscapeTarget, mainVid, secVid, uniforms, mainMirror, secMirror, true);
    }
  }

  private drawTarget(
    target: GlTargetPipeline,
    mainVid: HTMLVideoElement | null,
    secVid: HTMLVideoElement | null,
    uniforms: RenderFrameUniforms,
    mainMirror: boolean,
    secMirror: boolean,
    isLandscapeTarget: boolean
  ): void {
    const { gl, program, vao, uniforms: u } = target;
    const width = target.canvas.width;
    const height = target.canvas.height;

    gl.viewport(0, 0, width, height);
    gl.useProgram(program);
    gl.bindVertexArray(vao);

    let mainW = 1080;
    let mainH = 1920;
    if (mainVid && mainVid.readyState >= 2 && mainVid.videoWidth > 0) {
      mainW = mainVid.videoWidth;
      mainH = mainVid.videoHeight;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, target.mainTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, mainVid);
    } else {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, target.mainTex);
    }

    let hasSec = 0;
    let secW = mainW;
    let secH = mainH;
    if (secVid && secVid.readyState >= 2 && secVid.videoWidth > 0) {
      hasSec = 1;
      secW = secVid.videoWidth;
      secH = secVid.videoHeight;
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, target.secTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, secVid);
    } else {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, target.secTex);
    }

    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_3D, target.lutTex);

    const modeInt =
      uniforms.layoutMode === 'pip'
        ? 0
        : uniforms.layoutMode === 'split'
        ? 1
        : uniforms.layoutMode === 'dual-guide'
        ? 2
        : 3;

    // Adapt PiP normalized box cleanly when rendering onto 16:9 widescreen canvas
    const pipRect = isLandscapeTarget
      ? {
          x: Math.min(0.74, Math.max(0.04, uniforms.pipRect.x)),
          y: Math.min(0.62, Math.max(0.06, uniforms.pipRect.y)),
          w: 0.22,
          h: 0.34,
        }
      : uniforms.pipRect;

    gl.uniform1i(u.mainTex, 0);
    gl.uniform1i(u.secTex, 1);
    gl.uniform1i(u.lutTex, 2);
    gl.uniform2f(u.canvasSize, width, height);
    gl.uniform2f(u.mainSize, mainW, mainH);
    gl.uniform2f(u.secSize, secW, secH);
    gl.uniform1i(u.mode, modeInt);
    gl.uniform1i(u.hasSec, hasSec);
    gl.uniform1i(u.singleFallback, uniforms.singleSensorFallback ? 1 : 0);
    gl.uniform1i(u.mainMirror, mainMirror ? 1 : 0);
    gl.uniform1i(u.secMirror, secMirror ? 1 : 0);
    gl.uniform1i(u.naturalCal, uniforms.naturalColorCalibration ? 1 : 0);
    gl.uniform1f(u.zoom, uniforms.shaderZoom);
    gl.uniform1f(u.ev, uniforms.ev);
    gl.uniform1f(u.lutIntensity, uniforms.lutIntensity);
    gl.uniform1f(u.lutSize, target.currentLutSize);
    gl.uniform1f(u.eisRoll, uniforms.eisEnabled ? uniforms.eisRollRadians : 0.0);
    gl.uniform1f(u.eisZoom, uniforms.eisEnabled ? 1.055 : 1.0);
    gl.uniform1f(u.sharpen, uniforms.sharpenAmount);
    gl.uniform4f(u.pipRect, pipRect.x, pipRect.y, pipRect.w, pipRect.h);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  public dispose(): void {
    for (const t of [this.portraitTarget, this.landscapeTarget]) {
      if (!t) continue;
      try {
        t.gl.deleteTexture(t.mainTex);
        t.gl.deleteTexture(t.secTex);
        t.gl.deleteTexture(t.lutTex);
        t.gl.deleteVertexArray(t.vao);
        t.gl.deleteProgram(t.program);
      } catch {
        // Safe cleanup
      }
    }
    this.portraitTarget = null;
    this.landscapeTarget = null;
  }
}
