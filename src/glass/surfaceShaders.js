/**
 * Uygulama geneli Liquid Glass yüzeyleri — WebGL2 gölgelendiricisi
 *
 * u_mode 0 → yüzen panel (üst bar, modal, FAB, bildirim): sayfanın anlık görüntüsünü kırar
 * u_mode 1 → segmentli kontrol: seçim düğmesi; dinlenirken düz/opak, basılınca cama dönüşüp
 *            altındaki etiketleri büyüterek kırar
 *
 * Çıktı önceden çarpılmış alpha'dır (2B tuvale kopyalanır). Koordinatlar tuval pikseli,
 * sol üst orijin, y aşağı.
 */
import { VERT } from './shaders.js';

export { VERT };

export const SURFACE_FRAG = `#version 300 es
precision highp float;
out vec4 o;

uniform int   u_mode;
uniform vec2  u_res;
uniform float u_px;
uniform vec2  u_origin;     // tuvalin görünüm alanındaki sol üstü (CSS px)
uniform vec2  u_vscale;     // ölçeklenmiş öğe (açılış animasyonu) için görünür/gerçek boyut

uniform sampler2D u_src;    // mod 0: sayfa görüntüsü, mod 1: segment etiket katmanı
uniform int   u_hasBg;
uniform vec4  u_bgRect;
uniform float u_bgTexPx;
uniform vec3  u_page;       // görüntü dışı zemin rengi
uniform vec4  u_dim;        // modal arka perdesi: rgb, alpha
uniform vec4  u_spRect;     // mod 1: etiket katmanının tuvaldeki yeri

uniform vec4  u_shape;      // cx, cy, yarı genişlik, yarı yükseklik
uniform vec3  u_shapeX;     // köşe yarıçapı, uzama açısı, uzama miktarı
uniform float u_op;

uniform float u_ior, u_disp, u_thick, u_bezel, u_refr;
uniform float u_frost, u_zoom, u_veil, u_sat, u_bright;
uniform vec3  u_veilCol;
uniform vec4  u_tint;
uniform vec2  u_L;
uniform float u_rimI, u_rimW, u_glareI, u_glareR, u_fresnel, u_dark;
uniform float u_white;      // mod 1: opak düğme miktarı
uniform vec3  u_whiteCol;
uniform float u_shA, u_shR, u_shY;
uniform float u_showSprite; // mod 1: etiketleri tuvalde çiz (DOM etiketleri gizliyken)

float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

float sdRR(vec2 q, vec2 h, float r){
  r = min(r, min(h.x, h.y));
  vec2 d = abs(q) - h + r;
  vec2 m = max(d, 0.0);
  float c;
  if (m.x > 0.0 && m.y > 0.0) {
    float mx = max(m.x, m.y);
    vec2 mm = m / mx;
    float n = 2.0 + 1.25 * clamp(1.0 - r / min(h.x, h.y), 0.0, 1.0);
    c = mx * pow(pow(mm.x, n) + pow(mm.y, n), 1.0 / n);
  } else c = max(m.x, m.y);
  return c + min(max(d.x, d.y), 0.0) - r;
}
float sdS(vec2 p){
  vec2 q = p - u_shape.xy;
  float sc = 1.0;
  if (u_shapeX.z > 0.0005) {
    vec2 u = vec2(cos(u_shapeX.y), sin(u_shapeX.y));
    vec2 v = vec2(-u.y, u.x);
    float su = 1.0 + u_shapeX.z, sv = 1.0 / sqrt(su);
    q = dot(q, u) / su * u + dot(q, v) / sv * v;
    sc = min(su, sv);
  }
  return sdRR(q, u_shape.zw, u_shapeX.x) * sc;
}
vec2 gradS(vec2 p){
  float e = 0.75;
  return vec2(sdS(p + vec2(e, 0.0)) - sdS(p - vec2(e, 0.0)), sdS(p + vec2(0.0, e)) - sdS(p - vec2(0.0, e)));
}

// Etiket katmanı (önceden çarpılmış) — tuval pikselinde
vec4 spriteAt(vec2 p){
  vec2 uv = (p - u_spRect.xy) / u_spRect.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec4(0.0);
  return textureLod(u_src, uv, 0.0);
}

vec3 srcAt(vec2 p, float blur){
  if (u_mode == 1) {
    vec4 s = spriteAt(p);
    return s.rgb + u_page * (1.0 - s.a);
  }
  vec3 c;
  vec2 v = u_origin + p / u_px * u_vscale;
  vec2 uv = (v - u_bgRect.xy) / u_bgRect.zw;
  if (u_hasBg == 0 || uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) c = u_page;
  else {
    float b = blur / u_px * u_bgTexPx;
    if (b < 0.6) c = textureLod(u_src, uv, 0.0).rgb;
    else {
      float lod = clamp(log2(b), 0.0, 7.0);
      vec2 t = blur / u_px / u_bgRect.zw * 0.55;
      c = textureLod(u_src, uv, lod).rgb * 0.36;
      c += textureLod(u_src, uv + t * vec2( 0.8,  0.6), lod).rgb * 0.16;
      c += textureLod(u_src, uv + t * vec2(-0.6,  0.8), lod).rgb * 0.16;
      c += textureLod(u_src, uv + t * vec2(-0.8, -0.6), lod).rgb * 0.16;
      c += textureLod(u_src, uv + t * vec2( 0.6, -0.8), lod).rgb * 0.16;
    }
  }
  return mix(c, u_dim.rgb, u_dim.a);
}

float prof(float x){
  x = clamp(x, 0.0, 1.0);
  return pow(max(1.0 - pow(1.0 - x, 4.0), 0.0), 0.25);
}

vec3 shade(vec2 p, float d){
  float dIn = max(-d, 0.0);
  float inr = min(u_shape.z, u_shape.w);
  float w = clamp(u_bezel, 1.0, inr * 0.98);
  float T = u_thick * (w / max(u_bezel, 1.0));
  float x = dIn / w;
  vec2 n2 = vec2(0.0);
  if (dIn < max(w, u_glareR * 3.0) + 2.0) {
    vec2 gr = gradS(p);
    float gl = length(gr);
    if (gl > 1e-6) n2 = gr / gl;
  }
  float hgt = 1.0, slope = 0.0;
  if (x < 1.0) {
    float xc = max(x, 0.002), e = 0.002;
    hgt = prof(xc);
    float xa = max(xc - e, 0.0), xb = min(xc + e, 1.0);
    slope = (prof(xb) - prof(xa)) / (xb - xa) * T / w;
  }
  vec3 N = normalize(vec3(n2 * slope, 1.0));
  float depth = hgt * T;
  vec2 bp = u_shape.xy + (p - u_shape.xy) / max(u_zoom, 0.05);

  vec3 I = vec3(0.0, 0.0, -1.0);
  vec3 R0 = refract(I, N, 1.0 / u_ior);
  vec2 d0 = R0.xy / max(-R0.z, 0.06) * depth * u_refr;
  float dl = length(d0);
  float lim = max(inr - dIn, 0.0) * 0.9 + 0.5;
  float dk = dl > lim ? lim / dl : 1.0;
  d0 *= dk;

  vec3 c;
  if (u_disp < 0.001 || dl < 0.35) {
    c = srcAt(bp + d0, u_frost);
  } else {
    vec3 Rr = refract(I, N, 1.0 / max(u_ior - u_disp * 0.5, 1.0));
    vec3 Rb = refract(I, N, 1.0 / (u_ior + u_disp * 0.5));
    vec2 dr = Rr.xy / max(-Rr.z, 0.06) * depth * u_refr * dk;
    vec2 db = Rb.xy / max(-Rb.z, 0.06) * depth * u_refr * dk;
    vec3 a = srcAt(bp + dr, u_frost), m = srcAt(bp + d0, u_frost), f = srcAt(bp + db, u_frost);
    c = vec3(a.r, m.g, f.b) * 0.7 + m * 0.3;
  }

  float l = luma(c);
  c = mix(vec3(l), c, u_sat) * u_bright;
  c = mix(c, u_veilCol, clamp(u_veil, 0.0, 1.0));
  // renkli cam (FAB, bildirim): içerik rengi korunarak boyanır
  if (u_tint.a > 0.001) c = mix(c, u_tint.rgb * (0.82 + 0.3 * l), u_tint.a);

  float F0 = pow((u_ior - 1.0) / (u_ior + 1.0), 2.0);
  float F = F0 + (1.0 - F0) * pow(1.0 - clamp(N.z, 0.0, 1.0), 3.0);
  float fa = clamp(F * u_fresnel, 0.0, 1.0);
  if (fa > 0.002) {
    vec3 env = srcAt(p + n2 * (dIn * 1.6 + w * 0.35), max(u_frost * 0.6, 2.0 * u_px));
    env = mix(env, vec3(1.0), 0.12 * (1.0 - u_dark)) * 1.06;
    c = mix(c, env, fa * (1.0 - u_tint.a * 0.6));
  }

  float nl = dot(n2, u_L);
  float ang = pow(max(nl, 0.0), 2.6) + 0.55 * pow(max(-nl, 0.0), 2.6);
  float gla = clamp(ang * exp(-dIn / max(u_glareR, 0.5)) * u_glareI, 0.0, 1.0);
  if (gla > 0.001) {
    float lc = luma(c);
    vec3 sat = mix(vec3(lc), c, 1.0 + 1.2 * gla);
    c = mix(sat, vec3(1.0), gla * (0.55 + 0.3 * (1.0 - lc)));
  }
  float rimM = 1.0 - smoothstep(u_rimW * 0.3, u_rimW, dIn);
  float rimA = mix(0.25, 1.0, pow(abs(nl), 1.6)) * (nl >= 0.0 ? 1.0 : 0.6);
  c = mix(c, vec3(1.0), clamp(rimM * rimA * u_rimI, 0.0, 1.0));

  // dinlenen segment düğmesi: opak, yalnızca ince kenar ışığı kalır
  if (u_white > 0.001) {
    vec3 solid = mix(u_whiteCol, vec3(1.0), clamp(rimM * rimA * u_rimI * 0.5, 0.0, 1.0));
    c = mix(c, solid, clamp(u_white, 0.0, 1.0));
  }
  return c;
}

void main(){
  vec2 p = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y);
  float d = sdS(p);
  vec4 outc = vec4(0.0);

  if (u_mode == 1) {
    // gölge
    float d1 = sdS(p - vec2(0.0, u_shY));
    float s1 = 1.0 - smoothstep(-u_shR * 0.45, u_shR, d1);
    float s0 = 1.0 - smoothstep(0.0, max(u_shR * 0.25, 1.5), d);
    outc = vec4(0.0, 0.0, 0.0, clamp((s1 * s1 * 0.8 + s0 * 0.35) * u_shA * u_op, 0.0, 1.0));
    if (u_showSprite > 0.001) {
      vec4 s = spriteAt(p) * u_showSprite;
      outc = s + outc * (1.0 - s.a);
    }
  }
  if (d < 1.0) {
    vec3 g = shade(p, d);
    float cov = clamp(0.5 - d, 0.0, 1.0) * u_op;
    outc = vec4(g, 1.0) * cov + outc * (1.0 - cov);
  }
  o = outc;
}`;
