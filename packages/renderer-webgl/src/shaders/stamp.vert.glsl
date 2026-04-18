#version 300 es
precision highp float;

// Per-vertex (unit quad)
in vec2 a_corner;             // -1..1

// Per-instance
in vec2 a_position;            // document-space center (px)
in float a_size;               // diameter (px)
in float a_rotation;           // radians
in vec4 a_color;               // 0..1 (color, alpha)

uniform vec2 u_documentSize;   // px

out vec2 v_uv;
out vec4 v_color;

void main() {
  float radius = a_size * 0.5;
  float c = cos(a_rotation);
  float s = sin(a_rotation);
  vec2 rotated = vec2(a_corner.x * c - a_corner.y * s,
                      a_corner.x * s + a_corner.y * c) * radius;
  vec2 doc = a_position + rotated;
  vec2 ndc = (doc / u_documentSize) * 2.0 - 1.0;
  ndc.y = -ndc.y;
  gl_Position = vec4(ndc, 0.0, 1.0);
  v_uv = a_corner;
  v_color = a_color;
}
