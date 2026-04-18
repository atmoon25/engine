#version 300 es
precision highp float;

in vec2 a_corner;     // -1..1 quad

uniform vec2 u_documentSize;     // px
uniform vec2 u_viewportSize;     // CSS px
uniform mat3 u_docToViewport;    // 3x3 affine

out vec2 v_uv;

void main() {
  // a_corner spans -1..1 with the doc as the unit quad.
  vec2 docPx = (a_corner * 0.5 + 0.5) * u_documentSize;
  vec3 vp = u_docToViewport * vec3(docPx, 1.0);
  vec2 ndc = (vp.xy / u_viewportSize) * 2.0 - 1.0;
  ndc.y = -ndc.y;
  v_uv = a_corner * 0.5 + 0.5;
  gl_Position = vec4(ndc, 0.0, 1.0);
}
