export const STAMP_VERT = /* glsl */`#version 300 es
precision highp float;

in vec2 a_corner;
in vec2 a_position;
in float a_size;
in float a_rotation;
in float a_aspect;
in vec4 a_color;

uniform vec2 u_documentSize;

out vec2 v_uv;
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
  v_color = a_color;
}
`

export const STAMP_FRAG = /* glsl */`#version 300 es
precision highp float;

in vec2 v_uv;
in vec4 v_color;

// u_shapeKind enum: 0 soft-circle (default), 1 circle (hard), 2 rectangle,
// 3 ring, 4 custom (asset path — Phase 4; falls back to soft-circle for now).
uniform int u_shapeKind;
// u_textureKind enum: 0 none, 1 grain, 2 weave, 3 dots, 4 sampler (asset)
uniform int u_textureKind;
uniform float u_hardness;
uniform float u_textureScale;
uniform sampler2D u_texture;

out vec4 fragColor;

// ---- Procedural texture helpers --------------------------------------------
// Hash and procedural patterns are deterministic per-UV so repeated renders
// produce identical output (important for screenshot-based visual tests).

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float grainAlpha(vec2 uv, float scale) {
  // Pixelated per-cell noise; scale=1 gives ~128 cells across the stamp.
  vec2 p = (uv * 0.5 + 0.5) * 128.0 * max(scale, 0.01);
  return pow(hash12(floor(p)), 1.4);
}

float weaveAlpha(vec2 uv, float scale) {
  // Crosshatch: product of two sine waves, softly thresholded.
  vec2 p = uv * 8.0 * max(scale, 0.01);
  float w = sin(p.x * 3.14159) * sin(p.y * 3.14159);
  return smoothstep(-0.3, 0.4, w);
}

float dotsAlpha(vec2 uv, float scale) {
  // Regular grid of soft dots. Dot radius ~25% of cell so they stay separate.
  vec2 grid = (uv * 0.5 + 0.5) * 6.0 * max(scale, 0.01);
  vec2 cell = fract(grid) - 0.5;
  float d = length(cell);
  return 1.0 - smoothstep(0.2, 0.38, d);
}

void main() {
  // edgeDistance normalises (center=0, shape boundary=1) so hardness and
  // falloff math are shape-agnostic. Discard everything past the boundary
  // so the quad's corner fragments don't leak outside circular shapes.
  float edgeDistance;
  if (u_shapeKind == 2) {
    // Rectangle: Chebyshev distance — quad corners stay inside the shape.
    vec2 ab = abs(v_uv);
    edgeDistance = max(ab.x, ab.y);
  } else {
    // soft-circle, circle, ring, custom-stub: Euclidean distance.
    edgeDistance = length(v_uv);
  }
  if (edgeDistance > 1.0) discard;

  float inner = clamp(u_hardness, 0.0, 1.0);
  float alpha;
  if (u_shapeKind == 1) {
    // Circle (hard edge) — ignore hardness for the silhouette; caller can
    // still get a soft circle by picking soft-circle kind.
    alpha = 1.0;
  } else if (u_shapeKind == 3) {
    // Ring: visible annulus from r=hardness to r=1 with softened edges.
    // Fade in at the inner edge, fade out at the outer edge.
    alpha = smoothstep(inner - 0.05, inner + 0.05, edgeDistance)
          - smoothstep(0.95, 1.0, edgeDistance);
  } else {
    // soft-circle (default), rectangle, custom-stub: hardness controls the
    // fall-off from solid interior to the boundary.
    alpha = 1.0 - smoothstep(inner, 1.0, edgeDistance);
  }

  if (u_textureKind == 1) {
    alpha *= grainAlpha(v_uv, u_textureScale);
  } else if (u_textureKind == 2) {
    alpha *= weaveAlpha(v_uv, u_textureScale);
  } else if (u_textureKind == 3) {
    alpha *= dotsAlpha(v_uv, u_textureScale);
  } else if (u_textureKind == 4) {
    // Tiling sampler for asset-backed textures. Scale > 1 repeats the
    // pattern inside the stamp, < 1 stretches it.
    vec2 texUv = fract((v_uv * 0.5 + 0.5) * max(u_textureScale, 0.0001));
    alpha *= texture(u_texture, texUv).a;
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
uniform float u_strokeOpacity;

out vec4 fragColor;

void main() {
  vec4 src = texture(u_source, v_uv);
  fragColor = vec4(src.rgb, src.a * u_strokeOpacity);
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
