#version 300 es
precision highp float;

in vec2 v_uv;
in vec4 v_color;

uniform float u_hardness;  // 0..1

out vec4 fragColor;

void main() {
  float r = length(v_uv);
  if (r > 1.0) discard;
  // Soft circle alpha falloff: hardness controls inner plateau radius.
  float inner = clamp(u_hardness, 0.0, 1.0);
  float alpha = 1.0 - smoothstep(inner, 1.0, r);
  fragColor = vec4(v_color.rgb, v_color.a * alpha);
}
