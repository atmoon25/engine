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

uniform float u_hardness;
uniform float u_useTexture;
uniform float u_textureScale;
uniform sampler2D u_texture;

out vec4 fragColor;

void main() {
  float r = length(v_uv);
  if (r > 1.0) discard;
  float inner = clamp(u_hardness, 0.0, 1.0);
  float alpha = 1.0 - smoothstep(inner, 1.0, r);
  if (u_useTexture > 0.5) {
    // Sample a tiling texture based on the stamp's local UV (-1..1).
    // texScale > 1 repeats the pattern inside the stamp, < 1 stretches it.
    vec2 texUv = fract((v_uv * 0.5 + 0.5) * max(u_textureScale, 0.0001));
    float tex = texture(u_texture, texUv).a;
    alpha *= tex;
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
