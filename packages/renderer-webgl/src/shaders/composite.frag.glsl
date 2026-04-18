#version 300 es
precision highp float;

in vec2 v_uv;
uniform sampler2D u_source;
uniform float u_strokeOpacity;

out vec4 fragColor;

void main() {
  vec4 src = texture(u_source, v_uv);
  fragColor = vec4(src.rgb, src.a * u_strokeOpacity);
}
