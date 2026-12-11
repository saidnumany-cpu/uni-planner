/**
 * Liquid Glass sekme çubuğu — WebGL2 gölgelendiricileri
 *
 * Fizik tabanlı cam: işaretli uzaklık alanı (SDF) ile tanımlanan kapsül şekiller,
 * dışbükey "squircle" yüzey profili, Snell kırılması, dalga boyuna göre renk ayrışması
 * (dispersiyon), Fresnel kenar yansıması, ışık yönüne göre kenar parlaması ve yumuşak gölge.
 *
 * Tüm koordinatlar tuval pikseli, sol üst köşe orijin, y aşağı doğru.
 *
 * Pass 0  → çerçeve tamponu: arka plan (sayfanın anlık görüntüsü) + gölge + çubuk camı
 *           + seçili sekme vurgusu + simge/yazı katmanı. alpha = çubuk kapsaması
 * Pass 1  → ekran: pass 0'ı kırarak gösteren damla (basılı tutup kaydırınca kalkar) ve
 *           saydam (önceden çarpılmış alpha) son birleşim; cam dışı yalnızca gölge.
 */

export const VERT = `#version 300 es
void main(){
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

export const FRAG = `#version 300 es
precision highp float;
out vec4 o;

uniform int   u_pass;
uniform vec2  u_res;       // tuval pikseli
uniform float u_px;        // CSS px → tuval px
uniform vec2  u_origin;    // tuvalin görünüm alanındaki sol üst köşesi (CSS px)

// Arka plan: pass 0'da sayfa görüntüsü, pass 1'de pass 0 çıktısı
uniform sampler2D u_src;
uniform int   u_hasBg;
uniform vec4  u_bgRect;    // görüntünün görünüm alanındaki konumu ve boyutu (CSS px)
uniform float u_bgTexPx;   // görüntü pikseli / CSS px
uniform vec3  u_page;      // sayfa zemin rengi

// Şekil: x, y, yarı genişlik, yarı yükseklik (tuval px) + köşe yarıçapı, uzama açısı, uzama
uniform vec4  u_shape;
uniform vec3  u_shapeX;
uniform vec4  u_drop;      // pass 1 için damla (pass 0'da gölge hesabında da kullanılır)
uniform vec3  u_dropX;
uniform float u_dropOp;    // damla görünürlüğü 0..1

// Malzeme
uniform float u_ior, u_disp, u_thick, u_bezel, u_refr;
uniform float u_frost, u_zoom, u_veil, u_sat, u_bright;
uniform vec3  u_veilCol;
uniform vec2  u_L;          // ışık yönü
uniform float u_rimI, u_rimW, u_glareI, u_glareR, u_fresnel;
uniform float u_shA, u_shR, u_shY;
uniform float u_dark;

// Seçim vurgusu (pass 0): x, y, yarı genişlik, yarı yükseklik + opaklık
uniform vec4  u_pill;
uniform float u_pillA;
uniform vec3  u_pillCol;
// Basılınca içten aydınlanma: x, y, yarıçap, şiddet
uniform vec4  u_glow;

// Simge/yazı katmanı (pass 0)
uniform sampler2D u_sprite;
uniform vec4  u_spRect;    // tuval px

float luma(vec3 c){ return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// ---------------- SDF ----------------
// iOS'un sürekli eğrilikli köşesine yakın süper elips köşeli dikdörtgen
float sdRR(vec2 q, vec2 h, float r){
  r = min(r, min(h.x, h.y));
  vec2 d = abs(q) - h + r;
  vec2 m = max(d, 0.0);
  float c;
  if (m.x > 0.0 && m.y > 0.0) {
    float mx = max(m.x, m.y);
    vec2 mm = m / mx;
    float n = 2.0 + 1.25 * clamp(1.0 - r / min(h.x, h.y), 0.0, 1.0); // kapsülde yarım daire
    c = mx * pow(pow(mm.x, n) + pow(mm.y, n), 1.0 / n);
  } else c = max(m.x, m.y);
  return c + min(max(d.x, d.y), 0.0) - r;
}
// Hızla uzayıp kısalan "jöle" şekli (alanı yaklaşık korur)
float sdShape(vec2 p, vec4 g, vec3 x){
  vec2 q = p - g.xy;
  float sc = 1.0;
  if (x.z > 0.0005) {
    vec2 u = vec2(cos(x.y), sin(x.y));
    vec2 v = vec2(-u.y, u.x);
    float su = 1.0 + x.z, sv = 1.0 / sqrt(su);
    q = dot(q, u) / su * u + dot(q, v) / sv * v;
    sc = min(su, sv);
  }
  return sdRR(q, g.zw, x.x) * sc;
}
float sdCur(vec2 p){ return u_pass == 0 ? sdShape(p, u_shape, u_shapeX) : sdShape(p, u_drop, u_dropX); }
vec2 gradCur(vec2 p){
  float e = 0.75;
  return vec2(sdCur(p + vec2(e, 0.0)) - sdCur(p - vec2(e, 0.0)),
              sdCur(p + vec2(0.0, e)) - sdCur(p - vec2(0.0, e)));
}

// ---------------- Arka plan örnekleme ----------------
vec3 srcAt(vec2 p, float blur){
  if (u_pass == 1) {
    vec2 uv = clamp(vec2(p.x, u_res.y - p.y) / u_res, vec2(0.0), vec2(1.0));
    return textureLod(u_src, uv, 0.0).rgb;
  }
  if (u_hasBg == 0) return u_page;
  vec2 v = u_origin + p / u_px;                  // görünüm alanı CSS px
  vec2 uv = (v - u_bgRect.xy) / u_bgRect.zw;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return u_page;
  float b = blur / u_px * u_bgTexPx;             // görüntü pikseli cinsinden bulanıklık
  if (b < 0.6) return textureLod(u_src, uv, 0.0).rgb;
  float lod = clamp(log2(b), 0.0, 7.0);
  vec2 t = blur / u_px / u_bgRect.zw * 0.55;
  // döndürülmüş 5 örnek + mip: bloklu görünmeyen yumuşak buzlanma
  vec3 c = textureLod(u_src, uv, lod).rgb * 0.36;
  c += textureLod(u_src, uv + t * vec2( 0.8,  0.6), lod).rgb * 0.16;
  c += textureLod(u_src, uv + t * vec2(-0.6,  0.8), lod).rgb * 0.16;
  c += textureLod(u_src, uv + t * vec2(-0.8, -0.6), lod).rgb * 0.16;
  c += textureLod(u_src, uv + t * vec2( 0.6, -0.8), lod).rgb * 0.16;
  return c;
}

// Dışbükey squircle yüzey profili: 0 = kenar, 1 = düz orta bölge
float prof(float x){
  x = clamp(x, 0.0, 1.0);
  return pow(max(1.0 - pow(1.0 - x, 4.0), 0.0), 0.25);
}

vec3 shade(vec2 p, float d, vec4 g){
  float dIn = max(-d, 0.0);
  float inr = min(g.z, g.w);
  float w = clamp(u_bezel, 1.0, inr * 0.98);
  float T = u_thick * (w / max(u_bezel, 1.0));
  float x = dIn / w;

  vec2 n2 = vec2(0.0);
  if (dIn < max(w, u_glareR * 3.0) + 2.0) {
    vec2 gr = gradCur(p);
    float gl = length(gr);
    if (gl > 1e-6) n2 = gr / gl;                 // dışa bakan 2B normal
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
  vec2 bp = g.xy + (p - g.xy) / max(u_zoom, 0.05); // merkezden büyütme

  // Snell kırılması; örnek noktası şeklin orta eksenini geçmesin (ters görüntü olmasın)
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
    // dalga boyu başına ayrı kırılma: kırmızı az, mavi çok bükülür
    vec3 Rr = refract(I, N, 1.0 / max(u_ior - u_disp * 0.5, 1.0));
    vec3 Rb = refract(I, N, 1.0 / (u_ior + u_disp * 0.5));
    vec2 dr = Rr.xy / max(-Rr.z, 0.06) * depth * u_refr * dk;
    vec2 db = Rb.xy / max(-Rb.z, 0.06) * depth * u_refr * dk;
    vec2 dm = (dr + d0) * 0.5, dn = (db + d0) * 0.5;
    vec3 a = srcAt(bp + dr, u_frost), b = srcAt(bp + dm, u_frost), m = srcAt(bp + d0, u_frost);
    vec3 e2 = srcAt(bp + dn, u_frost), f = srcAt(bp + db, u_frost);
    c = a * vec3(0.55, 0.0, 0.0) + b * vec3(0.40, 0.18, 0.0) + m * vec3(0.05, 0.64, 0.06)
      + e2 * vec3(0.0, 0.18, 0.38) + f * vec3(0.0, 0.0, 0.56);
  }

  // Canlılık (vibrancy)
  float l = luma(c);
  c = mix(vec3(l), c, u_sat) * u_bright;
  // Temaya göre ince tül: açık temada beyaz, koyu temada koyu
  c = mix(c, u_veilCol, clamp(u_veil, 0.0, 1.0));

  // Fresnel: eğik açılarda dışarıdaki içerik kenara yansır
  float F0 = pow((u_ior - 1.0) / (u_ior + 1.0), 2.0);
  float F = F0 + (1.0 - F0) * pow(1.0 - clamp(N.z, 0.0, 1.0), 3.0);
  float fa = clamp(F * u_fresnel, 0.0, 1.0);
  if (fa > 0.002) {
    vec3 env = srcAt(p + n2 * (dIn * 1.6 + w * 0.35), max(u_frost * 0.6, 2.0 * u_px));
    env = mix(env, vec3(1.0), 0.12 * (1.0 - u_dark)) * 1.06;
    c = mix(c, env, fa);
  }

  // Işığa bakan kenarda parlama (rengi alttaki içerikten alır)
  float nl = dot(n2, u_L);
  float ang = pow(max(nl, 0.0), 2.6) + 0.55 * pow(max(-nl, 0.0), 2.6);
  float gla = clamp(ang * exp(-dIn / max(u_glareR, 0.5)) * u_glareI, 0.0, 1.0);
  if (gla > 0.001) {
    float lc = luma(c);
    vec3 sat = mix(vec3(lc), c, 1.0 + 1.2 * gla);
    c = mix(sat, vec3(1.0), gla * (0.55 + 0.3 * (1.0 - lc)));
  }

  // İnce kenar çizgisi
  float rimM = 1.0 - smoothstep(u_rimW * 0.3, u_rimW, dIn);
  float rimA = mix(0.25, 1.0, pow(abs(nl), 1.6)) * (nl >= 0.0 ? 1.0 : 0.6);
  c = mix(c, vec3(1.0), clamp(rimM * rimA * u_rimI, 0.0, 1.0));

  // Dokunulan yerden içten aydınlanma
  if (u_glow.w > 0.001) {
    float dd = length(p - u_glow.xy) / max(u_glow.z, 1.0);
    float gw = exp(-dd * dd) * u_glow.w;
    c += vec3(0.22) * gw;
    c = mix(c, vec3(1.0), clamp(rimM * gw * 0.8, 0.0, 1.0));
  }
  return c;
}

float shadowOf(vec2 p, vec4 g, vec3 x, float k){
  float d1 = sdShape(p - vec2(0.0, u_shY), g, x);
  float s1 = 1.0 - smoothstep(-u_shR * 0.45, u_shR, d1);
  float d0 = sdShape(p, g, x);
  float s0 = 1.0 - smoothstep(0.0, max(u_shR * 0.2, 1.5), d0);
  return clamp((s1 * s1 * 0.8 + s0 * 0.35) * u_shA * k, 0.0, 1.0);
}

void main(){
  vec2 p = vec2(gl_FragCoord.x, u_res.y - gl_FragCoord.y);

  if (u_pass == 0) {
    vec3 col = srcAt(p, 0.0);
    float dU = sdShape(p, u_shape, u_shapeX);
    float sh = dU > -2.0 ? shadowOf(p, u_shape, u_shapeX, 1.0) : 0.0;
    col *= 1.0 - sh;
    float cov = 0.0;
    if (dU < 1.0) {
      vec3 gcol = shade(p, dU, u_shape);
      cov = clamp(0.5 - dU, 0.0, 1.0);
      col = mix(col, gcol, cov);
      // seçili sekmenin düz vurgusu
      if (u_pillA > 0.001) {
        float dp = sdRR(p - u_pill.xy, u_pill.zw, u_pill.w);
        col = mix(col, u_pillCol, clamp(0.5 - dp, 0.0, 1.0) * u_pillA * cov);
      }
      // simgeler ve etiketler
      vec2 suv = (p - u_spRect.xy) / u_spRect.zw;
      if (suv.x >= 0.0 && suv.y >= 0.0 && suv.x <= 1.0 && suv.y <= 1.0) {
        vec4 s = textureLod(u_sprite, suv, 0.0);  // önceden çarpılmış alpha
        col = col * (1.0 - s.a * cov) + s.rgb * cov;
      }
    }
    o = vec4(col, cov);
    return;
  }

  // ---- Pass 1: son birleşim (önceden çarpılmış alpha) ----
  vec2 uv = vec2(p.x, u_res.y - p.y) / u_res;
  vec4 A = textureLod(u_src, uv, 0.0);
  float shBar = shadowOf(p, u_shape, u_shapeX, 1.0);
  float shDrop = u_dropOp > 0.001 ? shadowOf(p, u_drop, u_dropX, 0.6 * u_dropOp) : 0.0;
  float sh = 1.0 - (1.0 - shBar) * (1.0 - shDrop);
  vec4 outc = vec4(0.0, 0.0, 0.0, sh);
  outc = mix(outc, vec4(A.rgb, 1.0), A.a);
  if (u_dropOp > 0.001) {
    float dD = sdShape(p, u_drop, u_dropX);
    if (dD < 1.0) {
      vec3 dc = shade(p, dD, u_drop);
      outc = mix(outc, vec4(dc, 1.0), clamp(0.5 - dD, 0.0, 1.0) * u_dropOp);
    }
  }
  o = outc;
}`;
