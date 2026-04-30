/**
 * Wet-paint simulation shader sources. Phase 1 covers two programs:
 *
 *   1. `WET_DEPOSIT` — instanced stamp deposit into pigmentA (RGBA16F). Accumulates
 *      per-pixel (c·K_r, c·K_g, c·K_b, c), where K is the stamp pigment's
 *      Kubelka–Munk absorption coefficient and c is the coverage×alpha×flow
 *      contribution. Additive blending so overlapping stamps sum pigment mass.
 *
 *   2. `KM_COMPOSITE` — fullscreen pass reading pigmentA + the layer's dry
 *      substrate (RGBA8, linearized on sample). Reconstructs K_eff = rgb/a,
 *      solves the two-layer K-M substrate equation, and writes the visible
 *      display RGBA that `presentScene` blits instead of the raw layer texture.
 *
 * Later phases will extend deposits with water/paper modulation (Phase 2) and
 * add advect/diffuse/capillary/evaporate passes (Phase 3). The compositor will
 * gain suspended vs. deposited channels at that point.
 */

export const WET_DEPOSIT_VERT = /* glsl */`#version 300 es
precision highp float;

in vec2 a_corner;
in vec2 a_position;
in float a_size;
in float a_rotation;
in float a_aspect;
in vec4 a_km;      // (Kr, Kg, Kb, concentration) pre-multiplied per stamp
// Brush-texture UV inputs: cumulative path distance at this stamp
// (document pixels) and the unit tangent. Both feed the per-stroke /
// per-stamp brush-coverage UV math in the fragment shader so 'per-stroke'
// mapping flows continuously along the path even across appendInput
// batches. (1,0) tangent fallback mirrors the engine's behaviour for
// the very first stamp of a stroke.
in float a_strokeDistance;
in vec2 a_tangent;
// Phase 2B — per-instance index into the pigment-footprint atlas.
// Each splat occupies one row of the atlas; the fragment shader
// samples (localUv.x, (splatIdx + localUv.y) / batchCount).
in float a_pigmentSplatIdx;

uniform vec2 u_documentSize;

out vec2 v_uv;
out vec2 v_docPos;
out vec4 v_km;
flat out vec2 v_stampCenter;
flat out float v_stampRadius;
flat out float v_stampSize;
flat out float v_strokeDistance;
flat out vec2 v_tangent;
flat out float v_pigmentSplatIdx;

void main() {
  float radius = a_size * 0.5;
  // aspectRatio follows the engine convention: width / height. Values below
  // 1 are tall/narrow; values above 1 are wide/flat.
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
  v_km = a_km;
  v_stampCenter = a_position;
  v_stampRadius = radius;
  v_stampSize = a_size;
  v_strokeDistance = a_strokeDistance;
  v_tangent = a_tangent;
  v_pigmentSplatIdx = a_pigmentSplatIdx;
}
`

// Doc-space pitch (pixels per paper-texture tile) shared with km-composite
// when it later samples paper for granulation. Matches the rolling-texture
// pitch in the classic stamp shader so paper tiles at a consistent scale.
const PAPER_PITCH_SOURCE = `const float PAPER_PITCH_PX = 256.0;`

export const WET_DEPOSIT_FRAG = /* glsl */`#version 300 es
precision highp float;

in vec2 v_uv;
in vec2 v_docPos;
in vec4 v_km;
flat in vec2 v_stampCenter;
flat in float v_stampRadius;
flat in float v_stampSize;
flat in float v_strokeDistance;
flat in vec2 v_tangent;
flat in float v_pigmentSplatIdx;

uniform float u_hardness;
uniform vec2 u_documentSize;
// Paper height-map. Sampled in doc-space with REPEAT wrap so the grain sits
// on the canvas rather than following each stamp. Only .r is used.
uniform sampler2D u_paperTexture;
uniform int u_paperReady;       // 0 = no paper bound, 1 = sample u_paperTexture
uniform float u_paperScale;     // frequency multiplier (layer materialParams)
uniform float u_paperGrainStrength; // 0 = no grain, 1 = full paper modulation
// Phase 4: previous-batch pigmentA snapshot for brush pickup. The renderer
// blits pigmentA → pigmentB before the draw so we can sample the state a
// moment earlier without feedback. Under a stamp that passes over prior
// wet pigment, the stamp's effective K drifts toward the sampled pigment's
// K_eff — the brush "picks up" paint as it moves.
uniform sampler2D u_previousPigment;
// Layer RGBA8 (premultiplied) — dry pigment the brush can rewet + lift.
uniform sampler2D u_substrate;
uniform float u_pickup;          // 0..1 — how much wet pigment under stamp gets absorbed into this deposit
uniform float u_rewetting;       // 0..1 — how much dry substrate gets lifted back into the wet stroke
uniform float u_pigmentStaining; // 0..1 — resistance to being picked up (high = phthalo, stays put)
// Optional engine-native raster constraint for this stroke. When
// u_useMask is 1, the deposit's effective mass is multiplied by the
// mask sample so disallowed pixels accumulate exactly zero pigment.
// Mask texture is uploaded in FBO (y-up) orientation; sample with
// flipped Y to match v_docPos, just like u_previousPigment / u_substrate.
uniform sampler2D u_mask;
uniform int u_useMask;
// Phase 2 — brush coverage shape / texture. Kept in sync with the
// classic stamp shader so a brush feels the same on a watercolor
// layer as on a paint_raster layer.
//   u_brushShapeKind: 0 analytic (soft-circle / circle / rectangle /
//     ring — falloff is the existing distance-based path), 1 custom
//     RGBA tip (sample u_brushShapeAsset's alpha as the silhouette).
//   u_brushTextureKind: 0 none, 1 grain, 2 paper-grain, 3 chalk,
//     4 crayon, 5 weave, 6 canvas, 7 dots, 8 speckle, 9 sponge,
//     10 hatch, 11 crosshatch, 12 custom (sample u_brushTextureAsset).
//   u_brushTextureMapping: 0 per-stamp, 1 per-stroke, 2 document.
uniform int u_brushShapeKind;
uniform int u_brushShapeAssetReady;
uniform sampler2D u_brushShapeAsset;
uniform int u_brushTextureKind;
uniform int u_brushTextureMapping;
uniform float u_brushTextureScale;
uniform float u_brushTextureRotation;
uniform float u_brushTextureOpacity;
uniform int u_brushTextureAssetReady;
uniform vec2 u_brushTextureAssetSize; // (width, height) of the registered asset, in pixels
uniform sampler2D u_brushTextureAsset;
// Phase 2B per-pixel pigment atlas. Each splat occupies one row of
// the atlas (height = batchCount × tileSize, width = tileSize). The
// shader samples the atlas at (localUv.x, (splatIdx + localUv.y) /
// batchCount) to look up the resolved PaintSource sample at this
// fragment, then back-solves K via single-constant K-M before
// re-multiplying by mass. When u_pigmentAtlasReady is 0 the shader
// falls back to per-stamp K from v_km (the Phase 2 path).
uniform sampler2D u_pigmentAtlas;
uniform int u_pigmentAtlasReady;
uniform float u_pigmentAtlasBatchCount;
uniform float u_pigmentAtlasTileSize;

${PAPER_PITCH_SOURCE}

// Doc-space pitch for procedural brush textures under document /
// per-stroke mapping at scale=1. Matches the CPU path's
// PROCEDURAL_TEXTURE_NATURAL_PERIOD (64 doc pixels) so a procedural
// texture authored in the engine renders at the same scale on the
// wet pipeline as on the masked-source CPU path.
const float BRUSH_PROC_PITCH_PX = 64.0;

out vec4 fragColor;

float srgbToLinearChan(float c) {
  return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4);
}

vec3 linRgb3(vec3 c) {
  return vec3(srgbToLinearChan(c.r), srgbToLinearChan(c.g), srgbToLinearChan(c.b));
}

// ---------------------------------------------------------------------------
// Phase 2 — brush coverage helpers (procedural textures + custom assets).
// Mirrors the engine-side CPU rasterizer in
// packages/core/src/engine/operations/brush-coverage-assets.ts so the
// visible deposit on a watercolor layer matches what a brush would
// produce on a paint_raster layer (preview / final / wet coherence).
// Coverage-only contract: every helper returns a [0, 1] alpha
// multiplier; none of them touch RGB.
// ---------------------------------------------------------------------------

float bc_clamp01(float v) { return clamp(v, 0.0, 1.0); }

// Branch-free integer hash. Mirrors hash2i in the CPU rasterizer.
float bc_hash01(vec2 ip) {
  // Keep arithmetic in 32-bit float-equivalent range; the CPU path
  // returns the top 24 bits of a 32-bit hash, so we mimic that with
  // a fract on a high-frequency dot product. Order-dependent so
  // swapping x and y gives a different hash.
  vec2 p = floor(ip);
  vec3 p3 = fract(vec3(p.x, p.y, p.x) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float bc_smoothstep(float e0, float e1, float x) {
  return smoothstep(e0, e1, x);
}

float bc_fade5(float t) {
  return t * t * t * (t * (t * 6.0 - 15.0) + 10.0);
}

// 2D value noise — bilinear blend of four hash corners with a
// quintic fade. Output in [0, 1].
float bc_valueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = vec2(bc_fade5(p.x - i.x), bc_fade5(p.y - i.y));
  float a = bc_hash01(i + vec2(0.0, 0.0));
  float b = bc_hash01(i + vec2(1.0, 0.0));
  float c = bc_hash01(i + vec2(0.0, 1.0));
  float d = bc_hash01(i + vec2(1.0, 1.0));
  float ab = mix(a, b, f.x);
  float cd = mix(c, d, f.x);
  return mix(ab, cd, f.y);
}

// 2-octave fractal value noise. Two octaves keep the per-pixel cost
// low while breaking up the lattice.
float bc_fbm2(vec2 p) {
  float a = bc_valueNoise(p);
  float b = bc_valueNoise(vec2(p.x * 2.07 + 11.3, p.y * 2.07 - 7.1));
  return a * 0.6 + b * 0.4;
}

vec2 bc_wrap01(vec2 v) {
  return fract(v);
}

// Compute the brush-texture UV at this fragment per
// u_brushTextureMapping. Mirrors the CPU path's mapping math:
//   document  — UV in raw document pixels divided by the texture's
//               natural period × scale.
//   per-stroke — UV in stroke-local coordinates, with U =
//               cumulativeStrokeDistance + projection onto tangent,
//               V = perpendicular component.
//   per-stamp — UV in stamp-local coordinates, one full revolution
//               per stamp footprint.
// Returns the UV before texture rotation (rotation applied by caller).
vec2 bc_textureUv(float naturalPeriodPx) {
  float scale = max(u_brushTextureScale, 0.0001);
  if (u_brushTextureMapping == 2) {
    // document
    float period = max(scale * naturalPeriodPx, 1e-4);
    return v_docPos / period;
  } else if (u_brushTextureMapping == 1) {
    // per-stroke
    float period = max(scale * naturalPeriodPx, 1e-4);
    vec2 d = v_docPos - v_stampCenter;
    float along = v_strokeDistance + (d.x * v_tangent.x + d.y * v_tangent.y);
    float perp = -d.x * v_tangent.y + d.y * v_tangent.x;
    return vec2(along / period, perp / period);
  }
  // per-stamp — stamp-local lx, ly with a 0.5 shift so [0, 1] spans
  // the footprint without wrapping mid-dab. Stamp size doubles as the
  // natural period for this mapping (matches the CPU path).
  float period = max(scale * max(v_stampSize, 1.0), 1e-4);
  // Inverse-rotate (v_docPos - center) into the stamp's local frame.
  // The vertex shader gives v_uv in [-1, 1] aligned to the stamp's
  // local axes already, so map via that to stay frame-consistent.
  vec2 lx = v_uv * v_stampRadius;
  return vec2(lx.x / period + 0.5, lx.y / period + 0.5);
}

float bc_proceduralAlpha(int kind, vec2 uv) {
  // grain
  if (kind == 1) {
    float coarse = bc_fbm2(uv * 0.85);
    float fine = bc_fbm2(vec2(uv.x * 4.0 + 17.1, uv.y * 4.0 - 9.3));
    float n = coarse * 0.65 + fine * 0.35;
    float base = 0.02 + 0.98 * bc_smoothstep(0.28, 0.78, n);
    float tooth = bc_hash01(floor(uv * 6.0));
    float dropout = tooth < 0.42 ? 0.04 + tooth * 0.35 : 1.0;
    return bc_clamp01(base * dropout);
  }
  // paper-grain
  if (kind == 2) {
    float n = bc_fbm2(uv * 7.0);
    return bc_clamp01(0.55 + 0.45 * (n - 0.5) * 2.0);
  }
  // chalk
  if (kind == 3) {
    float slow = bc_fbm2(uv * 2.0);
    float fast = bc_valueNoise(uv * 9.0);
    float mass = slow * 0.7 + fast * 0.3;
    return bc_smoothstep(0.28, 0.55, mass);
  }
  // crayon
  if (kind == 4) {
    float streaks = 0.5 + 0.5 * cos(uv.x * 3.14159265 * 6.0);
    float grain = bc_valueNoise(vec2(uv.x * 3.0, uv.y * 18.0));
    return bc_clamp01(0.3 + 0.7 * streaks * (0.65 + 0.35 * grain));
  }
  // weave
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
    return bc_clamp01(0.12 + 0.88 * woven);
  }
  // canvas
  if (kind == 6) {
    float fx = abs(fract(uv.x * 4.0) - 0.5);
    float fy = abs(fract(uv.y * 4.0) - 0.5);
    float gx = bc_smoothstep(0.08, 0.22, fx);
    float gy = bc_smoothstep(0.08, 0.22, fy);
    float diag = 0.5 + 0.5 * cos((uv.x + uv.y) * 3.14159265 * 4.0);
    float tooth = gx * (0.65 + 0.35 * gy) * 0.85 + diag * 0.15;
    return bc_clamp01(0.18 + 0.82 * tooth);
  }
  // dots
  if (kind == 7) {
    vec2 w = bc_wrap01(uv) - 0.5;
    float r = length(w);
    return 1.0 - bc_smoothstep(0.30, 0.45, r);
  }
  // speckle
  if (kind == 8) {
    float cells = 24.0;
    vec2 ic = floor(uv * cells);
    float h = bc_hash01(ic);
    if (h > 0.3) return 1.0;
    return bc_smoothstep(0.0, 0.3, h) * 0.6;
  }
  // sponge
  if (kind == 9) {
    float n = bc_valueNoise(uv * 1.6);
    return bc_smoothstep(0.30, 0.75, n);
  }
  // hatch
  if (kind == 10) {
    float phase = uv.x + uv.y * 0.6;
    float f = phase - floor(phase);
    float dist = abs(f - 0.5);
    float line = bc_smoothstep(0.20, 0.42, dist);
    return bc_clamp01(0.25 + 0.75 * line);
  }
  // crosshatch
  if (kind == 11) {
    float aPhase = uv.x + uv.y * 0.6;
    float bPhase = uv.x - uv.y * 0.6;
    float fa = aPhase - floor(aPhase);
    float fb = bPhase - floor(bPhase);
    float da = abs(fa - 0.5);
    float db = abs(fb - 0.5);
    float lineA = bc_smoothstep(0.20, 0.42, da);
    float lineB = bc_smoothstep(0.20, 0.42, db);
    return bc_clamp01(0.18 + 0.82 * lineA * lineB);
  }
  // unknown / passthrough
  return 1.0;
}

float bc_brushCoverage() {
  float alpha = 1.0;
  // Custom-tip silhouette. v_uv is (-1, 1) corner-aligned, mapped to
  // [0, 1] for the asset alpha sample. Outside the unit ellipse we
  // already discarded above so [0, 1] is safe.
  if (u_brushShapeKind == 1 && u_brushShapeAssetReady == 1) {
    vec2 uv = v_uv * 0.5 + 0.5;
    alpha *= texture(u_brushShapeAsset, uv).a;
  }
  // Brush texture / grain.
  if (u_brushTextureKind != 0) {
    float naturalPeriod = (u_brushTextureKind == 12)
      ? max(u_brushTextureAssetSize.x, 1.0)
      : BRUSH_PROC_PITCH_PX;
    vec2 uv = bc_textureUv(naturalPeriod);
    if (u_brushTextureRotation != 0.0) {
      float c = cos(u_brushTextureRotation);
      float s = sin(u_brushTextureRotation);
      uv = vec2(uv.x * c + uv.y * s, -uv.x * s + uv.y * c);
    }
    float ta;
    if (u_brushTextureKind == 12) {
      // Custom RGBA texture: alpha channel only. Sampler uses REPEAT
      // wrap (set by the renderer when the asset is uploaded) so a
      // small tile naturally repeats across the footprint without
      // edge artefacts.
      ta = (u_brushTextureAssetReady == 1)
        ? texture(u_brushTextureAsset, fract(uv)).a
        : 1.0;
    } else {
      ta = bc_proceduralAlpha(u_brushTextureKind, uv);
    }
    if (u_brushTextureOpacity >= 0.999) {
      alpha *= ta;
    } else if (u_brushTextureOpacity > 0.001) {
      // Lerp toward 1 by (1 - opacity): full-strength = mask alpha,
      // zero-strength = identity. Mirrors the CPU rasterizer's
      // texture-opacity blending.
      alpha *= (1.0 - u_brushTextureOpacity) + u_brushTextureOpacity * ta;
    }
  }
  return bc_clamp01(alpha);
}

void main() {
  float d = length(v_uv);
  if (d > 1.0) discard;
  float inner = clamp(u_hardness, 0.0, 1.0);
  float coverage = 1.0 - smoothstep(inner, 1.0, d);
  if (coverage < 0.001) discard;

  // Paper modulation: mix paperHeight in by grainStrength. Gate the whole
  // block on grainStrength greater than 0 so the texture is not sampled at
  // all when the effect is off, dodging sampler-related floating-point
  // noise that some drivers can leak through mix(1, h, 0).
  float paper = 1.0;
  if (u_paperReady == 1 && u_paperGrainStrength > 0.001) {
    float scale = max(u_paperScale, 0.01);
    vec2 puv = v_docPos * scale / PAPER_PITCH_PX;
    float h = texture(u_paperTexture, puv).r;
    paper = mix(1.0, h, clamp(u_paperGrainStrength, 0.0, 1.0));
  }

  // Stamp's own K (pre-multiplied by mass in v_km.rgb; un-premultiply to
  // get the bare K triplet so we can mix it with environmental pickup).
  float stampMass = max(v_km.a, 1e-4);
  vec3 stampK = v_km.rgb / stampMass;
  // Phase 2B — when the renderer bound a per-pixel pigment atlas,
  // replace stampK with K derived from the atlas sample at THIS
  // fragment stamp-local UV. The atlas pixel is sRGB RGBA8 with
  // alpha = sampled coverage; un-premultiply, linearise, and back-
  // solve K = (1 - R)^2 / (2R) (single-constant Kubelka-Munk, the
  // same math the engine-side ksFromReflectance uses). Sampled
  // alpha folds into the per-stamp mass weight so a partially
  // transparent PaintSource sample deposits proportionally less.
  if (u_pigmentAtlasReady == 1) {
    // Map (-1, 1) corner UV to (0, 1) stamp-local UV. The engine's
    // CPU rasterizer wrote rows top-down inside the footprint so V
    // flips to match the texture's y-up upload order.
    vec2 localUv = vec2(v_uv.x * 0.5 + 0.5, 1.0 - (v_uv.y * 0.5 + 0.5));
    float idx = v_pigmentSplatIdx;
    float v = (idx + clamp(localUv.y, 0.0, 1.0)) / max(u_pigmentAtlasBatchCount, 1.0);
    vec4 sampled = texture(u_pigmentAtlas, vec2(localUv.x, v));
    float sa = sampled.a;
    if (sa <= 0.001) discard;
    vec3 sampledLin = linRgb3(clamp(sampled.rgb, vec3(0.001), vec3(0.999)));
    vec3 sampledK = (1.0 - sampledLin) * (1.0 - sampledLin) / (2.0 * sampledLin);
    stampK = sampledK;
    // Engine-side kmColor.a is the stamp per-coverage alpha
    // WITHOUT the PaintSource alpha pre-multiplied (Phase 2B
    // contract); apply per-fragment sampled alpha here so a
    // partially-transparent footprint pixel deposits proportionally
    // less mass.
    stampMass = stampMass * sa;
  }

  // Pickup: sample previous-batch pigmentA at this fragment's doc position.
  // If wet pigment exists there, blend our K toward it scaled by u_pickup,
  // resisted by u_pigmentStaining (phthalo stains, cobalt lifts). The
  // effective K stays within the combined range — no geometric explosion.
  vec3 effectiveK = stampK;
  if (u_pickup > 0.001) {
    // pigmentA/pigmentB are stored with GL's y-up convention (the wet-deposit
    // vertex shader flips NDC.y before writing), so sampling at the raw
    // doc-space UV lands on the wrong row. Flip Y here so pickup samples
    // the same pixel the stamp is about to deposit into.
    vec2 uv = vec2(v_docPos.x / u_documentSize.x, 1.0 - v_docPos.y / u_documentSize.y);
    vec4 prev = texture(u_previousPigment, uv);
    if (prev.a > 0.01) {
      vec3 prevK = prev.rgb / prev.a;
      float w = clamp(u_pickup * (1.0 - u_pigmentStaining), 0.0, 1.0);
      effectiveK = mix(stampK, prevK, w);
    }
  }

  // Rewetting: sample the dry substrate (layer RGBA8). If it's non-empty,
  // un-premultiply, linearise, and back-solve single-constant K-M
  // (K = (1 - R)^2 / 2R) to recover the dry pigment's absorption. Blend
  // into the stamp's K by u_rewetting × (1 - staining) so stained
  // pigments resist being lifted by a passing wet brush.
  if (u_rewetting > 0.001) {
    // pigmentA/pigmentB are stored with GL's y-up convention (the wet-deposit
    // vertex shader flips NDC.y before writing), so sampling at the raw
    // doc-space UV lands on the wrong row. Flip Y here so pickup samples
    // the same pixel the stamp is about to deposit into.
    vec2 uv = vec2(v_docPos.x / u_documentSize.x, 1.0 - v_docPos.y / u_documentSize.y);
    vec4 sub = texture(u_substrate, uv);
    if (sub.a > 0.01) {
      vec3 subRgb = sub.rgb / sub.a;                        // un-premul
      vec3 subLin = linRgb3(clamp(subRgb, vec3(0.001), vec3(0.999)));
      vec3 subK = (1.0 - subLin) * (1.0 - subLin) / (2.0 * subLin);
      float w = clamp(u_rewetting * (1.0 - u_pigmentStaining), 0.0, 1.0);
      effectiveK = mix(effectiveK, subK, w);
    }
  }

  // Re-premultiply by mass and apply shape coverage + paper modulation.
  // Additive blend in the draw call accumulates across stamps exactly as
  // before; this pass just swapped "stamp K" for "brush-aware K".
  // Cap effectiveK at MAX_K so high-K colours (pure black derives K~5000
  // via ksFromReflectance's clamp at R=0.0001) can't drive pig.rgb past
  // fp16 max under additive accumulation. K=64 already produces R~0
  // (visually pure black), and limiting K here also caps the rewetting
  // back-solve (subK = (1-R)^2/(2R) reaches ~500 on a near-black
  // substrate) so an "infected" black region can't keep amplifying its
  // own K through repeated rewet-bake cycles.
  const float MAX_K = 64.0;
  effectiveK = min(effectiveK, vec3(MAX_K));
  // Phase 2 — fold brush coverage shape (custom tip) and brush
  // texture alpha into deposit mass per-pixel. Coverage-only — the
  // PaintSource still owns RGB; the brush just decides how much of
  // that pigment lands at each pixel inside the footprint. The
  // renderer-side helper mirrors the CPU rasterizer's behaviour so
  // wet deposit and masked-source coverage stay coherent.
  float brushCoverage = bc_brushCoverage();
  if (brushCoverage <= 0.001) discard;
  float outMass = stampMass * coverage * paper * brushCoverage;
  // Apply the raster constraint last, after everything else has been
  // mixed. A blocked pixel contributes zero (premul-safe, additive-blend
  // safe). The wet sim therefore never sees outside-mask pigment in
  // pigmentA, so wetMap stays zero outside the mask too — diffusion +
  // capillary have nothing to spread into across the boundary.
  if (u_useMask == 1) {
    vec2 maskUv = vec2(v_docPos.x / u_documentSize.x, 1.0 - v_docPos.y / u_documentSize.y);
    float maskAmt = texture(u_mask, maskUv).a;
    outMass *= maskAmt;
  }
  fragColor = vec4(effectiveK * outMass, outMass);
}
`

/**
 * Wetness seed pass. After a stroke batch deposits pigment into pigmentA,
 * this fullscreen pass writes wetness into wetMap wherever pigment exists,
 * using a MAX blend so existing wet regions aren't pulled down. The
 * diffusion pass reads wetness to decide where pigment can spread; without
 * this seed, diffusion would never fire (wetMap starts at 0) and strokes
 * would look identical to Phase 2.
 */
export const WET_SEED_VERT = /* glsl */`#version 300 es
precision highp float;

in vec2 a_position;
out vec2 v_uv;

void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`

export const WET_SEED_FRAG = /* glsl */`#version 300 es
precision highp float;

in vec2 v_uv;
layout(location = 0) out vec4 outWet;

uniform sampler2D u_pigmentA;       // pigmentA AFTER this batch's deposit
uniform sampler2D u_previousPigment; // pigmentA BEFORE this batch's deposit
uniform float u_wetness;   // brush wetness param (0..1)
uniform float u_flow;      // brush flow — adds to standing water R channel
// Phase 4 polish — sheet-scope absorbency (layer.materialParams.absorbency).
// 0 = bone-dry, hydrophobic paper that beads water on top
//     (R bumped, G held back — standing water lingers, paper barely
//     wicks). Seen in waxed / coated papers and in the deeply
//     non-watercolor "shiny" feel.
// 1 = thirsty paper that drinks water immediately into its fibres
//     (R attenuated, G boosted — there's almost no standing water but
//     the paper-moisture reserve is full, so diffusion stays active
//     long after a stroke goes matt). Seen in unsized / heavy rough
//     watercolor paper.
// 0.5 = balanced (the legacy behaviour byte-for-byte).
// Promoted from a no-op resolver field to a real shader uniform during
// the Phase 4 polish pass. See docs/paint-application-pipeline.md
// "Phase 4 — watercolor polish" for the contract.
uniform float u_absorbency;

void main() {
  vec4 pig = texture(u_pigmentA, v_uv);
  vec4 prev = texture(u_previousPigment, v_uv);
  // Seed wetness on the MASS DELTA, not the accumulated mass. The old
  // shader used pig.a directly, which meant a fullscreen seed pass
  // re-wetted every prior stroke on the layer with the current brush's
  // wetness whenever a new batch landed — visibly "un-drying" strokes
  // you never touched. Using max(pig.a - prev.a, 0) scopes the seed
  // strictly to texels where THIS batch actually added pigment.
  float delta = max(pig.a - prev.a, 0.0);
  // Smooth seed ramp on the delta. Thresholds match the transport
  // gate in diffuse / capillary so the three passes see one coherent
  // wet-front envelope. (Phase 2 of the watercolor polish pass.)
  float seed = smoothstep(0.002, 0.06, delta);
  // R = standing water depth, scales with brush flow so a washy brush
  // pools more. G = paper moisture, scales with brush wetness directly.
  // Absorbency biases R vs G without changing the perceptual peak —
  // mid (~0.5) reproduces the prior baseline; <0.5 leans toward standing
  // water (less wicking); >0.5 leans toward paper-held moisture (more
  // wicking, longer transport).
  float a = clamp(u_absorbency, 0.0, 1.0);
  // Symmetric around 0.5: -0.5..+0.5 swing applied as ±25% bias on
  // each channel, capped well clear of saturation so a layer authored
  // with no absorbency field reads identical to a layer with
  // absorbency = 0.5 (the resolver default).
  float bias = (a - 0.5) * 0.5;
  float waterScale  = clamp(1.0 - bias, 0.5, 1.5);
  float wetScale    = clamp(1.0 + bias, 0.5, 1.5);
  outWet = vec4(seed * u_flow * waterScale, seed * u_wetness * wetScale, 0.0, 1.0);
}
`

/**
 * Diffusion pass. One Jacobi iteration of a discrete Laplacian on the
 * pigmentA texture, blended with the central sample by a mix factor that
 * scales with the local wetness (wetMap.g). The physical model: wet
 * regions let pigment spread readily (pigment and water are miscible);
 * dry regions clamp it in place. Running this pass per tick N times
 * produces the signature watercolor bleed — stroke edges soften, pigment
 * drifts into neighbouring wet paper, and pools where wetness pooled.
 *
 * To keep the stroke silhouette from vanishing instantly, we use a small
 * per-iteration mix (k ≈ 0.15 at full wetness) and rely on the tick loop
 * running 2-4 iterations/frame over several frames for the cumulative
 * spread.
 */
export const WET_DIFFUSE_VERT = /* glsl */`#version 300 es
precision highp float;

in vec2 a_position;
out vec2 v_uv;

void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`

export const WET_DIFFUSE_FRAG = /* glsl */`#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_pigmentA;
uniform sampler2D u_wetMap;
uniform vec2 u_texelSize;
uniform float u_diffuseRate;   // 0..1, scales with resolved bleed
uniform float u_capillaryRadius; // kernel radius in texels
uniform float u_cellMode;      // 0 = natural, 1 = geometric
uniform float u_cellThreshold; // wetness threshold
uniform float u_cellSoftness;  // transition width
uniform float u_cellScale;     // neighbourhood footprint scale
uniform float u_cellDepth;     // geometric gate strength

float cellWeight(float wetness) {
  float t = clamp(u_cellThreshold, 0.0, 1.0);
  float s = max(u_cellSoftness, 0.001);
  float soft = smoothstep(t - s, t + s, wetness);
  // Keep a small permeability floor in natural mode so raising threshold
  // tightens flow without fully freezing pigment transport.
  soft = max(soft, 0.08);
  // Geometric mode can still be artist-controlled via depth: 0 soft, 1 hard.
  float hard = mix(1.0, step(t, wetness), clamp(u_cellDepth, 0.0, 1.0));
  return mix(soft, hard, step(0.5, u_cellMode));
}

void main() {
  vec4 c = texture(u_pigmentA, v_uv);
  float wetness = texture(u_wetMap, v_uv).g;
  if (u_diffuseRate < 0.001) { fragColor = c; return; }
  // Smooth wet-front gate. Replaces the previous wetness < 0.01 hard
  // cutoff which produced a sudden "island" where diffusion simply
  // switched off — the boundary became a step, which the downstream
  // K-M compositor then rendered as a visible phantom rim. A
  // smoothstep lets pigment transport fade out continuously so the
  // visible silhouette and the transport envelope track together.
  float wetGate = smoothstep(0.002, 0.08, wetness);
  if (wetGate < 0.001) { fragColor = c; return; }

  vec2 d = u_texelSize * max(u_capillaryRadius * max(u_cellScale, 0.25), 0.0);
  vec4 l = texture(u_pigmentA, v_uv - vec2(d.x, 0.0));
  vec4 r = texture(u_pigmentA, v_uv + vec2(d.x, 0.0));
  vec4 u = texture(u_pigmentA, v_uv - vec2(0.0, d.y));
  vec4 dn = texture(u_pigmentA, v_uv + vec2(0.0, d.y));
  float wl = cellWeight(texture(u_wetMap, v_uv - vec2(d.x, 0.0)).g);
  float wr = cellWeight(texture(u_wetMap, v_uv + vec2(d.x, 0.0)).g);
  float wu = cellWeight(texture(u_wetMap, v_uv - vec2(0.0, d.y)).g);
  float wd = cellWeight(texture(u_wetMap, v_uv + vec2(0.0, d.y)).g);
  float wsum = wl + wr + wu + wd;
  vec4 avg = (wsum > 0.0) ? ((l * wl + r * wr + u * wu + dn * wd) / wsum) : c;

  // Mix toward local neighbourhood average, weighted by the smooth gate.
  // Using wetGate instead of raw wetness keeps the mix continuous through
  // the drying front — no sudden jump from "full diffusion" to "none".
  float k = clamp(u_diffuseRate * wetGate, 0.0, 0.5);
  fragColor = mix(c, avg, k);
}
`

/**
 * Evaporation pass. Decays the wet-map's water and wetness channels toward
 * zero, and biases pigment mass slightly downward so dried regions lose
 * their "wetness indicator" over time. The decay constant scales with the
 * brush's `dryingRate` param — fast at 1.0 (paper drinks the water),
 * glacial at 0.05 (pooled water lingers for bleeding).
 */
export const WET_EVAPORATE_VERT = /* glsl */`#version 300 es
precision highp float;

in vec2 a_position;
out vec2 v_uv;

void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`

export const WET_EVAPORATE_FRAG = /* glsl */`#version 300 es
precision highp float;

in vec2 v_uv;
layout(location = 0) out vec4 outWet;

uniform sampler2D u_wetMap;
uniform float u_dryingRate;   // 0..1 brush param
uniform float u_edgeDarkening; // 0..1, boosts drying at wet/dry boundaries
// Phase 4 polish — brush-scope dilution (WatercolorParams.dilution).
// Until Phase 4, dilution only scaled K at deposit time (more water =
// more transparent pigment). Real watercolour also makes a wetter wash
// take noticeably longer to settle, because the same volume of water
// has to evaporate. We slow the per-tick decay by up to 50 percent as
// dilution rises to 1.0; at dilution = 0 the decay matches the prior
// behaviour byte-for-byte. Acts on both R (standing water) and G
// (paper moisture) so dilution is a uniform "more water in the
// system" knob rather than a channel-specific bias.
uniform float u_dilution;
uniform vec2 u_texelSize;
uniform float u_dtMs;         // frame delta in milliseconds

void main() {
  vec4 w = texture(u_wetMap, v_uv);
  // Convert ms to a per-frame decay. The 0.0015 constant tunes the rate
  // so dryingRate=0.3 dries an initial wetness of 1.0 over ~5 seconds
  // at 60fps, matching a "mid-tick" watercolor feel.
  // Dilution slows the decay: dilution=1.0 ⇒ 0.5× decay (~10s); dilution=0
  // ⇒ 1.0× decay (the legacy 5s curve). Linear in dilution so a brush
  // tuned around mid-dilution sees a smooth handoff.
  float dryScale = mix(1.0, 0.5, clamp(u_dilution, 0.0, 1.0));
  float decay = clamp(u_dryingRate * u_dtMs * 0.0015 * dryScale, 0.0, 1.0);

  // Edge-aware evaporation: rim texels lose moisture faster than the
  // interior (higher exposed perimeter). Use the local wetness drop to
  // estimate boundary proximity, then scale by edgeDarkening so the control
  // remains live without a discrete post-stroke darken pass.
  float wl = texture(u_wetMap, v_uv - vec2(u_texelSize.x, 0.0)).g;
  float wr = texture(u_wetMap, v_uv + vec2(u_texelSize.x, 0.0)).g;
  float wu = texture(u_wetMap, v_uv - vec2(0.0, u_texelSize.y)).g;
  float wd = texture(u_wetMap, v_uv + vec2(0.0, u_texelSize.y)).g;
  float neighbourWet = (wl + wr + wu + wd) * 0.25;
  float edgeFactor = clamp((w.g - neighbourWet) / max(w.g, 1e-3), 0.0, 1.0);
  // Secondary edge enhancer. The primary rim look now comes from the
  // front-coupled pigment deposit pass (wet-edge-deposit.frag), which
  // accumulates actual pigment mass at the silhouette rather than
  // merely biasing drying. Keeping a mild evaporate-side boost lets
  // edgeDarkening still shape drying cadence (rim dries a touch
  // faster), but the 2× coefficient that carried the original look is
  // replaced with 0.6× so the two mechanisms don't double up.
  float edgeBoost = 1.0 + edgeFactor * clamp(u_edgeDarkening, 0.0, 1.0) * 0.6;

  float water = max(w.r - decay * edgeBoost, 0.0);
  // Paper-held moisture (G) drains more slowly than standing water (R)
  // because paper fibres hold water longer — keeps the diffusion pass
  // active through the late drying phase.
  float wetness = max(w.g - decay * 0.5 * edgeBoost, 0.0);
  outWet = vec4(water, wetness, 0.0, 1.0);
}
`

/**
 * Capillary-flow velocity update. One pass per tick. The physical model:
 * water flows from wet regions toward paper valleys, dragging pigment with
 * it; and where a drying edge meets a still-wet interior, the receding
 * water pulls suspended pigment back inward (the "backrun" or "cauliflower").
 *
 * New velocity per texel =
 *     damping · v_prev                       (momentum decay)
 *   − k_paper · grad(paperHeight) · wetness  (flow into troughs, scaled
 *                                             by local moisture so dry
 *                                             paper doesn't pull pigment)
 *   + k_backrun · grad(wetness)              (drying → wet gradient
 *                                             produces an inward pull)
 *
 * grad() uses central differences. The paper term points DOWN-gradient
 * (peaks push into valleys) so we negate the gradient vector. The backrun
 * term points UP-gradient of wetness so pigment at the drying edge drifts
 * back into the wet interior — Curtis 1997's signature effect.
 */
export const WET_CAPILLARY_VERT = /* glsl */`#version 300 es
precision highp float;

in vec2 a_position;
out vec2 v_uv;

void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`

export const WET_CAPILLARY_FRAG = /* glsl */`#version 300 es
precision highp float;

in vec2 v_uv;
layout(location = 0) out vec4 outVelocity;

uniform sampler2D u_velocity;        // previous tick's velocity (RG = vx, vy)
uniform sampler2D u_wetMap;          // RG = water, wetness
uniform sampler2D u_paperTexture;    // R8 paper height
uniform int u_paperReady;
uniform vec2 u_texelSize;
uniform vec2 u_documentSize;
uniform float u_paperScale;
uniform float u_damping;             // 0..1 momentum decay per tick
uniform float u_capillaryGain;       // scales paper-gradient flow
uniform float u_backrunStrength;     // scales wetness-gradient backrun
uniform float u_cellMode;            // 0 = natural, 1 = geometric
uniform float u_cellThreshold;       // wetness threshold
uniform float u_cellSoftness;        // transition width
uniform float u_cellScale;           // gradient footprint scale
uniform float u_cellDepth;           // geometric gate strength
uniform float u_paperTooth;          // 0 = flat profile, 1 = max contrast
uniform float u_surfaceTension;      // 0 = no cohesion, 1 = strong damping at high curvature
uniform float u_dtMs;

const float PAPER_PITCH_PX = 256.0;

vec2 sampleVel(vec2 uv) {
  return texture(u_velocity, uv).rg;
}

float sampleWetness(vec2 uv) {
  return texture(u_wetMap, uv).g;
}

// Contrast-stretch the paper height around 0.5 by tooth. At tooth=0 the
// profile is unchanged so the capillary gradient matches pre-Phase 3
// behaviour exactly. At tooth=1 peaks rise toward 1 and troughs fall toward
// 0, sharpening the gradient and channelising flow into valleys.
float toothShape(float h, float tooth) {
  float t = clamp(tooth, 0.0, 1.0);
  if (t < 0.001) return h;
  float sharp = smoothstep(0.3, 0.7, h);
  return mix(h, sharp, t);
}

float cellWeight(float wetness) {
  float t = clamp(u_cellThreshold, 0.0, 1.0);
  float s = max(u_cellSoftness, 0.001);
  float soft = smoothstep(t - s, t + s, wetness);
  // Keep a small permeability floor in natural mode so raising threshold
  // tightens flow without fully freezing pigment transport.
  soft = max(soft, 0.08);
  float hard = mix(1.0, step(t, wetness), clamp(u_cellDepth, 0.0, 1.0));
  return mix(soft, hard, step(0.5, u_cellMode));
}

float samplePaper(vec2 uv) {
  if (u_paperReady == 0) return 0.0;
  float scale = max(u_paperScale, 0.01);
  vec2 puv = (uv * u_documentSize) * scale / PAPER_PITCH_PX;
  float h = texture(u_paperTexture, puv).r;
  return toothShape(h, u_paperTooth);
}

void main() {
  float wetness = sampleWetness(v_uv);
  vec2 v = sampleVel(v_uv);
  // Smooth wet-front gate mirrors the diffuse + seed passes so all three
  // transport passes share one shape of boundary. The previous
  // wetness < 0.005 hard cutoff produced a step-function in the
  // velocity field right at the drying edge; that step showed up as a
  // phantom rim in the mask-mismatch diagnostic (red = wet without mass).
  float wetGate = smoothstep(0.002, 0.08, wetness);
  if (wetGate < 0.001) {
    outVelocity = vec4(v * 0.5, 0.0, 1.0);
    return;
  }

  // Gradient of paper height (central differences over a 3-texel span so
  // sub-paper-tile variation registers without tiny per-pixel noise).
  vec2 d3 = u_texelSize * (3.0 * max(u_cellScale, 0.25));
  float hL = samplePaper(v_uv - vec2(d3.x, 0.0));
  float hR = samplePaper(v_uv + vec2(d3.x, 0.0));
  float hU = samplePaper(v_uv - vec2(0.0, d3.y));
  float hD = samplePaper(v_uv + vec2(0.0, d3.y));
  vec2 gradPaper = vec2(hR - hL, hD - hU) * 0.5;

  // Gradient of wetness (inward pull at drying-edge boundary).
  float wL = sampleWetness(v_uv - vec2(d3.x, 0.0));
  float wR = sampleWetness(v_uv + vec2(d3.x, 0.0));
  float wU = sampleWetness(v_uv - vec2(0.0, d3.y));
  float wD = sampleWetness(v_uv + vec2(0.0, d3.y));
  vec2 gradWet = vec2(wR - wL, wD - wU) * 0.5;

  // Gradient of standing water (wetMap.r, not .g). Used to push pigment
  // OUTWARD at the wet front: where the interior pools water, the edge
  // naturally receives the overflow. Negating the gradient points the
  // term from high-water interior toward low-water edges. The polish
  // plan (§4) specifically calls for rebalancing the inward backrun
  // pull with an outward spread source; previously pigment only had
  // capillary (into paper valleys) and backrun (inward) as horizontal
  // terms, which biased common presets toward center-pooling.
  float rC = texture(u_wetMap, v_uv).r;
  float rL = texture(u_wetMap, v_uv - vec2(d3.x, 0.0)).r;
  float rR = texture(u_wetMap, v_uv + vec2(d3.x, 0.0)).r;
  float rU = texture(u_wetMap, v_uv - vec2(0.0, d3.y)).r;
  float rD = texture(u_wetMap, v_uv + vec2(0.0, d3.y)).r;
  vec2 gradWater = vec2(rR - rL, rD - rU) * 0.5;

  // Scale to pixels-per-tick using dtMs so capillary speed is framerate-
  // independent. The tuning constants are chosen so at dt=16ms the
  // strongest flow is ~1 texel/tick — advect then moves pigment at a
  // visible rate without overshooting and introducing feedback.
  float dtScale = clamp(u_dtMs / 16.0, 0.1, 4.0);
  // Scale the source terms by wetGate so boundary transitions stay
  // continuous. Using wetGate instead of raw wetness also means the
  // capillary push saturates sooner — water fully engaged once the
  // paper is reliably wet, not a linear ramp that accidentally
  // disadvantages thin edges over thick interiors.
  vec2 capillary = -gradPaper * u_capillaryGain * wetGate * dtScale;
  vec2 backrun = gradWet * u_backrunStrength * wetGate * dtScale;
  // Outward water-spread. Coefficient tied to backrunStrength with a
  // 0.5 ratio so a brush authored for strong blooms still looks like
  // a backrun, not a gentle bleed — backrun dominates at peak but the
  // outward term shaves off the "center pool" that earlier versions
  // tended to produce in the soft-bloom parity swatch.
  vec2 outward = -gradWater * u_backrunStrength * 0.5 * wetGate * dtScale;
  vec2 vNext = v * clamp(u_damping, 0.0, 1.0) + capillary + backrun + outward;

  // Wet-edge cohesion. Discrete 5-point Laplacian of wetness reuses the
  // four wL/wR/wU/wD samples already loaded for gradWet (no extra texture
  // taps). |Lap| spikes at the wet front where wetness is locally
  // bulging or pinching; multiplying by u_surfaceTension gives a
  // velocity damping factor that smooths high-curvature regions back
  // toward the bulk shape. Capped at 0.85 so the front can never be
  // fully frozen — capillary transport stays alive even at peak
  // cohesion. At u_surfaceTension=0 the factor collapses to 1.0 and
  // vNext is unchanged (matches pre-Phase 3 behaviour byte-for-byte
  // when the param defaults to 0).
  float lapWet = (wL + wR + wU + wD) - 4.0 * wetness;
  float cohesion = clamp(u_surfaceTension * abs(lapWet) * 12.0, 0.0, 0.85);
  vNext *= (1.0 - cohesion);

  // Reflective wet/dry boundary: suppress velocity components that would
  // push pigment across a dry neighbour.
  vec2 d1 = u_texelSize;
  float wetL = sampleWetness(v_uv - vec2(d1.x, 0.0));
  float wetR = sampleWetness(v_uv + vec2(d1.x, 0.0));
  float wetU = sampleWetness(v_uv - vec2(0.0, d1.y));
  float wetD = sampleWetness(v_uv + vec2(0.0, d1.y));
  // Damp (rather than hard-clamp) outgoing components toward dry neighbours.
  float openL = cellWeight(wetL);
  float openR = cellWeight(wetR);
  float openU = cellWeight(wetU);
  float openD = cellWeight(wetD);
  if (vNext.x < 0.0) vNext.x *= openL;
  if (vNext.x > 0.0) vNext.x *= openR;
  if (vNext.y < 0.0) vNext.y *= openU;
  if (vNext.y > 0.0) vNext.y *= openD;

  // Cap per-tick speed to 2 texels/tick so advect's bilinear sample stays
  // within stable territory. Beyond that the sim develops gridded
  // artefacts as the advect sample wraps around texel neighbours.
  float speed = length(vNext);
  float maxSpeed = 2.0;
  if (speed > maxSpeed) vNext *= (maxSpeed / speed);
  outVelocity = vec4(vNext, 0.0, 1.0);
}
`

/**
 * Semi-Lagrangian advection pass. For each texel in the output (pigmentB),
 * back-trace along the velocity field by dt, sample pigmentA at that
 * point, and write. Pigment "flows" toward where the velocity field
 * points. Bilinear sampling smooths the transported values so pigment
 * spreads naturally rather than jumping texel-to-texel.
 *
 * dt here is the tick's millisecond delta scaled by 1/16 so the
 * per-tick pixel displacement matches what capillary built. Advecting by
 * velocity·dt/16 keeps sub-pixel motion stable: velocity = 1 tex/tick →
 * back-trace of 1 texel per tick.
 */
export const WET_ADVECT_VERT = /* glsl */`#version 300 es
precision highp float;

in vec2 a_position;
out vec2 v_uv;

void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`

export const WET_ADVECT_FRAG = /* glsl */`#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_pigmentA;
uniform sampler2D u_velocity;
uniform sampler2D u_wetMap;
uniform vec2 u_texelSize;
uniform float u_cellMode;      // 0 = natural, 1 = geometric
uniform float u_cellThreshold; // wetness threshold
uniform float u_cellSoftness;  // transition width
uniform float u_cellDepth;     // geometric gate strength
uniform float u_dtMs;

float cellWeight(float wetness) {
  float t = clamp(u_cellThreshold, 0.0, 1.0);
  float s = max(u_cellSoftness, 0.001);
  float soft = smoothstep(t - s, t + s, wetness);
  // Keep a small permeability floor in natural mode so raising threshold
  // tightens flow without fully freezing pigment transport.
  soft = max(soft, 0.08);
  float hard = mix(1.0, step(t, wetness), clamp(u_cellDepth, 0.0, 1.0));
  return mix(soft, hard, step(0.5, u_cellMode));
}

void main() {
  vec4 c = texture(u_pigmentA, v_uv);
  vec2 v = texture(u_velocity, v_uv).rg;
  // Back-trace: the new texel "came from" its old position one step ago
  // in the direction opposite the flow. Converting texels-per-tick
  // velocity to UV displacement.
  float dtScale = clamp(u_dtMs / 16.0, 0.1, 4.0);
  vec2 srcUv = v_uv - v * u_texelSize * dtScale;
  float srcWet = texture(u_wetMap, srcUv).g;
  float wetBlend = cellWeight(srcWet);
  fragColor = mix(c, texture(u_pigmentA, srcUv), wetBlend);
}
`

/**
 * Debug-view pass. Samples the sim's internal state (wetMap, velocity,
 * pigmentA) and paints it into an RGBA8 target so the visual-tests panel
 * can capture what the diffusion/capillary/evaporate chain is actually
 * doing. Not part of the render path — invoked by `bakeWetDebugView` to
 * replace a tile's baked content with a diagnostic image.
 *
 * Channels:
 *   - wetness:    wetMap.g (paper moisture)        → magenta ramp
 *   - water:      wetMap.r (standing water)        → cyan ramp
 *   - velocity:   |velocity|, dir(velocity)        → hue+magnitude
 *   - mass:       pigmentA.a (accumulated mass)    → white ramp
 *   - edge-factor: local wetness vs neighbours     → red ramp
 *   - mask-mismatch: wetMap.g vs pigmentA.a mass   → red where wet without
 *                 pigment (phantom boundary), green where pigment without
 *                 wetness (isolated island), yellow where both coincide.
 */
export const WET_DEBUG_VIEW_VERT = /* glsl */`#version 300 es
precision highp float;

in vec2 a_position;
out vec2 v_uv;

void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`

export const WET_DEBUG_VIEW_FRAG = /* glsl */`#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_wetMap;
uniform sampler2D u_velocity;
uniform sampler2D u_pigmentA;
uniform vec2 u_texelSize;
// 0 = wetness, 1 = water, 2 = velocity, 3 = mass, 4 = edge-factor,
// 5 = mask-mismatch
uniform int u_channel;
uniform float u_edgeDarkening;

void main() {
  if (u_channel == 0) {
    float w = texture(u_wetMap, v_uv).g;
    // Magenta ramp so wetness reads distinct from raw pigment.
    fragColor = vec4(w, 0.0, w, 1.0);
    return;
  }
  if (u_channel == 1) {
    float r = texture(u_wetMap, v_uv).r;
    fragColor = vec4(0.0, r, r, 1.0);
    return;
  }
  if (u_channel == 2) {
    vec2 v = texture(u_velocity, v_uv).rg;
    float mag = clamp(length(v) * 0.5, 0.0, 1.0);
    // Encode direction as hue via a cheap two-axis split; magnitude is alpha.
    float ax = v.x * 0.5 + 0.5;
    float ay = v.y * 0.5 + 0.5;
    fragColor = vec4(ax * mag, ay * mag, (1.0 - ax) * mag, mag);
    return;
  }
  if (u_channel == 3) {
    float m = texture(u_pigmentA, v_uv).a;
    float t = clamp(m * 0.5, 0.0, 1.0);
    fragColor = vec4(t, t, t, 1.0);
    return;
  }
  if (u_channel == 4) {
    // Mirror the evaporate shader's edge-factor formula exactly so this
    // channel is a ground-truth view of what drives the secondary
    // edge-darkening bias. Coefficient must stay in lockstep with
    // WET_EVAPORATE_FRAG's edgeBoost (0.6 after the Phase 3 demotion
    // from 2.0). A mismatched gain would overstate the rim by 3x+ and
    // defeat the whole point of the diagnostic.
    float wc = texture(u_wetMap, v_uv).g;
    float wl = texture(u_wetMap, v_uv - vec2(u_texelSize.x, 0.0)).g;
    float wr = texture(u_wetMap, v_uv + vec2(u_texelSize.x, 0.0)).g;
    float wu = texture(u_wetMap, v_uv - vec2(0.0, u_texelSize.y)).g;
    float wd = texture(u_wetMap, v_uv + vec2(0.0, u_texelSize.y)).g;
    float neigh = (wl + wr + wu + wd) * 0.25;
    float edge = clamp((wc - neigh) / max(wc, 1e-3), 0.0, 1.0);
    float boost = edge * clamp(u_edgeDarkening, 0.0, 1.0) * 0.6;
    fragColor = vec4(boost, 0.0, 0.0, 1.0);
    return;
  }
  // mask-mismatch: show where wet-sim "thinks" paint should live vs. where
  // pigment actually landed. Red = wet map says wet, pigment missing.
  // Green = pigment is present but the wet map has dried below threshold
  // (silhouette "stuck" without moisture to let it move). Yellow = both.
  float wet = texture(u_wetMap, v_uv).g;
  float mass = texture(u_pigmentA, v_uv).a;
  float phantom = step(0.08, wet) * (1.0 - smoothstep(0.0, 0.06, mass));
  float island = step(0.12, mass) * (1.0 - smoothstep(0.0, 0.05, wet));
  fragColor = vec4(phantom, island, 0.0, max(phantom, island));
}
`

/**
 * Front-coupled pigment deposition pass. The previous edge-darkening
 * mechanism (evaporate.frag's `edgeBoost`) only biased drying rate — so
 * the rim look came indirectly from a wetMap gradient and didn't deposit
 * any actual pigment at the silhouette. This pass fixes that: at a
 * receding wet front (wetness-gradient magnitude high) with meaningful
 * local mass, accumulate a little extra pigment into pigmentA. Physically:
 * evaporating water can't carry suspended pigment over the dry neighbour,
 * so it deposits there — the Curtis 1997 boundary-layer behaviour.
 *
 * Reads pigmentA + wetMap, writes pigmentB (same-format ping-pong) so the
 * caller swaps after this pass. Because we multiply pig.rgb and pig.a by
 * the same factor, K_eff is unchanged — only thickness rises, which the
 * K-M compositor renders as a darker rim that tracks the visible pigment
 * silhouette (not the wetMap).
 */
export const WET_EDGE_DEPOSIT_VERT = /* glsl */`#version 300 es
precision highp float;

in vec2 a_position;
out vec2 v_uv;

void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`

export const WET_EDGE_DEPOSIT_FRAG = /* glsl */`#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_pigmentA;
uniform sampler2D u_wetMap;
uniform sampler2D u_paperTexture;
uniform int u_paperReady;
uniform vec2 u_documentSize;
uniform float u_paperScale;
uniform vec2 u_texelSize;
uniform float u_edgeDarkening;   // 0..1 user slider
uniform float u_rimIntensity;    // scale on the per-pass mass boost
uniform float u_rimWidth;        // smoothstep band width on gradient magnitude
uniform float u_granulation;     // 0..1 paper-trough sedimentation deposit
uniform float u_dtMs;

const float EDGE_DEPOSIT_PAPER_PITCH_PX = 256.0;

void main() {
  vec4 pig = texture(u_pigmentA, v_uv);
  // No pigment means nothing to deposit. Leave the texel alone so the
  // pass is strictly additive on inhabited pixels. Run when either the
  // edge-darkening rim or the granulation term is active — both share
  // the front-coupled drying mechanism.
  bool rimOn = u_edgeDarkening > 0.001;
  bool granOn = u_granulation > 0.001 && u_paperReady == 1;
  if (pig.a < 0.01 || (!rimOn && !granOn)) { fragColor = pig; return; }

  // Central-difference wetness gradient. The magnitude spikes where the
  // drying front is receding, which is exactly the band where the real
  // watercolor boundary-layer deposition happens.
  float wC = texture(u_wetMap, v_uv).g;
  float wL = texture(u_wetMap, v_uv - vec2(u_texelSize.x, 0.0)).g;
  float wR = texture(u_wetMap, v_uv + vec2(u_texelSize.x, 0.0)).g;
  float wU = texture(u_wetMap, v_uv - vec2(0.0, u_texelSize.y)).g;
  float wD = texture(u_wetMap, v_uv + vec2(0.0, u_texelSize.y)).g;
  vec2 gradWet = vec2(wR - wL, wD - wU) * 0.5;
  float gradMag = length(gradWet);

  // Rim factor: smooth ramp on gradient magnitude × user slider. The
  // smoothstep band width is exposed as u_rimWidth so tuning can
  // trade crispness (narrow band, high contrast) against softness
  // (wide band, subtle boost). The default values come from the
  // renderer side so preset authors can override without touching
  // the shader.
  float rimBand = max(u_rimWidth, 0.005);
  float rimCurve = smoothstep(rimBand * 0.25, rimBand, gradMag);
  // Only deposit where there is still some water left — dry cells get
  // no further motion, and the deposition physics requires water to
  // actually be receding. Using wC directly (not the smooth gate from
  // the transport passes) so the rim can persist even once the cell's
  // wetness has dropped into the transition band.
  float stillWet = smoothstep(0.01, 0.12, wC);

  // Wet-on-dry gate: a wetness gradient also exists between two
  // actively-wet regions (e.g. a stroke doubling back into its own
  // wet area, or two overlapping stamps with slightly different
  // wetness levels), but no rim should form there — physically,
  // there's no drying boundary, just two pools at different depths.
  // Require at least one neighbour to be near-dry paper so the rim
  // fires only at genuine wet→dry transitions.
  float minNeighborWet = min(min(wL, wR), min(wU, wD));
  float wetOnDryGate = 1.0 - smoothstep(0.02, 0.10, minNeighborWet);

  float dtScale = clamp(u_dtMs / 16.0, 0.1, 4.0);
  // Rim term: multiplicative on existing mass, gated by rimCurve so it
  // only fires inside the narrow band where the wetness gradient peaks
  // (the receding wet front). Each texel sits in that band briefly as
  // the front sweeps past, so cumulative compounding is bounded by
  // front-traversal time, not by the full drying window. wetOnDryGate
  // additionally suppresses the rim where the gradient runs between
  // two wet regions instead of into dry paper.
  float rimBoost = rimCurve * stillWet * wetOnDryGate
    * clamp(u_edgeDarkening, 0.0, 1.0)
    * dtScale;

  // Granulation: paper-trough texture revealed by sedimenting pigment.
  // Was previously folded into rimBoost as a multiplicative term, but
  // unlike the rim it has no gradient gate — it fires across the entire
  // wet body for the entire drying window. Multiplied per tick, that
  // compounded any wash to alpha=1 regardless of opacity / dilution /
  // pigment-load settings. Switching to an additive deposit keeps the
  // paper-texture readout (troughs darken, peaks don't) while bounding
  // total contribution by the per-tick rate × drying-window length.
  float granDeposit = 0.0;
  if (granOn) {
    float scale = max(u_paperScale, 0.01);
    vec2 puv = (v_uv * u_documentSize) * scale / EDGE_DEPOSIT_PAPER_PITCH_PX;
    float h = texture(u_paperTexture, puv).r;
    // 1 - h: troughs read 1, peaks read 0. Power-of-2 sharpens the
    // bias so the speckle reads as "valley pooling", not a uniform
    // wash of extra mass.
    float trough = (1.0 - clamp(h, 0.0, 1.0));
    trough = trough * trough;
    // 0.015 per-tick coefficient: at granulation=0.25 over a 60-tick
    // drying window, the deepest troughs accumulate ~0.225 mass —
    // visible paper texture without driving K-M alpha toward 1.
    granDeposit = trough * stillWet * clamp(u_granulation, 0.0, 1.0) * dtScale * 0.015;
  }

  // Cap per-pass rim boost so successive ticks don't compound into a
  // runaway halo. 0.10 baseline = "at most +10 percent mass per tick
  // at the peak texel". u_rimIntensity scales the cap directly so a
  // power-user knob of 2.0 means "let the rim go up to +20 percent
  // per tick"; values below 1.0 ratchet the ceiling down for subtler
  // rims. Hard cap at 1.0 prevents a single bad tick from depositing
  // unbounded mass even at very high rimIntensity values.
  float maxBoost = clamp(0.10 * max(u_rimIntensity, 0.0), 0.0, 1.0);
  float factor = 1.0 + min(rimBoost, maxBoost);
  // Cap accumulated mass to stay safely inside fp16 range. pigmentA is
  // RGBA16F (max ~65504); without this cap a wide brush + many drying ticks
  // can drive pig.a past fp16 max while pig.rgb (smaller for K<1 colours
  // like purple) stays finite, collapsing K = pig.rgb / pig.a to ~0. The
  // K-M compositor then renders K=0 as pure white (R = (1-Rg)/(1-Rg) = 1),
  // which gets baked into the substrate and propagates via rewetting —
  // visible as the late-drying white-spread "infection" on overlapping
  // saturated strokes. effFactor scales rgb by the SAME ratio as the
  // capped alpha so the K invariant is preserved (granDeposit inherits
  // the existing K_eff at this texel — granulation is the same pigment
  // settling further, not a new colour).
  const float MAX_MASS = 32.0;
  float newAlpha = min(pig.a * factor + granDeposit, MAX_MASS);
  float effFactor = newAlpha / pig.a;
  fragColor = vec4(pig.rgb * effFactor, newAlpha);
}
`

export const KM_COMPOSITE_VERT = /* glsl */`#version 300 es
precision highp float;

in vec2 a_position;
out vec2 v_uv;

void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`

/**
 * K-M compositor. Reads accumulated (K·c, c) from pigmentA, reconstructs K_eff
 * and thickness, samples the layer substrate (RGBA8, sRGB), linearizes it, and
 * applies the two-layer K-M substrate equation per channel. S is assumed to be
 * 1 (single-constant) in Phase 1; later phases store S separately.
 *
 * When accumulated mass is below a small epsilon, the output is the substrate
 * unmodified — so dry regions of a wet layer still display their prior paint.
 */
export const KM_COMPOSITE_FRAG = /* glsl */`#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_pigmentA;   // (Kr·c, Kg·c, Kb·c, c)
uniform sampler2D u_substrate;  // dry layer RGBA8 (sRGB, premultiplied alpha)
uniform vec4 u_paperRgba;       // paper tint shown through transparent substrate
uniform float u_thicknessScale; // maps accumulated mass to visual thickness
uniform int u_bakeOverSubstrate; // 1: composite wet output over dry substrate
// Paper modulates the FINAL alpha so grain reads through heavy washes too,
// not just thin deposits. The deposit shader already throttles per-stamp
// mass by paper height; this second pass is the "grain still visible at
// saturation" signature that rough watercolor paper imparts.
uniform sampler2D u_paperTexture;
uniform int u_paperReady;
uniform float u_paperScale;
uniform float u_paperGrainStrength;
uniform vec2 u_documentSize;
// Pigment density scales K absorption — higher density means the same
// pigment mass casts a stronger shadow over the substrate. The physical
// correlate is concentrated vs. diluted paint: same drop on paper, different
// K per unit mass. Also scales the thickness exponent slightly so dense
// paint lays down more stain per pass.
uniform float u_pigmentDensity;

const float EPS = 1e-4;
const float PAPER_PITCH_PX = 256.0;

float srgbToLinear(float c) {
  return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4);
}

float linearToSrgb(float c) {
  return c <= 0.0031308 ? c * 12.92 : 1.055 * pow(c, 1.0 / 2.4) - 0.055;
}

vec3 linRgb(vec3 c) { return vec3(srgbToLinear(c.r), srgbToLinear(c.g), srgbToLinear(c.b)); }
vec3 srgbRgb(vec3 c) { return vec3(linearToSrgb(c.r), linearToSrgb(c.g), linearToSrgb(c.b)); }

// Kubelka–Munk reflectance of a finite layer (K,S per channel) over substrate
// Rg, thickness t. S fixed at 1.0 in Phase 1 so the shader just needs K.
float kmOverSubstrate(float K, float Rg, float t) {
  float a = 1.0 + K;
  float b = sqrt(max(K * K + 2.0 * K, 0.0));
  float bt = clamp(b * t, 0.0, 20.0);
  float sinhBt = sinh(bt);
  float coshBt = cosh(bt);
  // Standard K-M substrate equation:
  //   R = (1 - Rg·(a - b·cot(b·S·t))) / (a - Rg + b·cot(b·S·t))
  // Expressed with cotBt = cosh/sinh so finite layers converge to R_inf as
  // thickness grows.
  float denSinh = max(sinhBt, EPS);
  float cotBt = coshBt / denSinh;
  float num = 1.0 - Rg * (a - b * cotBt);
  float den = a - Rg + b * cotBt;
  if (abs(den) < EPS) return clamp(1.0 + K - b, 0.0, 1.0);
  return clamp(num / den, 0.0, 1.0);
}

void main() {
  vec4 pig = texture(u_pigmentA, v_uv);
  vec4 sub = texture(u_substrate, v_uv);

  // Defensive cap: pigmentA is RGBA16F (max ~65504). Additive deposit
  // blending of many overlapping stamps (gl.blendFunc(ONE, ONE)) plus the
  // multiplicative WET_EDGE_DEPOSIT boost can saturate pig.a to fp16 max
  // while pig.rgb stays finite for K<1 colours, which makes K = rgb/a
  // collapse to 0 and renders as pure white through the K-M math below.
  // Cap here so the compositor produces a sane K even if upstream lets
  // mass run away. Scale rgb by the same ratio to preserve K.
  const float MAX_MASS = 32.0;
  if (pig.a > MAX_MASS) {
    pig.rgb *= MAX_MASS / pig.a;
    pig.a = MAX_MASS;
  }

  float mass = pig.a;
  if (mass < EPS) {
    // No wet pigment at this pixel — pass the substrate through unchanged.
    // CRITICAL: layer textures store premultiplied RGBA, and the previous
    // version here re-encoded sub.rgb through an sRGB→linear→sRGB round
    // trip as if the rgb were non-premultiplied. That mapped a 0.5-alpha
    // white stroke stored as (0.5, 0.5, 0.5, 0.5) into (0.40, 0.40, 0.40,
    // 0.5) — a visible grey halo on every classic stamp sitting on a
    // wet-sim layer (user-reported on sketch/white strokes after a
    // watercolor had activated wet-sim on the layer).
    fragColor = sub;
    return;
  }

  // Substrate reflectance for the K-M math: un-premultiply so the wet
  // pigment sees the real color underneath, then mix with the paper tint
  // weighted by substrate coverage. At sub.a == 0 the substrate reveals
  // paper; at sub.a == 1 it is fully opaque classic paint.
  vec3 subRgbUnpremul = sub.a > EPS ? sub.rgb / sub.a : vec3(0.0);
  vec3 subLinearRgb = mix(linRgb(u_paperRgba.rgb), linRgb(subRgbUnpremul), sub.a);

  vec3 K = pig.rgb / max(mass, EPS);     // K_eff per channel
  // Defensive K cap. If anything upstream lets pig.rgb saturate to fp16
  // +Inf (additive accumulation of high-K colours like pure black, where
  // ksFromReflectance produces K~5000), K = rgb/mass collapses to Inf,
  // K-M math yields NaN, and hardware clamping gives pure black — which
  // bakes into substrate and propagates the same way the K=0 white case
  // did before MAX_MASS. K=64 already produces R~0; clamping here is
  // visually neutral and prevents the runaway.
  const float MAX_K = 64.0;
  K = min(K, vec3(MAX_K));
  // Density scales K quadratically — same pigment mass absorbs more light
  // per unit thickness at higher concentrations. At density 0.3 absorption
  // drops ~10× vs. nominal (light wash reads transparent); at density 2.0
  // it rises 4× (dense paint reads as thick opaque pigment).
  float density = max(u_pigmentDensity, 0.01);
  K *= density * density;
  float thickness = mass * u_thicknessScale;

  vec3 R = vec3(
    kmOverSubstrate(K.r, subLinearRgb.r, thickness),
    kmOverSubstrate(K.g, subLinearRgb.g, thickness),
    kmOverSubstrate(K.b, subLinearRgb.b, thickness)
  );
  vec3 outRgb = srgbRgb(R);
  // Thickness-driven coverage: thin deposits (paper valleys, stroke
  // edges, low pigment load) let the substrate show through. We use
  // 1 - exp(-k·m) so alpha keeps growing toward 1 without hard
  // saturation. A gentler k (0.7 vs the previous 3.0) keeps the
  // pigment-load and density sweeps visibly monotonic across the
  // tile's mass range — at k=3 the curve hit alpha≈1 by mass=2 and
  // every tile beyond pigmentLoad=0.5 looked identical.
  float outA = 1.0 - exp(-mass * 0.7);

  // Paper-grain pass: modulate alpha by paper height so the grain reads
  // through even heavy washes (rough paper's peaks/valleys remain visible on
  // a 100% load). We raise h to a power before mixing so the contrast
  // between peaks and valleys is stronger than the paper texture's raw
  // dynamic range — otherwise the difference between "peaks at 1.0" and
  // "valleys at 0.6" on a hot-press sheet washes out at the compositor.
  if (u_paperReady == 1 && u_paperGrainStrength > 0.001) {
    float scale = max(u_paperScale, 0.01);
    vec2 puv = (v_uv * u_documentSize) * scale / PAPER_PITCH_PX;
    float h = texture(u_paperTexture, puv).r;
    float sharp = pow(h, 2.2);
    float paperMask = mix(1.0, sharp, clamp(u_paperGrainStrength, 0.0, 1.0));
    outA *= paperMask;
  }
  vec4 wet = vec4(outRgb * outA, outA);
  if (u_bakeOverSubstrate == 1) {
    // Compose wet result over the layer's existing premultiplied substrate.
    fragColor = wet + sub * (1.0 - wet.a);
    return;
  }
  fragColor = wet;
}
`
