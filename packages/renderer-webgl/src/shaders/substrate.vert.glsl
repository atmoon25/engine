#version 300 es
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
