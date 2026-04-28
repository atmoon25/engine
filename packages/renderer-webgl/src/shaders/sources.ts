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
  // Squish the quad on the y axis by aspect BEFORE rotating so the elliptical
  // major axis follows a_rotation. v_uv keeps the original (-1..1) corner so
  // the fragment shader can evaluate the radial falloff as a circle in
  // normalized-local space — the geometry does the ellipse work.
  vec2 shaped = vec2(a_corner.x, a_corner.y * a_aspect);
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
// u_textureKind enum: 0 none, 1 grain, 2 weave, 3 dots, 4 sampler (asset)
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

// Doc-space pattern pitch for rolling mode. Lower = bigger pattern per tile,
// so u_textureScale behaves consistently with the other mapping modes
// (higher = more repeats per tile).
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

// Produces the pattern-space UV used by every texture kind. The caller
// passes kindMult — how many pattern cycles fit across a reference stamp
// width. Mapping modes match the CPU PaintSource coverage path:
//   per-stamp        — uv = stamp-local (0..1) × scale × kindMult. Every
//                      stamp restarts the pattern at its local corner.
//   per-stroke       — uv = (docPos + per-stroke phase) × scale × kindMult
//                      / ROLLING_PITCH_PX. Each stroke samples the same
//                      canvas-fixed pattern as document/rolling, just
//                      offset by a stable per-stroke phase derived from
//                      v_texStrokeSeed so adjacent strokes land on
//                      different parts of the pattern.
//   rolling/document — uv = docPos × scale × kindMult / ROLLING_PITCH_PX.
//                      The pattern is stationary on the canvas; stamps
//                      reveal a window onto it.
vec2 patternUv(float kindMult) {
  float scale = max(u_textureScale, 0.01);
  if (u_textureMapping == 2) {
    return v_docPos * scale * kindMult / ROLLING_PITCH_PX;
  }
  if (u_textureMapping == 1) {
    vec2 phase = vec2(fract(v_texStrokeSeed * 7.13),
                      fract(v_texStrokeSeed * 3.77)) * ROLLING_PITCH_PX;
    return (v_docPos + phase) * scale * kindMult / ROLLING_PITCH_PX;
  }
  vec2 base = v_uv * 0.5 + 0.5;
  return base * scale * kindMult;
}

float grainAlpha() {
  vec2 p = patternUv(128.0);
  return pow(hash12(floor(p)), 1.4);
}

float weaveAlpha() {
  vec2 p = patternUv(8.0);
  float w = sin(p.x * 3.14159) * sin(p.y * 3.14159);
  return smoothstep(-0.3, 0.4, w);
}

float dotsAlpha() {
  vec2 p = patternUv(6.0);
  vec2 cell = fract(p) - 0.5;
  return 1.0 - smoothstep(0.2, 0.38, length(cell));
}

float samplerAlpha() {
  vec2 p = patternUv(1.0);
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

  if (u_textureKind == 1) {
    alpha *= grainAlpha();
  } else if (u_textureKind == 2) {
    alpha *= weaveAlpha();
  } else if (u_textureKind == 3) {
    alpha *= dotsAlpha();
  } else if (u_textureKind == 4) {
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
