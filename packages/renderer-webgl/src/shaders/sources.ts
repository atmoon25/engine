export const STAMP_VERT = /* glsl */`#version 300 es
precision highp float;

in vec2 a_corner;
in vec2 a_position;
in float a_size;
in float a_rotation;
in float a_aspect;
in float a_texStrokeSeed;
in vec4 a_color;

uniform vec2 u_documentSize;

out vec2 v_uv;
out vec2 v_docPos;
out float v_texStrokeSeed;
out vec4 v_color;

void main() {
  float radius = a_size * 0.5;
  // aspectRatio follows the engine convention: width / height. Values below
  // 1 are tall/narrow; values above 1 are wide/flat. Shape the quad before
  // rotating so the elliptical major axis follows a_rotation.
  vec2 shaped = vec2(a_corner.x, a_corner.y / max(a_aspect, 0.0001));
  float c = cos(a_rotation);
  float s = sin(a_rotation);
  vec2 rotated = vec2(shaped.x * c - shaped.y * s,
                      shaped.x * s + shaped.y * c) * radius;
  vec2 doc = a_position + rotated;
  vec2 ndc = (doc / u_documentSize) * 2.0 - 1.0;
  ndc.y = -ndc.y;
  gl_Position = vec4(ndc, 0.0, 1.0);
  v_uv = a_corner;
  v_docPos = doc;
  v_texStrokeSeed = a_texStrokeSeed;
  v_color = a_color;
}
`

export const STAMP_FRAG = /* glsl */`#version 300 es
precision highp float;

in vec2 v_uv;
in vec2 v_docPos;
in float v_texStrokeSeed;
in vec4 v_color;

// u_shapeKind enum: 0 soft-circle (default), 1 circle (hard), 2 rectangle,
// 3 ring, 4 custom (asset path — Phase 4; falls back to soft-circle for now).
uniform int u_shapeKind;
// u_textureKind enum: 0 none, 1 grain, 2 paper-grain, 3 chalk,
// 4 crayon, 5 weave, 6 canvas, 7 dots, 8 speckle, 9 sponge, 10 hatch,
// 11 crosshatch, 12 sampler (asset)
uniform int u_textureKind;
// u_textureMapping enum: 0 per-stamp (default), 1 per-stroke, 2 rolling.
// Decides how per-fragment UVs are sourced for texture sampling.
uniform int u_textureMapping;
uniform float u_hardness;
uniform float u_textureScale;
uniform sampler2D u_texture;
// Shape asset sampler (TEXTURE1) — sampled when u_shapeKind == 4 so users
// can provide a PNG whose alpha defines the stamp silhouette.
uniform sampler2D u_shapeAsset;
// 0 when no shape asset is bound / available; 1 when u_shapeAsset is ready
// to sample. The kind-4 branch falls back to soft-circle when this is 0
// so a missing asset never leaves stamps invisible.
uniform int u_shapeAssetReady;

// Doc-space pattern pitch for rolling mode. u_textureScale is a material
// scale: larger values create larger/coarser features, smaller values create
// tighter/finer repeats.
const float ROLLING_PITCH_PX = 64.0;

out vec4 fragColor;

// ---- Procedural texture helpers --------------------------------------------
// Hash and procedural patterns are deterministic per-UV so repeated renders
// produce identical output (important for screenshot-based visual tests).

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Produces the pattern-space UV used by every texture kind. Mapping modes
// match the CPU PaintSource coverage path:
//   per-stamp        — stamp-local, centered on the dab, one texture cycle
//                      across the footprint at scale=1. Every stamp restarts
//                      the pattern.
//   per-stroke       — document-space pattern offset by a stable per-stroke
//                      phase derived from v_texStrokeSeed.
//   rolling/document — document-space pattern fixed to the canvas.
vec2 patternUv() {
  float scale = max(u_textureScale, 0.01);
  if (u_textureMapping == 2) {
    return v_docPos / (ROLLING_PITCH_PX * scale);
  }
  if (u_textureMapping == 1) {
    vec2 phase = vec2(fract(v_texStrokeSeed * 7.13),
                      fract(v_texStrokeSeed * 3.77)) * ROLLING_PITCH_PX;
    return (v_docPos + phase) / (ROLLING_PITCH_PX * scale);
  }
  return (v_uv * 0.5) / scale + 0.5;
}

float valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = smoothstep(vec2(0.0), vec2(1.0), fract(p));
  float a = hash12(i + vec2(0.0, 0.0));
  float b = hash12(i + vec2(1.0, 0.0));
  float c = hash12(i + vec2(0.0, 1.0));
  float d = hash12(i + vec2(1.0, 1.0));
  float ab = mix(a, b, f.x);
  float cd = mix(c, d, f.x);
  return mix(ab, cd, f.y);
}

float fbm2(vec2 p) {
  float a = valueNoise(p);
  float b = valueNoise(vec2(p.x * 2.07 + 11.3, p.y * 2.07 - 7.1));
  return a * 0.6 + b * 0.4;
}

float proceduralTextureAlpha(int kind, vec2 uv) {
  if (kind == 1) {
    float coarse = fbm2(uv * 0.85);
    float fine = fbm2(vec2(uv.x * 4.0 + 17.1, uv.y * 4.0 - 9.3));
    float n = coarse * 0.65 + fine * 0.35;
    float base = 0.02 + 0.98 * smoothstep(0.28, 0.78, n);
    float tooth = hash12(floor(uv * 6.0));
    float dropout = tooth < 0.42 ? 0.04 + tooth * 0.35 : 1.0;
    return clamp(base * dropout, 0.0, 1.0);
  }
  if (kind == 2) {
    float n = fbm2(uv * 7.0);
    return clamp(0.55 + 0.45 * (n - 0.5) * 2.0, 0.0, 1.0);
  }
  if (kind == 3) {
    float slow = fbm2(uv * 2.0);
    float fast = valueNoise(uv * 9.0);
    float mass = slow * 0.7 + fast * 0.3;
    return smoothstep(0.28, 0.55, mass);
  }
  if (kind == 4) {
    float streaks = 0.5 + 0.5 * cos(uv.x * 3.14159265 * 6.0);
    float grain = valueNoise(vec2(uv.x * 3.0, uv.y * 18.0));
    return clamp(0.3 + 0.7 * streaks * (0.65 + 0.35 * grain), 0.0, 1.0);
  }
  if (kind == 5) {
    const float TWO_PI = 6.2831853;
    float thx = pow(0.5 + 0.5 * cos(uv.x * TWO_PI), 1.4);
    float thy = pow(0.5 + 0.5 * cos(uv.y * TWO_PI), 1.4);
    float ix = floor(uv.x);
    float iy = floor(uv.y);
    bool horizontalOnTop = mod(ix + iy, 2.0) < 0.5;
    float top = horizontalOnTop ? thx : thy;
    float bottom = horizontalOnTop ? thy : thx;
    float woven = top * 0.95 + bottom * 0.45 * (1.0 - top * 0.85);
    return clamp(0.12 + 0.88 * woven, 0.0, 1.0);
  }
  if (kind == 6) {
    float fx = abs(fract(uv.x * 4.0) - 0.5);
    float fy = abs(fract(uv.y * 4.0) - 0.5);
    float gx = smoothstep(0.08, 0.22, fx);
    float gy = smoothstep(0.08, 0.22, fy);
    float diag = 0.5 + 0.5 * cos((uv.x + uv.y) * 3.14159265 * 4.0);
    float tooth = gx * (0.65 + 0.35 * gy) * 0.85 + diag * 0.15;
    return clamp(0.18 + 0.82 * tooth, 0.0, 1.0);
  }
  if (kind == 7) {
    vec2 w = fract(uv) - 0.5;
    return 1.0 - smoothstep(0.30, 0.45, length(w));
  }
  if (kind == 8) {
    vec2 ic = floor(uv * 24.0);
    float h = hash12(ic);
    if (h > 0.3) return 1.0;
    return smoothstep(0.0, 0.3, h) * 0.6;
  }
  if (kind == 9) {
    float n = valueNoise(uv * 1.6);
    return smoothstep(0.30, 0.75, n);
  }
  if (kind == 10) {
    float phase = uv.x + uv.y * 0.6;
    float f = fract(phase);
    float dist = abs(f - 0.5);
    float line = smoothstep(0.20, 0.42, dist);
    return clamp(0.25 + 0.75 * line, 0.0, 1.0);
  }
  if (kind == 11) {
    float aPhase = uv.x + uv.y * 0.6;
    float bPhase = uv.x - uv.y * 0.6;
    float da = abs(fract(aPhase) - 0.5);
    float db = abs(fract(bPhase) - 0.5);
    float lineA = smoothstep(0.20, 0.42, da);
    float lineB = smoothstep(0.20, 0.42, db);
    return clamp(0.18 + 0.82 * lineA * lineB, 0.0, 1.0);
  }
  return 1.0;
}

float samplerAlpha() {
  vec2 p = patternUv();
  return texture(u_texture, fract(p)).a;
}

void main() {
  // For custom (asset) shapes the asset's alpha channel IS the silhouette,
  // so we don't compute a distance-based edge — just sample the texture at
  // the local UV. Kept before the edgeDistance computation so we short-
  // circuit discarding (asset pixels outside the alpha mask are discarded
  // via a near-zero threshold instead).
  float inner = clamp(u_hardness, 0.0, 1.0);
  float alpha;
  if (u_shapeKind == 4 && u_shapeAssetReady == 1) {
    // v_uv is (-1..1); map to (0..1) for texture sampling. The asset's
    // alpha is the mask — hardness-driven falloff and any inside/outside
    // discard responsibility both live in the asset's own pixels.
    vec2 uv = v_uv * 0.5 + 0.5;
    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) discard;
    alpha = texture(u_shapeAsset, uv).a;
    if (alpha <= 0.001) discard;
  } else {
    // Procedural shape silhouettes. edgeDistance normalises (center=0,
    // shape boundary=1) so hardness and falloff math are shape-agnostic.
    float edgeDistance;
    if (u_shapeKind == 2) {
      // Rectangle: Chebyshev distance — quad corners stay inside the shape.
      vec2 ab = abs(v_uv);
      edgeDistance = max(ab.x, ab.y);
    } else {
      // soft-circle, circle, ring, or custom-with-missing-asset: Euclidean.
      edgeDistance = length(v_uv);
    }
    if (edgeDistance > 1.0) discard;

    if (u_shapeKind == 1) {
      // Circle (hard edge) — ignore hardness for the silhouette.
      alpha = 1.0;
    } else if (u_shapeKind == 3) {
      // Ring: visible annulus from r=hardness to r=1 with softened edges.
      alpha = smoothstep(inner - 0.05, inner + 0.05, edgeDistance)
            - smoothstep(0.95, 1.0, edgeDistance);
    } else {
      // soft-circle (default), rectangle, custom-missing-asset:
      // hardness drives the fall-off from solid interior to boundary.
      alpha = 1.0 - smoothstep(inner, 1.0, edgeDistance);
    }
  }

  if (u_textureKind >= 1 && u_textureKind <= 11) {
    alpha *= proceduralTextureAlpha(u_textureKind, patternUv());
  } else if (u_textureKind == 12) {
    alpha *= samplerAlpha();
  }

  fragColor = vec4(v_color.rgb, v_color.a * alpha);
}
`

export const COMPOSITE_VERT = /* glsl */`#version 300 es
precision highp float;
in vec2 a_corner;
out vec2 v_uv;
void main() {
  v_uv = a_corner * 0.5 + 0.5;
  gl_Position = vec4(a_corner, 0.0, 1.0);
}
`

export const COMPOSITE_FRAG = /* glsl */`#version 300 es
precision highp float;

in vec2 v_uv;
uniform sampler2D u_source;
uniform sampler2D u_mask;
uniform float u_strokeOpacity;
uniform int u_useMask;

out vec4 fragColor;

void main() {
  vec4 src = texture(u_source, v_uv);
  // Engine-native raster constraint, applied at composite time. The
  // mask texture is uploaded in FBO orientation (matching u_source)
  // so v_uv samples both surfaces 1:1. NEAREST sampling on the mask
  // keeps the boundary crisp — no gray feather at the cut.
  float maskAmt = u_useMask == 1 ? texture(u_mask, v_uv).a : 1.0;
  // Source pixels are premultiplied (rgb already scaled by alpha).
  // Multiplying both rgb and alpha by maskAmt preserves the premul
  // invariant: a pixel fully blocked by the mask becomes (0,0,0,0)
  // and contributes nothing to the destination under any blend mode.
  fragColor = vec4(src.rgb * maskAmt, src.a * u_strokeOpacity * maskAmt);
}
`

export const PRESENT_VERT = /* glsl */`#version 300 es
precision highp float;

in vec2 a_corner;

uniform vec2 u_documentSize;
uniform vec2 u_viewportSize;
uniform mat3 u_docToViewport;

out vec2 v_uv;

void main() {
  vec2 docPx = (a_corner * 0.5 + 0.5) * u_documentSize;
  vec3 vp = u_docToViewport * vec3(docPx, 1.0);
  vec2 ndc = (vp.xy / u_viewportSize) * 2.0 - 1.0;
  ndc.y = -ndc.y;
  // Layer/active textures store doc-top at high v (the stamp shader emits
  // stamps with ndc.y flipped). Un-flip v here so the presented image
  // matches doc orientation.
  v_uv = vec2(a_corner.x * 0.5 + 0.5, -a_corner.y * 0.5 + 0.5);
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`

export const PRESENT_FRAG = /* glsl */`#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_source;
uniform float u_layerOpacity;

out vec4 fragColor;

void main() {
  vec4 src = texture(u_source, v_uv);
  fragColor = vec4(src.rgb, src.a * u_layerOpacity);
}
`

export const SUBSTRATE_VERT = /* glsl */`#version 300 es
precision highp float;

in vec2 a_corner;     // -1..1 quad

uniform vec2 u_documentSize;
uniform vec2 u_viewportSize;
uniform mat3 u_docToViewport;

out vec2 v_uv;
out vec2 v_docCoord;

void main() {
  vec2 docPx = (a_corner * 0.5 + 0.5) * u_documentSize;
  vec3 vp = u_docToViewport * vec3(docPx, 1.0);
  vec2 ndc = (vp.xy / u_viewportSize) * 2.0 - 1.0;
  ndc.y = -ndc.y;
  v_uv = a_corner * 0.5 + 0.5;
  // Pass document-space position so the fragment shader can sample the
  // substrate texture in document coordinates. This ensures the paper
  // grain is fixed to the document, not the viewport — panning/zooming
  // does not make the substrate swim.
  v_docCoord = docPx;
  gl_Position = vec4(ndc, 0.0, 1.0);
}
`

export const SUBSTRATE_FRAG = /* glsl */`#version 300 es
precision highp float;

in vec2 v_uv;
in vec2 v_docCoord;

uniform sampler2D u_surfaceTexture;
uniform float u_heightStrength;
uniform vec3 u_baseColor;
uniform vec2 u_documentSize;

out vec4 fragColor;

void main() {
  // Sample substrate texture in document coordinates so paper grain is
  // fixed to the document, not the viewport. Wrap with fract() for
  // seamless tiling — no swimming on zoom/pan.
  vec2 docUV = fract(v_docCoord / u_documentSize);
  float heightSample = texture(u_surfaceTexture, docUV).r;
  vec3 color = u_baseColor * (1.0 + u_heightStrength * (heightSample - 0.5));
  fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
`
