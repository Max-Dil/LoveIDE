uniform float time;
uniform vec2 size;

float heart(vec2 p)
{
  p.x = abs(p.x);
  p.y = 0.45 - p.y;
  if (p.y + p.x > 1.0)
    return length(p - vec2(0.25, 0.75)) - 0.35355;
  vec2 a = p - vec2(0.0, 1.0);
  vec2 b = p - 0.5 * max(p.x + p.y, 0.0);
  return sqrt(min(dot(a, a), dot(b, b))) * sign(p.x - p.y);
}

vec4 effect(vec4 color, Image tex, vec2 uv, vec2 screen)
{
  vec2 p = (screen - 0.5 * size) / size.y * 1.9;
  float beat = 1.0 + 0.05 * pow(0.5 + 0.5 * sin(time * 4.0), 8.0);
  float d = heart(p / beat);

  vec3 blue = vec3(0.17, 0.72, 1.0);
  vec3 pink = vec3(1.0, 0.36, 0.66);
  vec3 tone = mix(blue, pink, 0.5 + 0.5 * sin(p.x * 1.5 + time * 0.6));

  float rings = 0.5 + 0.5 * cos(d * 26.0 - time * 3.0);
  vec3 col = tone * (0.10 + 0.35 * rings * exp(-2.2 * max(d, 0.0)));
  col += tone * 0.05 / (abs(d) + 0.03);
  col = mix(col, mix(pink, vec3(1.0), 0.25 + 0.4 * p.y * -1.0), smoothstep(0.01, -0.01, d));
  return vec4(col, 1.0) * color;
}
