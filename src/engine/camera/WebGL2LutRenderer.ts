export type DualViewMode = 'unified' | 'pip' | 'split';
export type CameraAspectRatio = '9:16' | '3:4' | '1:1' | '4:3' | '16:9';
export type SingleAspectMode = CameraAspectRatio;

export interface Lut3DPayload {
  title: string;
  size: number;
  data: Uint8Array;
}

export function getAspectDimensions(
  aspect: CameraAspectRatio,
  baseShortEdge = 1080
): { width: number; height: number; cssRatio: string; numericRatio: number } {
  const s = Math.round(baseShortEdge / 2) * 2;
  switch (aspect) {
    case '9:16':
      return {
        width: s,
        height: Math.round(((s * 16) / 9) / 2) * 2,
        cssRatio: '9 / 16',
        numericRatio: 9 / 16,
      };
    case '3:4':
      return {
        width: s,
        height: Math.round(((s * 4) / 3) / 2) * 2,
        cssRatio: '3 / 4',
        numericRatio: 3 / 4,
      };
    case '1:1':
      return {
        width: s,
        height: s,
        cssRatio: '1 / 1',
        numericRatio: 1,
      };
    case '4:3':
      return {
        width: Math.round(((s * 4) / 3) / 2) * 2,
        height: s,
        cssRatio: '4 / 3',
        numericRatio: 4 / 3,
      };
    case '16:9':
    default:
      return {
        width: Math.round(((s * 16) / 9) / 2) * 2,
        height: s,
        cssRatio: '16 / 9',
        numericRatio: 16 / 9,
      };
  }
}

const VERTEX_SHADER_300 = `#version 300 es
precision highp float;

const vec2 POS[4] = vec2[4](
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
  gl_Position = vec4(POS[gl_VertexID], 0.0, 1.0);
}
`;

const FRAGMENT_SHADER_300 = `#version 300 es
precision highp float;
precision highp sampler3D;

in vec2 v_uv;
out vec4 outColor;

uniform sampler2D u_tex;
uniform sampler3D u_lut;

uniform vec2 u_canvasSize;
uniform vec2 u_srcSize;
uniform float u_zoom;
uniform float u_ev;
uniform float u_lutIntensity;
uniform float u_lutSize;
uniform int u_mirror;
uniform int u_naturalCal;
uniform int u_hdr;

void main() {
  float targetAspect = u_canvasSize.x / max(1.0, u_canvasSize.y);
  float srcAspect = u_srcSize.x / max(1.0, u_srcSize.y);

  vec2 scale = vec2(1.0);
  if (targetAspect > srcAspect) {
    scale.y = srcAspect / targetAspect;
  } else {
    scale.x = targetAspect / srcAspect;
  }

  vec2 uv = (v_uv - 0.5) * scale / max(1.0, u_zoom) + 0.5;
  if (u_mirror == 1) {
    uv.x = 1.0 - uv.x;
  }
  uv = clamp(uv, vec2(0.001), vec2(0.999));

  vec3 c = texture(u_tex, uv).rgb;

  // Natural anti-green calibration for mobile ISPs
  if (u_naturalCal == 1) {
    float gExcess = max(0.0, c.g - max(c.r, c.b));
    c.g -= gExcess * 0.12;
    c.r += gExcess * 0.03;
  }

  // Real-Time HDR Dynamic Range Expansion (shadow recovery + highlight roll-off)
  if (u_hdr == 1) {
    float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    float shadowLift = (1.0 - smoothstep(0.0, 0.45, luma)) * 0.075;
    float hiCompress = smoothstep(0.68, 1.0, luma) * 0.085;
    c = clamp(c + shadowLift - hiCompress, 0.0, 1.0);
    float newLuma = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(newLuma), c, 1.06);
  }

  // EV exposure compensation with soft highlight shoulder roll-off
  if (abs(u_ev) > 0.005) {
    float gain = exp2(u_ev);
    vec3 lin = pow(max(c, vec3(0.0)), vec3(2.2)) * gain;
    lin = lin / (1.0 + max(vec3(0.0), lin - 0.82) * 0.35);
    c = pow(clamp(lin, 0.0, 1.0), vec3(1.0 / 2.2));
  }

  // Hardware trilinear 3D LUT lookup
  if (u_lutIntensity > 0.001 && u_lutSize > 1.0) {
    float s = (u_lutSize - 1.0) / u_lutSize;
    float o = 0.5 / u_lutSize;
    vec3 graded = texture(u_lut, clamp(c, 0.0, 1.0) * s + o).rgb;
    c = mix(c, graded, u_lutIntensity);
  }

  outColor = vec4(clamp(c, 0.0, 1.0), 1.0);
}
`;

interface GlPipeline {
  canvas: HTMLCanvasElement;
  gl: WebGL2RenderingContext;
  program: WebGLProgram;
  vao: WebGLVertexArrayObject;
  videoTex: WebGLTexture;
  lutTex: WebGLTexture;
  lutSize: number;
  texAllocW: number;
  texAllocH: number;
  uTex: WebGLUniformLocation | null;
  uLut: WebGLUniformLocation | null;
  uCanvasSize: WebGLUniformLocation | null;
  uSrcSize: WebGLUniformLocation | null;
  uZoom: WebGLUniformLocation | null;
  uEv: WebGLUniformLocation | null;
  uLutIntensity: WebGLUniformLocation | null;
  uLutSize: WebGLUniformLocation | null;
  uMirror: WebGLUniformLocation | null;
  uNaturalCal: WebGLUniformLocation | null;
  uHdr: WebGLUniformLocation | null;
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error('Failed to create shader');
  gl.shaderSource(shader, src);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const info = gl.getShaderInfoLog(shader) || 'Shader compile error';
    gl.deleteShader(shader);
    throw new Error(info);
  }
  return shader;
}

function createVideoTex(gl: WebGL2RenderingContext): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error('Failed to create video texture');
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    1,
    1,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    new Uint8Array([8, 8, 10, 255])
  );
  return tex;
}

function createIdentityLutTex(gl: WebGL2RenderingContext): WebGLTexture {
  const tex = gl.createTexture();
  if (!tex) throw new Error('Failed to create 3D LUT texture');
  gl.bindTexture(gl.TEXTURE_3D, tex);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_WRAP_R, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

  const identity = new Uint8Array([
    0, 0, 0, 255, 0, 0, 0, 255, 0, 255, 255, 0,
    0, 0, 255, 255, 0, 255, 0, 255, 255, 255, 255, 255,
  ]);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGB8, 2, 2, 2, 0, gl.RGB, gl.UNSIGNED_BYTE, identity);
  return tex;
}

/**
 * Zero-allocation WebGL2 dual-target GPU renderer.
 * Supports independent aspect ratios & independent zoom per view, HDR tone-mapping,
 * and texSubImage2D reuse for zero-lag 4K 30fps & 1080p 60fps performance.
 */
export class WebGL2LutRenderer {
  private primary: GlPipeline | null = null;
  private secondary: GlPipeline | null = null;
  private activeLut: Lut3DPayload | null = null;

  public initializeTargets(
    primaryCanvas: HTMLCanvasElement,
    secondaryCanvas: HTMLCanvasElement
  ): boolean {
    this.dispose();
    this.primary = this.createPipeline(primaryCanvas);
    this.secondary = this.createPipeline(secondaryCanvas);
    if (this.activeLut) {
      this.setLut(this.activeLut);
    }
    return Boolean(this.primary && this.secondary);
  }

  private createPipeline(canvas: HTMLCanvasElement): GlPipeline | null {
    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: false,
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

    const videoTex = createVideoTex(gl);
    const lutTex = createIdentityLutTex(gl);

    return {
      canvas,
      gl,
      program,
      vao,
      videoTex,
      lutTex,
      lutSize: 2,
      texAllocW: 1,
      texAllocH: 1,
      uTex: gl.getUniformLocation(program, 'u_tex'),
      uLut: gl.getUniformLocation(program, 'u_lut'),
      uCanvasSize: gl.getUniformLocation(program, 'u_canvasSize'),
      uSrcSize: gl.getUniformLocation(program, 'u_srcSize'),
      uZoom: gl.getUniformLocation(program, 'u_zoom'),
      uEv: gl.getUniformLocation(program, 'u_ev'),
      uLutIntensity: gl.getUniformLocation(program, 'u_lutIntensity'),
      uLutSize: gl.getUniformLocation(program, 'u_lutSize'),
      uMirror: gl.getUniformLocation(program, 'u_mirror'),
      uNaturalCal: gl.getUniformLocation(program, 'u_naturalCal'),
      uHdr: gl.getUniformLocation(program, 'u_hdr'),
    };
  }

  public configureTargetAspects(
    primaryAspect: CameraAspectRatio,
    secondaryAspect: CameraAspectRatio,
    primaryShortEdge = 1080,
    secondaryShortEdge = 1080
  ): void {
    if (this.primary) {
      const pDim = getAspectDimensions(primaryAspect, primaryShortEdge);
      if (this.primary.canvas.width !== pDim.width || this.primary.canvas.height !== pDim.height) {
        this.primary.canvas.width = pDim.width;
        this.primary.canvas.height = pDim.height;
      }
    }
    if (this.secondary) {
      const sDim = getAspectDimensions(secondaryAspect, secondaryShortEdge);
      if (
        this.secondary.canvas.width !== sDim.width ||
        this.secondary.canvas.height !== sDim.height
      ) {
        this.secondary.canvas.width = sDim.width;
        this.secondary.canvas.height = sDim.height;
      }
    }
  }

  public setLut(lut: Lut3DPayload): void {
    this.activeLut = lut;
    this.uploadLut(this.primary, lut);
    this.uploadLut(this.secondary, lut);
  }

  private uploadLut(target: GlPipeline | null, lut: Lut3DPayload): void {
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
    target.lutSize = lut.size;
  }

  public drawTargets(
    video: HTMLVideoElement,
    drawPrimary: boolean,
    drawSecondary: boolean,
    primaryZoom: number,
    secondaryZoom: number,
    ev: number,
    lutIntensity: number,
    mirror: boolean,
    naturalCal: boolean,
    hdr: boolean
  ): void {
    if (video.readyState < 2 || video.videoWidth === 0) return;
    if (drawPrimary && this.primary) {
      this.drawSingle(this.primary, video, primaryZoom, ev, lutIntensity, mirror, naturalCal, hdr);
    }
    if (drawSecondary && this.secondary) {
      this.drawSingle(
        this.secondary,
        video,
        secondaryZoom,
        ev,
        lutIntensity,
        mirror,
        naturalCal,
        hdr
      );
    }
  }

  private drawSingle(
    target: GlPipeline,
    video: HTMLVideoElement,
    zoom: number,
    ev: number,
    lutIntensity: number,
    mirror: boolean,
    naturalCal: boolean,
    hdr: boolean
  ): void {
    const { gl, program, vao } = target;
    const w = target.canvas.width;
    const h = target.canvas.height;
    const vw = video.videoWidth;
    const vh = video.videoHeight;

    gl.viewport(0, 0, w, h);
    gl.useProgram(program);
    gl.bindVertexArray(vao);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, target.videoTex);
    if (target.texAllocW !== vw || target.texAllocH !== vh) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, video);
      target.texAllocW = vw;
      target.texAllocH = vh;
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, video);
    }

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_3D, target.lutTex);

    gl.uniform1i(target.uTex, 0);
    gl.uniform1i(target.uLut, 1);
    gl.uniform2f(target.uCanvasSize, w, h);
    gl.uniform2f(target.uSrcSize, vw, vh);
    gl.uniform1f(target.uZoom, zoom);
    gl.uniform1f(target.uEv, ev);
    gl.uniform1f(target.uLutIntensity, lutIntensity);
    gl.uniform1f(target.uLutSize, target.lutSize);
    gl.uniform1i(target.uMirror, mirror ? 1 : 0);
    gl.uniform1i(target.uNaturalCal, naturalCal ? 1 : 0);
    gl.uniform1i(target.uHdr, hdr ? 1 : 0);

    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    gl.bindVertexArray(null);
  }

  public dispose(): void {
    for (const t of [this.primary, this.secondary]) {
      if (!t) continue;
      try {
        t.gl.deleteTexture(t.videoTex);
        t.gl.deleteTexture(t.lutTex);
        t.gl.deleteVertexArray(t.vao);
        t.gl.deleteProgram(t.program);
      } catch {
        // Ignore context-loss cleanup errors
      }
    }
    this.primary = null;
    this.secondary = null;
  }
}
