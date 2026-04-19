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
  v_km = a_km;
}
`

export const WET_DEPOSIT_FRAG = /* glsl */`#version 300 es
precision highp float;

in vec2 v_uv;
in vec4 v_km;

uniform float u_hardness;

out vec4 fragColor;

void main() {
  float d = length(v_uv);
  if (d > 1.0) discard;
  float inner = clamp(u_hardness, 0.0, 1.0);
  float coverage = 1.0 - smoothstep(inner, 1.0, d);
  if (coverage < 0.001) discard;
  // v_km carries (Kr, Kg, Kb, mass). Multiply the whole tuple by coverage so
  // shader output per fragment is (c·coverage·K, c·coverage). Additive blend
  // then sums to (sum c·K, sum c). Compositor reconstructs K_eff = rgb / a.
  fragColor = v_km * coverage;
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

const float EPS = 1e-4;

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

  // Substrate under transparent regions falls back to paper tint (white-ish
  // for standard watercolor paper). Compositing happens in linear-light.
  vec3 subLinearRgb = mix(linRgb(u_paperRgba.rgb), linRgb(sub.rgb), sub.a);
  float subAlpha = max(sub.a, u_paperRgba.a);

  float mass = pig.a;
  if (mass < EPS) {
    fragColor = vec4(srgbRgb(subLinearRgb) * subAlpha, subAlpha);
    return;
  }
  vec3 K = pig.rgb / max(mass, EPS);     // K_eff per channel
  float thickness = mass * u_thicknessScale;

  vec3 R = vec3(
    kmOverSubstrate(K.r, subLinearRgb.r, thickness),
    kmOverSubstrate(K.g, subLinearRgb.g, thickness),
    kmOverSubstrate(K.b, subLinearRgb.b, thickness)
  );
  vec3 outRgb = srgbRgb(R);
  float outA = 1.0;  // wet paint fully covers paper where mass > 0
  fragColor = vec4(outRgb * outA, outA);
}
`
