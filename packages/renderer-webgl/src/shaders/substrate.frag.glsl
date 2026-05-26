#version 300 es
precision highp float;

in vec2 v_uv;

uniform sampler2D u_surfaceTexture;
uniform float u_heightStrength;
uniform vec3 u_baseColor;
uniform vec2 u_documentSize;

out vec4 fragColor;

void main() {
  float heightSample = texture(u_surfaceTexture, v_uv).r;
  vec3 color = u_baseColor * (1.0 + u_heightStrength * (heightSample - 0.5));
  fragColor = vec4(clamp(color, 0.0, 1.0), 1.0);
}
