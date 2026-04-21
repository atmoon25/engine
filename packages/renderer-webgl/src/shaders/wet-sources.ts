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

uniform vec2 u_documentSize;

out vec2 v_uv;
out vec2 v_docPos;
out vec4 v_km;

void main() {
  float radius = a_size * 0.5;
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
  v_km = a_km;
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

${PAPER_PITCH_SOURCE}

out vec4 fragColor;

float srgbToLinearChan(float c) {
  return c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4);
}

vec3 linRgb3(vec3 c) {
  return vec3(srgbToLinearChan(c.r), srgbToLinearChan(c.g), srgbToLinearChan(c.b));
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
  float outMass = stampMass * coverage * paper;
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

uniform sampler2D u_pigmentA;
uniform float u_wetness;   // brush wetness param (0..1)
uniform float u_flow;      // brush flow — adds to standing water R channel

void main() {
  vec4 pig = texture(u_pigmentA, v_uv);
  float hasMass = step(0.005, pig.a);
  // R = standing water depth, scales with brush flow so a washy brush
  // pools more. G = paper moisture, scales with brush wetness directly.
  outWet = vec4(hasMass * u_flow, hasMass * u_wetness, 0.0, 1.0);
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

void main() {
  vec4 c = texture(u_pigmentA, v_uv);
  float wetness = texture(u_wetMap, v_uv).g;
  // Drying / dry regions don't diffuse. Below a small threshold the
  // Jacobi step would smear pigment into paper-dry neighbourhoods
  // (losing the silhouette) so we keep it off until water is present.
  if (wetness < 0.01 || u_diffuseRate < 0.001) { fragColor = c; return; }

  vec2 d = u_texelSize * max(u_capillaryRadius, 0.5);
  // Use a high wetness cutoff so bilinear filtering at the wet/dry boundary
  // does not treat mostly-dry texels as valid diffusion neighbours.
  const float WET_EPS = 0.5;
  vec4 l = texture(u_pigmentA, v_uv - vec2(d.x, 0.0));
  vec4 r = texture(u_pigmentA, v_uv + vec2(d.x, 0.0));
  vec4 u = texture(u_pigmentA, v_uv - vec2(0.0, d.y));
  vec4 dn = texture(u_pigmentA, v_uv + vec2(0.0, d.y));
  float wl = step(WET_EPS, texture(u_wetMap, v_uv - vec2(d.x, 0.0)).g);
  float wr = step(WET_EPS, texture(u_wetMap, v_uv + vec2(d.x, 0.0)).g);
  float wu = step(WET_EPS, texture(u_wetMap, v_uv - vec2(0.0, d.y)).g);
  float wd = step(WET_EPS, texture(u_wetMap, v_uv + vec2(0.0, d.y)).g);
  float wsum = wl + wr + wu + wd;
  vec4 avg = (wsum > 0.0) ? ((l * wl + r * wr + u * wu + dn * wd) / wsum) : c;

  // Mix toward local neighbourhood average, weighted by wetness × rate.
  float k = clamp(u_diffuseRate * wetness, 0.0, 0.5);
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
uniform float u_dtMs;         // frame delta in milliseconds

void main() {
  vec4 w = texture(u_wetMap, v_uv);
  // Convert ms to a per-frame decay. The 0.0015 constant tunes the rate
  // so dryingRate=0.3 dries an initial wetness of 1.0 over ~5 seconds
  // at 60fps, matching a "mid-tick" watercolor feel.
  float decay = clamp(u_dryingRate * u_dtMs * 0.0015, 0.0, 1.0);
  float water = max(w.r - decay, 0.0);
  // Paper-held moisture (G) drains more slowly than standing water (R)
  // because paper fibres hold water longer — keeps the diffusion pass
  // active through the late drying phase.
  float wetness = max(w.g - decay * 0.5, 0.0);
  outWet = vec4(water, wetness, 0.0, 1.0);
}
`

/**
 * Edge-darken post-pass. Runs once per stroke finalize. Samples pigmentA,
 * computes the gradient magnitude of accumulated mass (5-tap), and adds a
 * fraction of the center sample's pigment back on top. The effect: strokes
 * that drop from "fully loaded" interior to "empty" at the silhouette gain
 * a dark rim — the classic watercolor edge-darkening signature that Curtis
 * 1997's shallow-water solver produces via capillary deposition at the
 * wetness-gradient boundary. We approximate it statelessly in Phase 2 using
 * mass gradient as a proxy for wetness gradient; Phase 3 wires the real
 * wetness channel and this pass becomes a continuous update.
 */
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
uniform float u_dtMs;

const float PAPER_PITCH_PX = 256.0;

vec2 sampleVel(vec2 uv) {
  return texture(u_velocity, uv).rg;
}

float sampleWetness(vec2 uv) {
  return texture(u_wetMap, uv).g;
}

float samplePaper(vec2 uv) {
  if (u_paperReady == 0) return 0.0;
  float scale = max(u_paperScale, 0.01);
  vec2 puv = (uv * u_documentSize) * scale / PAPER_PITCH_PX;
  return texture(u_paperTexture, puv).r;
}

void main() {
  float wetness = sampleWetness(v_uv);
  vec2 v = sampleVel(v_uv);
  // Outside the wet region: decay aggressively and output. Keeps velocity
  // from leaking outside the stroke footprint where there's no water to
  // support it.
  if (wetness < 0.005) {
    outVelocity = vec4(v * 0.5, 0.0, 1.0);
    return;
  }

  // Gradient of paper height (central differences over a 3-texel span so
  // sub-paper-tile variation registers without tiny per-pixel noise).
  vec2 d3 = u_texelSize * 3.0;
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

  // Scale to pixels-per-tick using dtMs so capillary speed is framerate-
  // independent. The tuning constants are chosen so at dt=16ms the
  // strongest flow is ~1 texel/tick — advect then moves pigment at a
  // visible rate without overshooting and introducing feedback.
  float dtScale = clamp(u_dtMs / 16.0, 0.1, 4.0);
  vec2 capillary = -gradPaper * u_capillaryGain * wetness * dtScale;
  vec2 backrun = gradWet * u_backrunStrength * dtScale;
  vec2 vNext = v * clamp(u_damping, 0.0, 1.0) + capillary + backrun;

  // Reflective wet/dry boundary: suppress velocity components that would
  // push pigment across a dry neighbour.
  vec2 d1 = u_texelSize;
  float wetL = sampleWetness(v_uv - vec2(d1.x, 0.0));
  float wetR = sampleWetness(v_uv + vec2(d1.x, 0.0));
  float wetU = sampleWetness(v_uv - vec2(0.0, d1.y));
  float wetD = sampleWetness(v_uv + vec2(0.0, d1.y));
  const float WET_WALL_EPS = 0.5;
  if (wetL < WET_WALL_EPS && vNext.x < 0.0) vNext.x = 0.0;
  if (wetR < WET_WALL_EPS && vNext.x > 0.0) vNext.x = 0.0;
  if (wetU < WET_WALL_EPS && vNext.y < 0.0) vNext.y = 0.0;
  if (wetD < WET_WALL_EPS && vNext.y > 0.0) vNext.y = 0.0;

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
uniform float u_dtMs;

void main() {
  vec4 c = texture(u_pigmentA, v_uv);
  vec2 v = texture(u_velocity, v_uv).rg;
  // Back-trace: the new texel "came from" its old position one step ago
  // in the direction opposite the flow. Converting texels-per-tick
  // velocity to UV displacement.
  float dtScale = clamp(u_dtMs / 16.0, 0.1, 4.0);
  vec2 srcUv = v_uv - v * u_texelSize * dtScale;
  float srcWet = texture(u_wetMap, srcUv).g;
  fragColor = srcWet < 0.5 ? c : texture(u_pigmentA, srcUv);
}
`

export const WET_EDGE_DARKEN_VERT = /* glsl */`#version 300 es
precision highp float;

in vec2 a_position;
out vec2 v_uv;

void main() {
  v_uv = a_position * 0.5 + 0.5;
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`

export const WET_EDGE_DARKEN_FRAG = /* glsl */`#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_pigmentA;
uniform vec2 u_texelSize;
uniform float u_edgeDarkening; // 0 = off, 1 = full

void main() {
  vec4 c = texture(u_pigmentA, v_uv);
  if (u_edgeDarkening < 0.001) { fragColor = c; return; }
  if (c.a < 1e-4) { fragColor = c; return; }

  // Sample at a wide radius (≈8 texels) so the dark rim covers enough
  // pixels to read at typical stroke scales. A 3-texel sample produced
  // a single-pixel ring that vanished in row-crop screenshots; at 8-
  // texel offset the depression catches the outer transition band of
  // a 30-50px stroke and the K boost lays down a band wide enough to
  // see without scaling.
  vec2 d3 = u_texelSize * 8.0;
  float lm = texture(u_pigmentA, v_uv - vec2(d3.x, 0.0)).a;
  float rm = texture(u_pigmentA, v_uv + vec2(d3.x, 0.0)).a;
  float um = texture(u_pigmentA, v_uv - vec2(0.0, d3.y)).a;
  float dm = texture(u_pigmentA, v_uv + vec2(0.0, d3.y)).a;

  float avg = (lm + rm + um + dm) * 0.25;
  // Inside the falling edge, center > outer neighbours: drop is big.
  // Deep interior: center == neighbours: drop ~ 0.
  // Outside the silhouette: already gated by c.a check.
  float drop = max(c.a - avg, 0.0);
  float depression = drop / max(c.a, 1e-3);   // 0..1 normalised
  // Low threshold + wide upper end so the dark zone is several texels wide
  // instead of a single-pixel ring — the visible silhouette rim needs
  // enough area to register over the K-M compositor's alpha falloff.
  float amount = smoothstep(0.02, 0.45, depression) * clamp(u_edgeDarkening, 0.0, 1.0);
  amount = min(amount, 2.0);

  // Boost K (rgb channels) DISPROPORTIONATELY to mass (alpha channel): K_eff
  // at edges rises without mass running away. In the compositor,
  // K_eff = rgb/mass, so a 3× rgb boost with unchanged mass triples K at
  // the silhouette — darker color (Curtis' capillary deposition signature)
  // even when the interior is already at R_inf. Without this the edge just
  // accumulates more "paint" but at the same absorption strength, so the
  // final color is identical to the interior once K-M saturates.
  fragColor = vec4(c.rgb * (1.0 + amount * 3.0), c.a * (1.0 + amount * 0.3));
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
