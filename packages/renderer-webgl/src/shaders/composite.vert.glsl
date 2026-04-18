#version 300 es
precision highp float;

in vec2 a_corner;     // -1..1 quad
out vec2 v_uv;

void main() {
  v_uv = a_corner * 0.5 + 0.5;
  gl_Position = vec4(a_corner, 0.0, 1.0);
}
