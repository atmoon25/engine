#version 300 es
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
