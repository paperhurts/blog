// The day as a place rather than a painting.
//
// sky.js paints the day on a 2D canvas: gradients, puffs, a mirrored strip for the water. This file
// works the same day out in three dimensions, on the graphics chip. For every pixel a ray leaves a
// point on the dune and is followed until it meets the sea or the weather:
//
//   sea     nine trains of waves, each with its own heading, length and speed (long waves run
//           faster, as they do), sand showing through the shallows, the sun or moon strung out
//           across the water, foam once the wind is up.
//   sky     cloud with depth to it, lit from where the sun or moon really is, thin at the edges
//           and dark in the middle when it stands in front of the light; cirrus far above; haze
//           and curtains of rain closing off the horizon.
//   storm   lightning is a light inside the cloud, some distance off, so a far strike glows on
//           the horizon and a near one lights the whole sea and shows the stroke itself.
//
// It has no colours of its own. sky.js hands it the same palette it paints with (and sets the
// page's ink by), so the text on the sky reads the same whichever of the two is drawing. Where
// the sun and moon stand on the screen is sky.js's decision too; here they become directions.
//
// The world is drawn small and enlarged to fit the screen; how small is decided by how well the
// device is keeping up (Pacer). The things that have to stay sharp (stars, the sun and moon, the
// lightning, rain) are drawn at full size on the way. Where WebGL is missing, or can't keep up at
// any size, this steps aside and the painting carries on as before. ?gl=off asks for the painting.
//
// The method is Aloft's, by way of Ambiance's Storm at Sea.
(() => {
  'use strict';

  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
  const rand = (a, b) => a + Math.random() * (b - a);
  const norm = v => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  function rng(a) {
    return () => {
      a |= 0; a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  // a number written so a shader reads it as a float
  const f = x => { const s = Number(x).toFixed(6); return s.includes('.') ? s : s + '.0'; };
  // ?gl=off (or the older ?puffs) asks for the painting; ?gl=soft lets a software renderer try
  // (for tests); ?gl=1 holds it to the older WebGL; ?gl=on tries even where it gave up before
  const query = new URLSearchParams(location.search);

  /* ---------- noise ---------- */
  // One 256 x 256 table of random values. Each texel also carries its three neighbours, so a
  // single lookup gives a smooth value (and its slope). The script reads the same table, so it
  // can know whether a cloud stands in front of the sun.
  const NT = 256;
  const packed = new Uint8Array(NT * NT * 4);
  {
    const r = rng(20261209);
    const b = new Uint8Array(NT * NT);
    for (let i = 0; i < b.length; i++) b[i] = (r() * 256) | 0;
    for (let j = 0; j < NT; j++) for (let i = 0; i < NT; i++) {
      const i1 = (i + 1) & 255, j1 = (j + 1) & 255, k = (j * NT + i) * 4;
      packed[k] = b[j * NT + i]; packed[k + 1] = b[j * NT + i1];
      packed[k + 2] = b[j1 * NT + i]; packed[k + 3] = b[j1 * NT + i1];
    }
  }
  function nzv(x, y) {
    const fx = Math.floor(x), fy = Math.floor(y), tx = x - fx, ty = y - fy;
    const k = ((((fy % NT) + NT) % NT) * NT + (((fx % NT) + NT) % NT)) * 4;
    const a = packed[k] / 255, b = packed[k + 1] / 255, c = packed[k + 2] / 255, d = packed[k + 3] / 255;
    const ux = tx * tx * (3 - 2 * tx), uy = ty * ty * (3 - 2 * ty);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  }

  const VS = 'attribute vec2 aP;varying vec2 vP;void main(){vP=aP;gl_Position=vec4(aP,0.0,1.0);}';
  // tx: the table's four values at a whole-numbered place. nv: smooth noise. nz: noise and its slope.
  const NOISE_GLSL = `
uniform sampler2D uN;
vec4 tx(vec2 p){return TX(p);}
float nv(vec2 x){vec2 p=floor(x),f=x-p;vec4 t=tx(p);vec2 u=f*f*(3.0-2.0*f);
  return t.x+(t.y-t.x)*u.x+(t.z-t.x)*u.y+(t.x-t.y-t.z+t.w)*u.x*u.y;}
vec3 nz(vec2 x){vec2 p=floor(x),f=x-p;vec4 t=tx(p);vec2 u=f*f*(3.0-2.0*f);vec2 du=6.0*f*(1.0-f);
  float k1=t.y-t.x,k2=t.z-t.x,k4=t.x-t.y-t.z+t.w;
  return vec3(t.x+k1*u.x+k2*u.y+k4*u.x*u.y,du*vec2(k1+k4*u.y,k2+k4*u.x));}
`;

  /* ---------- the sea ---------- */
  const unit2 = (x, z) => { const l = Math.hypot(x, z); return [x / l, z / l]; };
  const WIND = unit2(0.5, -0.866);   // the waves come in toward the beach, and a little to the right (x, z)
  const ALOFT = unit2(0.94, -0.34);  // the clouds sail to the right, as the painted ones do
  const WAVES = [
    // th: degrees off the wind · len: crest to crest, m · a: half its height in a full storm, m · e: how peaked
    { th: 0, len: 71, a: 1.55, e: 2 },
    { th: 19, len: 47, a: 0.85, e: 1.5 },
    { th: -24, len: 29, a: 0.55, e: 1.5 },
    { th: 41, len: 18, a: 0.34, e: 1.5 },
    { th: -9, len: 11, a: 0.21, e: 1.5 },
    // from here down they only roughen the surface; the rays aren't made to climb over them
    { th: 58, len: 6.8, a: 0.125, e: 1.5 },
    { th: -37, len: 4.2, a: 0.075, e: 1.5 },
    { th: 12, len: 2.6, a: 0.046, e: 1 },
    { th: -66, len: 1.6, a: 0.028, e: 1 },
  ];
  const NW = WAVES.length;
  const NM = 5; // how many the rays march against
  {
    const r = rng(77031);
    for (const w of WAVES) {
      const a = (w.th * Math.PI) / 180;
      w.dx = WIND[0] * Math.cos(a) - WIND[1] * Math.sin(a);
      w.dz = WIND[0] * Math.sin(a) + WIND[1] * Math.cos(a);
      w.k = TAU / w.len;
      w.w = Math.sqrt(9.81 * w.k); // deep water: a wave's speed follows from its length
      w.p0 = r() * TAU;
      w.g = 0.7 * w.a; // how far it drags the water (and the smaller waves on it) to and fro
      // the profile 2·s^e spends longer low than high; c is its average, so the sea stays level
      let sum = 0;
      for (let i = 0; i < 720; i++) sum += 2 * Math.pow(0.5 + 0.5 * Math.cos((i / 720) * TAU), w.e);
      w.c = sum / 720;
    }
  }
  const TOPH = WAVES.slice(0, NM).reduce((s, w) => s + w.a * (2 - w.c), 0); // no crest stands taller
  // the sum of the first n wave trains as shader code; weight(w, i) gives an expression that fades a wave out, or null
  function seaSrc(n, weight) {
    let s = 'vec2 q=p;float h=0.0,ph,sp,w;\n';
    for (let i = 0; i < n; i++) {
      const W = WAVES[i], w = weight(W, i);
      const sh = W.e === 2 ? 'sp*=sp;' : W.e === 1.5 ? 'sp*=sqrt(sp);' : '';
      const body = `ph=dot(q,vec2(${f(W.dx * W.k)},${f(W.dz * W.k)}))+uPh[${i}];sp=0.5+0.5*cos(ph);${sh}h+=w*${f(W.a)}*(2.0*sp-${f(W.c)});q+=vec2(${f(W.dx * W.g)},${f(W.dz * W.g)})*(w*sin(ph)*sp);`;
      s += w ? `w=${w};if(w>0.0){${body}}\n` : `w=1.0;${body}\n`;
    }
    return s + 'return h*uAmp;';
  }

  /* ---------- the world's dimensions (metres), shared with the shaders ---------- */
  const CB = 900;        // cloud base
  const COVF = 0.00072;  // the size of the cloud masses
  const CAM_H = 6.5;     // the eye, up on the dune
  const FL = 2.1;        // lens: the short side of the screen spans about 51 degrees
  const MAXPX = 2600000; // the most the finished picture is ever asked to be
  const T1 = [0.8, 0.6], T2 = [0.384615, 0.923077]; // the two turns the shaders give stacked layers of noise (R1, R2 there)

  const FS_SCENE = `varying vec2 vP;
uniform vec3 uCam,uR,uU,uF;
uniform vec2 uAsp;
uniform float uFl,uJit,uPix,uTw;
uniform float uPh[${NW}];
uniform float uAmp,uRain,uCov,uThick,uWindK,uFoam,uFogD,uShaft,uTopY,uShoreZ,uCirrus,uGap,uGlit;
uniform vec2 uCo[4];
uniform vec2 uSo[4];
uniform vec2 uCi;
uniform vec3 uZen,uMid,uHor,uAmb,uLit,uShade;
uniform vec3 uSunDir,uGlow,uMoonDir,uMoonGlow,uL,uLCol;
uniform vec3 uFlashPos,uFlashDir,uFlashCol,uFlashSea;
uniform float uFlashAmb,uFlashFog,uFlashR;
uniform sampler2D uPrev;
uniform vec2 uRes,uPrevSc;
uniform float uKeep;
${NOISE_GLSL}
const float CB=${f(CB)};
const float FOGB=1.0/120.0;      // the haze thins out with height
const float TMAX=1500.0;
const float TOPH=${f(TOPH)};
const vec2 WD=vec2(${f(WIND[0])},${f(WIND[1])});
const vec2 WP=vec2(${f(-WIND[1])},${f(WIND[0])});
const mat2 R1=mat2(0.8,0.6,-0.6,0.8);            // turns, so stacked layers of noise don't line up
const mat2 R2=mat2(0.384615,0.923077,-0.923077,0.384615);

// ---------------- the sea's shape
float seaM(vec2 p,float t){          // what the rays climb over: the big waves, fewer far away
${seaSrc(NM, (_, i) => (i === 3 ? '1.0-smoothstep(220.0,380.0,t)' : i === 4 ? '1.0-smoothstep(110.0,200.0,t)' : null))}
}
float seaD(vec2 p,float fp){         // every wave, each fading out once a pixel is wider than it
${seaSrc(NW, W => `1.0-smoothstep(${f(W.len * 0.3)},${f(W.len * 0.9)},fp)`)}
}

// ---------------- haze and rain
float fogOD(float y0,float dy,float t){
  float k=FOGB*dy;
  float fl=abs(k)<1.0e-5?t:(1.0-exp(-k*t))/k;
  return uFogD*exp(-FOGB*y0)*fl;
}
vec3 fogCol(vec3 rd){
  float ay=abs(rd.y);
  float sd=max(dot(rd,uSunDir),0.0),md=max(dot(rd,uMoonDir),0.0),fd=max(dot(rd,uFlashDir),0.0);
  vec3 c=uHor*(1.0+uFlashAmb*4.0)+uGlow*(0.20*pow(sd,5.0)+0.20*pow(sd,24.0))+uMoonGlow*(0.05*pow(md,5.0)+0.10*pow(md,40.0));
  c+=uFlashCol*uFlashFog*(0.04+0.96*pow(fd,10.0));
  // curtains of heavier rain hang under the cloud, leaning with the wind
  float az=atan(rd.x,rd.z);
  float sh=nv(vec2(az*5.0+rd.y*3.0+uShaft,2.5))*0.65+nv(vec2(az*13.0+rd.y*8.0+uShaft*2.0,9.5))*0.35;
  return c*(1.0-0.30*uRain*smoothstep(0.35,0.80,sh)*(1.0-smoothstep(0.0,0.45,ay)));
}

// ---------------- the sky
// The palette sky.js paints with: horizon, the middle of the sky, the top of the screen.
vec3 skyBase(vec3 rd){
  float g=clamp(rd.y/uTopY,0.0,1.0);
  vec3 c=mix(uHor,uMid,smoothstep(0.0,0.32,g));
  c=mix(c,uZen,smoothstep(0.20,1.0,g));
  float sd=max(dot(rd,uSunDir),0.0),md=max(dot(rd,uMoonDir),0.0);
  c+=uGlow*(0.20*pow(sd,6.0)+0.45*pow(sd,40.0)+1.1*pow(sd,420.0));
  c+=uMoonGlow*(0.10*pow(md,50.0)+0.9*pow(md,900.0));
  return c;
}
// x: how much cloud stands over a spot (0 a gap, 1 the thick of it). y: how tall it stands there,
// which goes on rising toward the middle of a cloud long after x has reached 1, so tops are domes.
vec2 cov2(vec2 xz){
  vec2 q=xz*${f(COVF)};
  float c=nv(q+uCo[0])*0.52+nv(R1*q*2.7+uCo[1])*0.30+nv(R2*q*6.3+uCo[2])*0.18;   // each layer turned, so they don't line up
  return vec2(smoothstep(1.0-uCov,1.22-uCov,c),smoothstep(1.0-uCov,1.62-uCov,c));
}
vec3 flashIn(vec3 p){                // the stroke's light, from where it is
  float d2=dot(p-uFlashPos,p-uFlashPos)*uFlashR;
  return uFlashCol/(1.0+d2*(1.0+0.4*d2))+uFlashCol*uFlashAmb*0.06;
}
// Cumulus: flat underneath at the cloud base, domed on top, taller where there's more of it.
vec4 clouds(vec3 ro,vec3 rd,vec3 fc,float dith){
  if(rd.y<0.02)return vec4(0.0);
  float ta=(CB-ro.y)/rd.y;
  if(ta>36000.0)return vec4(0.0);
  float tb=min((CB+uThick-ro.y)/rd.y,ta+5000.0);
  float dt=(tb-ta)/16.0;
  float t=ta+dt*dith;
  vec4 acc=vec4(0.0);
  float sd=max(dot(rd,uL),0.0);
  vec3 rim=(uGlow*0.55+uLCol*0.45)*(0.9*pow(sd,8.0)+3.0*pow(sd,64.0));   // the silver lining, toward the light
  for(int i=0;i<16;i++){
    vec3 p=ro+rd*t;
    vec2 cv=cov2(p.xz);
    float b=cv.x;
    if(b>0.01){
      // billows: two sizes of them near to, none that could only alias far off
      float far=smoothstep(5000.0,18000.0,t);
      float er=mix(nv(p.xz*0.0043+vec2(p.y*0.0031,-p.y*0.0023)+uCo[3])*0.64+nv(p.xz*0.0121+vec2(-p.y*0.0070,p.y*0.0090)+uCo[3].yx*2.7)*0.36,0.5,far);
      float be=clamp(b-(1.0-b)*er*0.9,0.0,1.0);            // they eat the thin parts only: solid cores, ragged edges
      float top=uThick*(0.20+0.80*cv.y);
      float hf=(p.y-CB)/top;
      // narrower the higher up, so the sides lean in to a rounded top rather than standing as walls
      float d=smoothstep(0.0,0.22,be-hf*hf*0.70+(er-0.5)*0.20)*smoothstep(0.0,0.12,hf+(er-0.5)*0.20)*(1.0-smoothstep(0.78,1.0,hf));
      if(d>0.004){
        // a little way toward the light: is there more cloud that way, or less?
        vec3 q=p+uL*240.0;
        vec2 c2=cov2(q.xz);
        float h2=(q.y-CB)/(uThick*(0.20+0.80*c2.y));
        float d2=smoothstep(0.0,0.22,c2.x-h2*h2*0.70)*(1.0-smoothstep(0.78,1.0,h2));
        // Dark where there's a lot of cloud overhead and luminous where it's thin, brighter toward
        // the top and on the side the light comes from.
        float over=be*top*max(1.0-hf,0.0)*0.0038;
        float l=clamp(0.04+0.62*exp(-over)+(d-d2)*1.0+0.50*smoothstep(0.1,0.9,hf),0.0,1.0)*(0.82+0.36*er);
        l*=1.0-0.45*pow(sd,3.0)*smoothstep(0.15,0.9,d);   // seen against the light, the thick of a cloud is in its own shadow
        vec3 c=(mix(uShade,uLit,l)+rim*exp(-d*3.5))*(1.0+uFlashAmb*3.0)+flashIn(p);
        c=mix(fc,c,exp(-fogOD(ro.y,rd.y,t)));
        float a=1.0-exp(-d*dt*0.011);
        acc+=(1.0-acc.a)*vec4(c*a,a);
        if(acc.a>0.97)break;
      }
    }
    t+=dt;
  }
  return acc*smoothstep(0.02,0.07,rd.y);
}
float cirrus(vec3 ro,vec3 rd){        // far above the weather: ice, combed out by the wind
  if(rd.y<0.02)return 0.0;
  vec2 q=(ro.xz+rd.xz*((7500.0-ro.y)/rd.y))*0.00006+uCi;
  float c=nv(q*vec2(1.7,8.0)+nv(q*2.3)*1.3)*nv(q*2.6+4.0);
  return smoothstep(0.24,0.62,c)*smoothstep(0.02,0.22,rd.y)*0.24*uCirrus;
}
// rgb: the sky along a ray. a: how much of what lies beyond the weather (stars, the sun, the moon) still shows.
vec4 sky(vec3 ro,vec3 rd,float dith){
  vec3 fc=fogCol(rd);
  vec4 cl=clouds(ro,rd,fc,dith);
  float ci=cirrus(ro,rd);
  float tr=exp(-fogOD(ro.y,rd.y,6.0e4));
  vec3 c=mix(skyBase(rd),uLit*0.85+uGlow*0.22,ci);
  c=mix(fc,c,tr);
  return vec4(c*(1.0-cl.a)+cl.rgb,(1.0-cl.a)*(1.0-ci*1.6)*tr);
}
vec3 skyRefl(vec3 r){                // what the water mirrors: the sky, and the underside of the weather, cheaply
  vec3 c=skyBase(r);
  vec2 q=uCam.xz+r.xz*((CB+200.0)/r.y);
  float b=cov2(q).x*smoothstep(0.02,0.14,r.y);
  c=mix(c,mix(uShade,uLit,0.35)*(1.0+uFlashAmb*3.0)+flashIn(vec3(q.x,CB+200.0,q.y)),b*0.85);
  return mix(fogCol(r),c,exp(-uFogD*exp(-FOGB*uCam.y)/(FOGB*r.y)));
}

// ---------------- the water
vec3 shadeSea(vec3 ro,vec3 rd,float t){
  vec3 p=ro+rd*t;
  float fp=t*uPix*1.6/max(-rd.y,0.04);                    // how much water one pixel takes in
  float e=max(0.035,0.35*fp);
  float h0=seaD(p.xz,fp),hx=seaD(p.xz+vec2(e,0.0),fp),hz=seaD(p.xz+vec2(0.0,e),fp);
  // wind chop, and the pocking of the rain
  vec3 c0=nz(p.xz*0.83+uSo[0]);
  float ck=0.35+0.65*uWindK;
  vec2 g=(c0.yz*0.20*(1.0-smoothstep(0.5,2.5,fp))
        +nz(R2*p.xz*0.21+uSo[0].yx).yz*0.16*(1.0-smoothstep(3.0,14.0,fp))
        +nz(R1*p.xz*0.062+uSo[2]).yz*0.10*(1.0-smoothstep(12.0,60.0,fp))
        +nz(p.xz*2.9+uSo[1]).yz*0.11*(1.0-smoothstep(0.15,0.8,fp))
        +nz(R1*p.xz*vec2(6.5,9.5)+uSo[1].yx*3.0).yz*0.085*(1.0-smoothstep(0.05,0.3,fp)))*ck
        +nz(p.xz*11.0+floor(uTw*14.0)*vec2(7.3,3.1)).yz*0.09*uRain*(1.0-smoothstep(0.03,0.22,fp));
  vec3 n=normalize(vec3(h0-hx-g.x*e,e,h0-hz-g.y*e));
  float rough=smoothstep(0.4,40.0,fp);                    // waves too far off to see still scatter the light
  float fr=(0.02+0.98*pow(1.0-max(dot(n,-rd),0.0),5.0))*(1.0-0.35*rough);
  vec3 r=reflect(rd,n);r.y=abs(r.y)+0.012;r=normalize(r);
  vec3 refl=skyRefl(r);
  vec3 key=uLCol*(0.2+0.8*uGap);                          // less of it when a cloud is in the way
  // the water itself: sand showing through the shallows, then green, then blue
  float dep=max((p.z-uShoreZ)*0.05,0.0)+0.35;
  vec3 ab=exp(-dep*vec3(0.35,0.075,0.06));
  vec3 scat=mix(vec3(0.02,0.36,0.36),vec3(0.003,0.05,0.09),1.0-exp(-dep*0.045));
  vec3 body=(vec3(0.62,0.57,0.42)*ab+scat*(1.0-ab.g))*(uAmb*0.7+key*(0.08+0.26*max(uL.y,0.0)))*(0.7+0.3*n.y)*(1.0+uFlashAmb*6.0);
  // light gets through the thin top of a crest: from the light's side, and from the stroke's
  float hgt=p.y/uAmp;                                     // metres above the mean, as it would be in a full storm
  float thin=smoothstep(0.5,2.9,hgt)*smoothstep(0.08,0.5,uAmp);
  float ldh=max(dot(rd,normalize(vec3(uL.x,0.0,uL.z)+1.0e-4)),0.0);
  float fdh=max(dot(rd,normalize(vec3(uFlashDir.x,0.0,uFlashDir.z)+1.0e-4)),0.0);
  body+=vec3(0.035,0.40,0.34)*thin*(uAmb.g*0.25+key.g*0.55*ldh*ldh+uFlashSea.g*(0.20+0.80*fdh*fdh));
  vec3 col=mix(body,refl,fr);
  // glitter: the sun or the moon strung out toward us, and the stroke
  col+=key*pow(max(dot(r,uL),0.0),mix(260.0,26.0,rough))*mix(9.0,1.2,rough)*uGlit;
  col+=uFlashSea*pow(max(dot(r,uFlashDir),0.0),mix(60.0,10.0,rough))*0.9;
  // foam: on the breaking crests, and drawn out in rows down the wind.
  // 'much' says how foamy a place is; the froth itself is a texture that fills in as that rises, so
  // thin foam is lace with water showing through and thick foam is solid.
  vec2 fq=p.xz+c0.yz*1.4;                                 // stirred by the chop, so it marbles
  float lace=nv(fq*0.42+uSo[2])*0.6+nv(R1*fq*0.93+uSo[2].yx*2.0)*0.4;
  float fine=nv(R2*fq*1.9+uSo[3]);
  float row=nv(vec2(dot(p.xz,WD)*0.035,dot(p.xz,WP)*0.55)+uSo[2].yx);
  float cap=smoothstep(1.35,2.9,hgt+(lace-0.5)*1.9);
  float streak=smoothstep(0.50,0.78,row*0.62+lace*0.38)*(0.25+0.75*uWindK)*0.62*(1.0-smoothstep(1.5,7.0,fp));
  float much=clamp(cap*1.15+streak,0.0,1.0)*uFoam;
  // the last of each wave, running up the sand and drawing back
  float run=0.5+0.5*sin(uTw*0.8+p.x*0.05+lace*5.0);
  much=max(much,(1.0-smoothstep(0.0,0.22+0.40*run,(p.z-uShoreZ)*0.05+(lace-0.5)*0.3))*(0.55+0.45*uFoam));
  float k1=1.0-smoothstep(0.08,0.45,fp),k2=1.0-smoothstep(0.02,0.14,fp);   // froth too small to see from far off
  float froth=fine*0.50+mix(0.5,nv(R1*p.xz*6.1+uSo[3].yx*3.0),k1)*0.32+mix(0.5,nv(p.xz*17.0+uSo[3]*9.0),k2)*0.18;
  float foam=smoothstep(froth-0.16,froth+0.14,much*1.18-0.06);
  vec3 foamC=(uAmb*(1.1+uFlashAmb*20.0)*(0.62+0.38*n.y*n.y)+key*0.55*(0.4+0.6*max(dot(n,uL),0.0))
      +uFlashSea*(0.30+0.5*max(dot(n,uFlashDir),0.0)))*(0.45+0.75*froth);
  return mix(col,foamC,clamp(foam,0.0,1.0));
}

void main(){
  vec2 uv=vP*uAsp;
  vec3 rd=normalize(uv.x*uR+uv.y*uU+uFl*uF);
  vec3 ro=uCam;
  // where along its first step each ray starts: spread evenly between neighbouring pixels (so the
  // enlargement smooths it away) and different every frame
  float dith=fract(52.9829189*fract(dot(floor(gl_FragCoord.xy)+floor(uJit*64.0)*5.588238,vec2(0.06711056,0.00583715))));
  // climb the ray over the waves. Nothing stands above 'top', and the eye is higher than that,
  // so only a ray that points down can meet the sea, and it starts where it dips under 'top'.
  float top=TOPH*uAmp;
  float t=-1.0;
  if(rd.y<-1.0e-4){
    float t0=(ro.y-top)/(-rd.y);
    if(t0<TMAX){
      float tt=t0+0.02,tp=t0,hp=0.0,h=1.0;
      bool hit=false;
      for(int i=0;i<72;i++){
        vec3 p=ro+rd*tt;
        h=p.y-seaM(p.xz,tt);
        if(h<0.0){hit=true;break;}
        tp=tt;hp=h;
        tt+=max(h*0.72/(0.5+max(-rd.y,0.0)),0.012*tt)+0.02;
        if(tt>TMAX)break;
      }
      if(hit){                       // it went under between the last two steps: close in on where
        float a=tp,b=tt,ha=hp,hb=h;
        for(int j=0;j<4;j++){
          float m=a+(b-a)*ha/(ha-hb);
          float hm=ro.y+rd.y*m-seaM(ro.xz+rd.xz*m,m);
          if(hm<0.0){b=m;hb=hm;}else{a=m;ha=hm;}
        }
        t=a+(b-a)*ha/(ha-hb);
      }else t=max(tt,ro.y/(-rd.y));  // far out: call it flat
    }else t=ro.y/(-rd.y);
  }
  vec3 col;
  float mask=0.0;
  if(t>0.0){
    col=shadeSea(ro,rd,t);
    col=mix(fogCol(rd),col,exp(-fogOD(ro.y,rd.y,t)));
  }else{
    vec4 s=sky(ro,rd,dith);
    col=s.rgb;mask=clamp(s.a,0.0,1.0);
  }
  // The palette arrives already run backwards through this curve, so a bare patch of sky comes
  // out the colour sky.js asked for, and only what's brighter than that rolls off toward white.
  col=col*(2.51*col+0.03)/(col*(2.43*col+0.59)+0.14);
  col=pow(clamp(col,0.0,1.0),vec3(0.4545));
  vec4 o=vec4(col,mask);
  // The eye never moves, so the sky can be built up over several frames: each one starts its rays
  // at slightly different places, and together they come out smooth. The sea changes too fast for that.
  if(uKeep>0.0&&t<=0.0)o=mix(o,texture2D(uPrev,gl_FragCoord.xy/uRes*uPrevSc),uKeep);
  gl_FragColor=o;
}`;

  const NB = 22; // points along a stroke: 17 down the main channel, 5 down a fork
  const FS_FINAL = `varying vec2 vP;
uniform sampler2D uS;
uniform vec2 uSc,uTx,uAsp;
uniform vec3 uR,uU,uF;
uniform float uFl,uT,uTw,uJit,uRain,uSlant,uPxS,uNight,uHorY;
uniform vec3 uRainCol;
uniform vec2 uBolt[${NB}];
uniform float uBoltI,uForkI;
uniform vec3 uSunS,uSunCol,uMoonS,uMoonCol,uBowS;
uniform float uSunA,uMoonA,uRays,uBow;
${NOISE_GLSL}
float seg(vec2 p,vec2 a,vec2 b){vec2 pa=p-a,ba=b-a;return length(pa-ba*clamp(dot(pa,ba)/max(dot(ba,ba),1.0e-9),0.0,1.0));}
// one sheet of falling rain: columns of streaks, each with its own pace, leaning with the wind
float streaks(vec2 p,float sc,float sp,float seed,float len,float dens){
  float x=(p.x+p.y*uSlant)*sc;
  float col=floor(x);
  vec4 r=tx(vec2(col,seed));
  float y=p.y*sc*0.11+uT*sp*sc*0.11*(0.75+0.5*r.x)+r.y*37.0;
  float row=floor(y);
  vec4 d=tx(vec2(col*3.0+row*7.0+seed,row+seed*5.0));
  float fy=y-row;
  float fx=x-col-0.5-(d.x-0.5)*0.7;
  return step(1.0-dens,d.y)*smoothstep(0.0,0.12,fy)*(1.0-smoothstep(len*0.35,len,fy))*(1.0-smoothstep(0.0,0.11,abs(fx)))*(0.4+0.6*d.z);
}
float stars(vec3 rd){
  vec3 a=abs(rd);vec2 uv;
  if(a.y>=a.x&&a.y>=a.z)uv=rd.xz/a.y;
  else if(a.x>=a.z)uv=rd.zy/a.x+vec2(3.0,0.0);
  else uv=rd.xy/a.z+vec2(0.0,5.0);
  uv*=58.0;
  vec2 id=floor(uv),fr=uv-id-0.5;
  vec4 r=tx(id);
  float d=length(fr-(r.yz-0.5)*0.5);
  return step(0.84,r.x)*(1.0-smoothstep(0.02,0.17,d))*(0.3+1.1*r.w*r.w)*(0.72+0.28*sin(uTw*(1.5+r.w*4.0)+r.y*40.0));
}
vec3 spectrum(float t){              // violet on the inside of the bow, red on the outside
  t=clamp(t,0.0,1.0)*5.0;
  vec3 c=mix(vec3(0.51,0.27,0.82),vec3(0.27,0.43,1.0),clamp(t,0.0,1.0));
  c=mix(c,vec3(0.24,0.78,0.47),clamp(t-1.0,0.0,1.0));
  c=mix(c,vec3(1.0,0.91,0.31),clamp(t-2.0,0.0,1.0));
  c=mix(c,vec3(1.0,0.59,0.20),clamp(t-3.0,0.0,1.0));
  return mix(c,vec3(0.92,0.24,0.22),clamp(t-4.0,0.0,1.0));
}
void main(){
  vec2 uv=vP*0.5+0.5;
  // the world was drawn small; enlarge it with a Catmull-Rom filter (9 taps), smoother than plain bilinear
  vec2 lo=uTx*0.5,hi=uSc-uTx*0.5;
  vec2 s=uv*uSc/uTx;
  vec2 tc=floor(s-0.5)+0.5;vec2 fr=s-tc;
  vec2 w0=fr*(-0.5+fr*(1.0-0.5*fr));
  vec2 w1=1.0+fr*fr*(-2.5+1.5*fr);
  vec2 w2=fr*(0.5+fr*(2.0-1.5*fr));
  vec2 w3=fr*fr*(-0.5+0.5*fr);
  vec2 w12=w1+w2;
  vec2 t0=clamp((tc-1.0)*uTx,lo,hi),t3=clamp((tc+2.0)*uTx,lo,hi),t12=clamp((tc+w2/w12)*uTx,lo,hi);
  vec3 c=(texture2D(uS,vec2(t0.x,t0.y)).rgb*w0.x+texture2D(uS,vec2(t12.x,t0.y)).rgb*w12.x+texture2D(uS,vec2(t3.x,t0.y)).rgb*w3.x)*w0.y
        +(texture2D(uS,vec2(t0.x,t12.y)).rgb*w0.x+texture2D(uS,vec2(t12.x,t12.y)).rgb*w12.x+texture2D(uS,vec2(t3.x,t12.y)).rgb*w3.x)*w12.y
        +(texture2D(uS,vec2(t0.x,t3.y)).rgb*w0.x+texture2D(uS,vec2(t12.x,t3.y)).rgb*w12.x+texture2D(uS,vec2(t3.x,t3.y)).rgb*w3.x)*w3.y;
  c=clamp(c,0.0,1.0);
  float m=texture2D(uS,clamp(uv*uSc,lo,hi)).a;            // how much of what's beyond the weather shows here
  vec2 pa=vP*uAsp;
  float above=smoothstep(uHorY,uHorY+uPxS*3.0,pa.y);
  // What has to stay sharp is drawn here, at the screen's full size, wherever the weather lets it through.
  if(uNight>0.01&&m>0.01){
    vec3 rd=normalize(pa.x*uR+pa.y*uU+uFl*uF);
    float hz=smoothstep(0.0,0.16,rd.y)*uNight*m;
    c+=vec3(0.80,0.88,1.0)*stars(rd)*hz;
    float mw=exp(-pow(dot(rd,vec3(0.751,-0.451,0.481))*3.6,2.0));  // and the milky way, slantwise
    c+=hz*mw*vec3(0.05,0.06,0.10)*(0.4+1.2*nv(rd.xz*7.0/(0.4+rd.y)+3.0)*nv(rd.zx*19.0/(0.4+rd.y)));
  }
  if(uSunA>0.002){
    float d=length(pa-uSunS.xy)/uSunS.z;
    float disc=1.0-smoothstep(1.0-uPxS*1.5/uSunS.z,1.0,d);
    c=mix(c,max(c,uSunCol),disc*m*uSunA);
    c+=uSunCol*exp(-d*d*0.30)*0.20*m*uSunA;
  }
  if(uMoonA>0.002){                  // a crescent, with the rest of the disc just there
    vec2 q=(pa-uMoonS.xy)/uMoonS.z;
    float aa=uPxS*1.5/uMoonS.z;
    float disc=1.0-smoothstep(1.0-aa,1.0,length(q));
    float lit=smoothstep(0.88-aa,0.88+aa,length(q-vec2(0.58,0.20)));
    float mare=nv(q*2.2+11.0)*0.6+nv(q*5.0+3.0)*0.4;
    c=mix(c,uMoonCol*(1.0-0.20*smoothstep(0.45,0.70,mare)),disc*lit*m*uMoonA);
    c+=uMoonCol*0.045*disc*(1.0-lit)*m*uMoonA;
  }
  // the stroke
  if(uBoltI>0.002){
    float dm=1.0e3,df=1.0e3;
    for(int i=0;i<16;i++)dm=min(dm,seg(pa,uBolt[i],uBolt[i+1]));
    for(int i=17;i<21;i++)df=min(df,seg(pa,uBolt[i],uBolt[i+1]));
    float w=uPxS*1.4;
    float b=(1.0-smoothstep(0.0,w,dm))*1.7+exp(-dm*dm/(w*w*40.0))*0.55+0.010/(dm*dm*700.0+0.02);
    b+=uForkI*((1.0-smoothstep(0.0,w*0.8,df))*0.9+exp(-df*df/(w*w*24.0))*0.3);
    c+=vec3(0.80,0.88,1.0)*b*uBoltI*above;
  }
  // a low sun behind broken cloud throws beams across the sky
  if(uRays>0.004){
    vec2 d=pa-uSunS.xy;float r=length(d);
    vec2 dir=d/max(r,1.0e-4);
    float b=smoothstep(0.50,0.74,nv(dir*2.6+vec2(uT*0.012,3.5))*0.6+nv(dir*6.5+vec2(9.5,-uT*0.017))*0.4);
    c=1.0-(1.0-c)*(1.0-uSunCol*b*smoothstep(0.0,0.14,r)*exp(-r*1.7)*uRays*0.55*above);
  }
  // a rainbow, opposite the sun: the bright one, the fainter second with its colours flipped,
  // and the sky inside the bow a little brighter than outside
  if(uBow>0.004){
    float r=length(pa-uBowS.xy)/uBowS.z;
    float t1=(r-0.93)/0.07,t2=(r-1.2)/0.1;
    vec3 bw=spectrum((t1-0.143)/0.714)*smoothstep(0.0,0.143,t1)*(1.0-smoothstep(0.857,1.0,t1))*0.42;
    bw+=spectrum(1.0-(t2-0.143)/0.714)*smoothstep(0.0,0.143,t2)*(1.0-smoothstep(0.857,1.0,t2))*0.14;
    bw+=vec3(0.07)*smoothstep(0.5,0.93,r)*(1.0-step(0.93,r));
    c=1.0-(1.0-c)*(1.0-bw*uBow*above);
  }
  // rain between here and there, four sheets deep
  if(uRain>0.004){
    float r=streaks(pa,26.0,7.5,11.0,0.55,0.34*uRain)*0.90
           +streaks(pa,44.0,5.2,37.0,0.50,0.42*uRain)*0.65
           +streaks(pa,76.0,3.6,71.0,0.45,0.50*uRain)*0.45
           +streaks(pa,130.0,2.5,113.0,0.40,0.55*uRain)*0.30;
    c+=uRainCol*r;
  }
  c*=1.0-0.05*dot(vP,vP);
  c+=(fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715)))+uJit)-0.5)*(1.6/255.0);
  gl_FragColor=vec4(c,1.0);
}`;

  /* ---------- how many pixels of world to work out each frame ---------- */
  // Where the browser will say how long the graphics chip spent on a frame, that is the measure:
  // the size is steered to keep the chip working about a fifth of the time. This is the backdrop to
  // a page somebody is reading, so it leaves more room than a scene that has the screen to itself.
  //
  // Elsewhere (iPhones, mostly) all there is to go on is whether frames arrive on time. The size
  // grows while they do and shrinks when they don't, and after a stumble it waits before growing
  // again, longer each time, so a device settles instead of hunting. Late frames aren't always our
  // doing, though (a browser that is saving power draws slowly whatever is asked of it), so if
  // shrinking doesn't bring them back on time the size is put back and left alone.
  class Pacer {
    constructor(P, settled) {
      this.P = P;
      this.min = 40000;
      this.max = 1000000;
      this.buf = [];
      this.gbuf = [];
      this.ok = 0;
      this.stuck = 0; // how long it has been too slow at the smallest size
      this.hold = 0;
      this.deaf = 0;
      this.wait = 20000;
      this.from = null; // where a run of late frames began: { P, med }
      this.timed = false;
      this.fast = !settled; // first time on this device: climb quickly while the picture fades in
    }
    get size() { return clamp(this.P, this.min, this.max); }
    // the chip's time on one frame, in ms. Returns true when the size changed.
    gpu(ms) {
      if (this.mute || !(ms > 0.05)) return false; // some drivers answer 0: no use
      this.timed = true;
      this.gbuf.push(ms);
      if (this.gbuf.length < 9) return false;
      const a = this.gbuf.sort((x, y) => x - y), med = a[a.length >> 1];
      this.gbuf = [];
      this.ms = med; // the last reading, for the curious
      const before = this.size;
      if (med > 9.5) this.P = before * clamp(7 / med, 0.55, 0.92);
      else if (med < 4.5) this.P = before * Math.min(this.fast ? 1.6 : 1.25, 6.5 / med);
      else this.fast = false;
      this.P = clamp(this.P, this.min, this.max);
      this.stuck = med > 30 && before <= this.min * 1.01 ? this.stuck + 1 : 0;
      return Math.abs(this.P - before) > 1;
    }
    // ms since the last frame drawn (they're drawn at most every 33). Returns true when the size changed.
    frame(ms, now) {
      if (ms > 400 || now < this.deaf) { this.buf.length = 0; return false; } // a hiccup or a hidden tab, not a measurement
      this.buf.push(ms);
      if (this.buf.length < 16) return false;
      const a = this.buf.sort((x, y) => x - y), med = a[a.length >> 1];
      this.buf = [];
      if (this.timed) {
        // The chip says it has time to spare. If frames keep arriving late all the same, stop
        // believing its stopwatch and go by the frames instead.
        this.late = med > 45 && this.ms < 9.5 ? (this.late || 0) + 1 : 0;
        if (this.late < 3) return false;
        this.timed = false;
        this.mute = true;
      }
      const before = this.size;
      if (med > 41) {
        this.ok = 0;
        this.fast = false;
        if (!this.from) this.from = { P: before, med };
        else if (before <= this.from.P * 0.62 && med > this.from.med * 0.9) {
          // much smaller and no quicker: the lateness isn't ours. Put it back and stop listening a while.
          this.P = this.from.P;
          this.from = null;
          this.stuck = 0;
          this.deaf = now + 120000;
          return true;
        }
        this.stuck = before <= this.min * 1.01 ? this.stuck + 1 : 0;
        this.P = Math.max(this.min, before * (med > 60 ? 0.7 : 0.84));
        this.hold = now + this.wait;
        this.wait = Math.min(this.wait * 2, 480000);
      } else if (med < 36.5) {
        this.stuck = 0;
        this.from = null;
        if (++this.ok >= (this.fast ? 1 : 3) && now > this.hold && before < this.max) {
          this.ok = 0;
          this.P = Math.min(this.max, before * (this.fast ? 1.3 : 1.12));
        }
      }
      return Math.abs(this.P - before) > 1;
    }
  }

  // What this device made of it last time: { ok, px, t }
  const KEY = 'daybook-world';
  const recall = () => { try { return JSON.parse(localStorage.getItem(KEY) || 'null') || {}; } catch { return {}; } };
  const remember = o => { try { localStorage.setItem(KEY, JSON.stringify({ ...recall(), ...o, t: Date.now() })); } catch { /* private mode: fine */ } };

  // The palette is given as it should look on the screen. Undo the screen's curve, then the
  // shader's tone curve, to get what the shader has to start from.
  const lin = c => c.map(v => Math.pow(clamp(v / 255, 0, 1), 2.2));
  const untone = y => {
    y = Math.min(y, 0.93);
    const a = 2.51 - 2.43 * y, b = 0.59 * y - 0.03;
    return (b + Math.sqrt(b * b + 4 * a * 0.14 * y)) / (2 * a);
  };
  const scene = c => lin(c).map(untone);

  class World3D {
    constructor(host) {
      const was = recall();
      this.expected = was.ok === 1; // it worked here before: worth a moment's wait rather than painting first
      this.ready = false;           // the shaders are built
      this.dead = false;            // gave up: the painting has it from here
      this.lost = false;
      this.flash = 0;               // how bright the lightning is just now, 0..1, for whoever draws the foreground
      this.t = rand(0, 900);        // a different sea every visit
      this.flashes = [];
      this.ph32 = new Float32Array(NW);
      this.co = new Float64Array(8);
      this.so = new Float64Array(8);
      this.ci = [rand(0, 200), rand(0, 200)];
      for (let i = 0; i < 8; i++) { this.co[i] = rand(0, 256); this.so[i] = rand(0, 256); }
      this.shaft = rand(0, 200);
      this.bolt = new Float32Array(NB * 2);
      this.gap = 0.6;
      this.hfov = 0.6;
      this.timers = new Set();
      this.coarse = matchMedia('(pointer: coarse)').matches;
      this.pacer = new Pacer(was.px > 40000 ? was.px : this.coarse ? 150000 : 260000, was.px > 40000);

      const cv = document.createElement('canvas');
      cv.id = 'world';
      cv.setAttribute('aria-hidden', 'true');
      cv.style.opacity = '0';
      this.cv = cv;
      cv.addEventListener('webglcontextlost', e => {
        e.preventDefault();
        this.lost = true;
        // phones take the graphics context away now and then; if it isn't handed back, paint instead
        this.later(() => this.lost && this.fail('the graphics context was taken away'), 2500);
      });
      cv.addEventListener('webglcontextrestored', () => {
        try { this.ready = false; this.setup(); this.lost = false; this.cw = 0; this.resize(); }
        catch (e) { this.fail(e.message || e); }
      });
      const opts = { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', failIfMajorPerformanceCaveat: query.get('gl') !== 'soft' };
      const gl = (query.get('gl') === '1' ? null : cv.getContext('webgl2', opts)) || cv.getContext('webgl', opts);
      if (!gl) throw new Error('no WebGL here');
      this.gl = gl;
      this.GL2 = typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext;
      try { this.setup(); }
      catch (e) { gl.getExtension('WEBGL_lose_context')?.loseContext(); throw e; }
      host.parentNode.insertBefore(cv, host); // under the painting's canvas, which keeps the foreground
      this.resize();
    }

    /* ---- programs */
    // Build a program from shaders written in the older dialect (attribute, varying, gl_FragColor),
    // turned into the newer one where the context is WebGL 2. The work goes on in the background
    // where the browser allows: done() says when it's over, and throws if it failed.
    compile(vs, fs) {
      const gl = this.gl, GL2 = this.GL2;
      const lodExt = !GL2 && gl.getExtension('EXT_shader_texture_lod');
      const TX = GL2
        ? '#define TX(p) texelFetch(uN,ivec2(p)&255,0)\n'
        : lodExt
          ? '#define TX(p) texture2DLodEXT(uN,(mod(p,256.0)+0.5)/256.0,0.0)\n'
          : '#define TX(p) texture2D(uN,(mod(p,256.0)+0.5)/256.0)\n';
      const vsrc = GL2 ? '#version 300 es\n#define attribute in\n#define varying out\n' + vs : vs;
      const fsrc = GL2
        ? '#version 300 es\nprecision highp float;\nprecision highp int;\n#define varying in\n#define texture2D texture\nout vec4 fragColor;\n#define gl_FragColor fragColor\n' + TX + fs
        : (lodExt ? '#extension GL_EXT_shader_texture_lod : enable\n' : '') + 'precision highp float;\n' + TX + fs;
      const p = gl.createProgram();
      const shaders = [[gl.VERTEX_SHADER, vsrc], [gl.FRAGMENT_SHADER, fsrc]].map(([type, src]) => {
        const sh = gl.createShader(type);
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        gl.attachShader(p, sh);
        return sh;
      });
      gl.bindAttribLocation(p, 0, 'aP');
      gl.linkProgram(p);
      const par = gl.getExtension('KHR_parallel_shader_compile');
      const prog = { p, u: null };
      prog.done = () => {
        if (prog.u) return true;
        if (par && !gl.getProgramParameter(p, par.COMPLETION_STATUS_KHR)) return false;
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
          const why = shaders.map(sh => gl.getShaderInfoLog(sh)).join('') || gl.getProgramInfoLog(p);
          throw new Error('shader: ' + why);
        }
        prog.u = {};
        const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
        for (let i = 0; i < n; i++) {
          const name = gl.getActiveUniform(p, i).name;
          prog.u[name.replace(/\[0\]$/, '')] = gl.getUniformLocation(p, name);
        }
        return true;
      };
      return prog;
    }
    setup() {
      const gl = this.gl;
      this.asked = performance.now();
      this.pScene = this.compile(VS, FS_SCENE);
      this.pFinal = this.compile(VS, FS_FINAL);
      // the table of noise, on unit 0
      this.noiseTex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.noiseTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, NT, NT, 0, gl.RGBA, gl.UNSIGNED_BYTE, packed);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
      // one triangle that covers the screen, on attribute 0
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      // two small pictures, drawn into turn about: this frame's, and last frame's for it to build on
      this.fbo = [gl.createFramebuffer(), gl.createFramebuffer()];
      this.sceneTex = [gl.createTexture(), gl.createTexture()];
      this.cur = 0;
      this.fresh = true; // nothing to build on yet
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      // a stopwatch on the chip itself, where the browser offers one
      this.timer = this.GL2 ? gl.getExtension('EXT_disjoint_timer_query_webgl2') : null;
      this.query = null;
      this.timing = false;
    }
    // read the stopwatch started a few frames back, if its answer is in; true when the size changed
    clockChip() {
      const gl = this.gl;
      if (!this.timer || !this.query || this.timing) return false;
      if (!gl.getQueryParameter(this.query, gl.QUERY_RESULT_AVAILABLE)) return false;
      const spoiled = gl.getParameter(this.timer.GPU_DISJOINT_EXT);
      const ms = gl.getQueryParameter(this.query, gl.QUERY_RESULT) / 1e6;
      gl.deleteQuery(this.query);
      this.query = null;
      return spoiled ? false : this.pacer.gpu(ms);
    }

    /* ---- size */
    resize() {
      if (this.dead) return;
      const cssW = this.cv.clientWidth, cssH = this.cv.clientHeight;
      if (!cssW || !cssH) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      let w = Math.max(2, Math.round(cssW * dpr)), h = Math.max(2, Math.round(cssH * dpr));
      const k = Math.sqrt(Math.min(1, MAXPX / (w * h)));
      w = Math.round(w * k); h = Math.round(h * k);
      if (w === this.cw && h === this.ch) return;
      this.cw = w; this.ch = h;
      this.cv.width = w; this.cv.height = h;
      this.asp = w >= h ? [w / h, 1] : [1, h / w];
      const pc = this.pacer;
      pc.max = Math.min(this.coarse ? 420000 : 1000000, w * h);
      pc.min = Math.min(40000, pc.max);
      // the small picture's canvas is as big as it will ever be asked to be; less of it is used when slow
      const s = Math.sqrt(pc.max / (w * h));
      this.texW = Math.ceil(w * s) + 2;
      this.texH = Math.ceil(h * s) + 2;
      if (!this.lost) {
        const gl = this.gl;
        gl.activeTexture(gl.TEXTURE1);
        for (let i = 0; i < 2; i++) {
          gl.bindTexture(gl.TEXTURE_2D, this.sceneTex[i]);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, this.texW, this.texH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo[i]);
          gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.sceneTex[i], 0);
        }
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        this.fresh = true;
      }
      this.layout();
    }
    layout() {
      const k = Math.sqrt(this.pacer.size / (this.cw * this.ch));
      this.rw = clamp(Math.round(this.cw * k), 16, this.texW);
      this.rh = clamp(Math.round(this.ch * k), 16, this.texH);
    }

    later(fn, ms) {
      const id = setTimeout(() => { this.timers.delete(id); if (!this.dead) fn(); }, ms);
      this.timers.add(id);
    }
    // can't go on: step aside for the painting
    fail(why, slow) {
      if (this.dead) return;
      this.dead = true;
      this.ready = false;
      console.warn('Daybook: painting the sky instead.', why);
      if (slow) remember({ ok: 0 });
      for (const id of this.timers) clearTimeout(id);
      this.timers.clear();
      this.gl.getExtension('WEBGL_lose_context')?.loseContext();
      this.cv.remove();
    }

    /* ---- lightning */
    // km away. Near ones come down in front of us; far ones stay up in the cloud.
    strike(km = 3, strength = 0.8) {
      const near = km < 4.2;
      const az = rand(-1, 1) * this.hfov * (near ? 0.78 : 1.3);
      const d = clamp(km * 1000, 1400, 16000);
      const dir = [Math.sin(az), 0, Math.cos(az)];
      const fl = { t0: this.t, km, dir, pos: [dir[0] * d, near ? CB + 300 : CB + rand(200, 900), dir[2] * d], pulses: [], bolt: null };
      // a stroke is rarely one stroke: the channel re-lights two, three, four times
      const n = strength > 0.5 ? Math.round(rand(2, 4)) : Math.random() < 0.4 ? 2 : 1;
      let t = 0;
      for (let i = 0; i < n; i++) {
        fl.pulses.push({ t, life: rand(0.05, 0.16), k: (i ? rand(0.45, 1) : 1) * lerp(0.55, 1, strength) });
        t += rand(0.07, 0.22);
      }
      fl.end = t + 0.7;
      if (near) fl.bolt = this.channel(dir, d);
      this.flashes.push(fl);
    }
    // the path a stroke takes from the cloud to the sea: start straight, then kink every half
    channel(dir, d) {
      const lat = [dir[2], 0, -dir[0]]; // across our line of sight
      const top = CB + 60, n = 16;
      const kink = amp => {
        const a = new Float32Array(n + 1);
        a[n] = rand(-1, 1) * amp * 1.6;
        for (let step = n; step > 1; step >>= 1) {
          for (let i = 0; i < n; i += step) a[i + step / 2] = (a[i] + a[i + step]) / 2 + rand(-1, 1) * amp;
          amp *= 0.56;
        }
        return a;
      };
      const off = kink(top * 0.1), dep = kink(top * 0.07);
      const pts = [];
      for (let i = 0; i <= n; i++) pts.push([dir[0] * d + lat[0] * off[i] + dir[0] * dep[i], top * (1 - i / n), dir[2] * d + lat[2] * off[i] + dir[2] * dep[i]]);
      // a fork that sets off sideways partway down and gives out in mid-air
      const j = 4 + Math.floor(Math.random() * 6);
      const side = Math.random() < 0.5 ? -1 : 1;
      const len = top * rand(0.2, 0.38);
      let p = pts[j];
      for (let i = 0; i < 5; i++) {
        pts.push(p);
        const s = side * len * 0.25 * rand(0.4, 1.3);
        p = [p[0] + lat[0] * s, p[1] - len * 0.25 * rand(0.6, 1.2), p[2] + lat[2] * s];
      }
      return { pts, fork: Math.random() < 0.75 };
    }

    // how much cloud the shader will draw over a spot (the same sum as cov2 there)
    cover(x, z, cov) {
      const o = this.co, qx = x * COVF, qz = z * COVF;
      const c = nzv(qx + o[0], qz + o[1]) * 0.52
        + nzv((T1[0] * qx - T1[1] * qz) * 2.7 + o[2], (T1[1] * qx + T1[0] * qz) * 2.7 + o[3]) * 0.3
        + nzv((T2[0] * qx - T2[1] * qz) * 6.3 + o[4], (T2[1] * qx + T2[0] * qz) * 6.3 + o[5]) * 0.18;
      return sstep(1 - cov, 1.22 - cov, c);
    }

    /* ---- a frame */
    // env is the day as sky.js has it (see render() there). dt: seconds since the last frame.
    // ms: the same, unclamped, for judging whether the device is keeping up. Returns true if it drew.
    draw(env, dt, now, ms) {
      if (this.dead || this.lost) return false;
      if (!this.ready) {
        try { if (!this.pScene.done() || !this.pFinal.done()) return false; }
        catch (e) { this.fail(e.message || e); return false; }
        this.ready = true;
        this.built = Math.round(performance.now() - this.asked); // how long the shaders took to build, ms, for the curious
        this.pacer.deaf = now + 1500; // the first frames are slow for reasons of their own
      }
      if (!this.cw) { this.resize(); if (!this.cw) return false; }
      if (this.pacer.frame(ms, now) | this.clockChip()) {
        this.layout();
        remember({ ok: 1, px: Math.round(this.pacer.size) });
      }
      if (this.pacer.stuck >= 4) { this.fail('this device can\'t keep up with it', true); return false; }

      const gl = this.gl, asp = this.asp, W = env.W, H = env.H;
      const calm = env.reduce ? 0.25 : 1;
      this.t += dt * calm;
      const t = this.t;
      const { cover, rain, storm, wind } = env;

      // the eye: on the dune, still, looking out to sea with the horizon where the painting has it
      const pitch = Math.atan(((2 * env.horizon - 1) * asp[1]) / FL);
      const F = [0, Math.sin(pitch), Math.cos(pitch)], R = [1, 0, 0], U = [0, Math.cos(pitch), -Math.sin(pitch)];
      const cam = [0, CAM_H, 0];
      this.hfov = Math.atan(asp[0] / FL);
      // a place on the page (CSS pixels) in the shaders' own units, and as a direction out into the world
      const onScreen = (x, y) => [(2 * x / W - 1) * asp[0], (1 - 2 * y / H) * asp[1]];
      const outward = (x, y) => { const [u, v] = onScreen(x, y); return norm([u, v * U[1] + FL * F[1], v * U[2] + FL * F[2]]); };
      const px = (2 * asp[1]) / H; // one CSS pixel, in those units
      // where a point in the world lands on the screen (or null, behind us)
      const project = p => {
        const d = [p[0] - cam[0], p[1] - cam[1], p[2] - cam[2]], z = dot(d, F);
        return z > 1 ? [(dot(d, R) * FL) / z, (dot(d, U) * FL) / z] : null;
      };
      const down = pitch - Math.atan(((2 * env.shore - 1) * asp[1]) / FL); // how far below level the waterline on the sand is
      const shoreZ = CAM_H / Math.tan(clamp(-down, 0.03, 1.2));

      // the weather, in the world's terms
      const amp = lerp(0.09, 0.3, sstep(0.1, 0.5, wind)) + 0.5 * storm;
      const cov = 0.34 + 0.36 * cover + 0.1 * sstep(0.55, 1, cover);
      const thick = lerp(520, 900, sstep(0.3, 0.8, cover)) + 700 * storm;
      const windK = clamp(wind * 1.3 + storm * 0.3, 0, 1.4);
      const fogD = 0.00005 + 0.00006 * cover + 0.0007 * rain + 0.0005 * storm + 0.00005 * Math.exp(-(((env.elev - 0.05) / 0.15) ** 2));

      // every wave's phase, kept wrapped so hours in it's as exact as the first second
      for (let i = 0; i < NW; i++) this.ph32[i] = (WAVES[i].p0 - WAVES[i].w * t) % TAU;

      // the weather drifts down the wind: each layer of the noise at its own pace, so the clouds
      // change as they go rather than sliding past as one sheet
      const step = dt * calm;
      const drift = (arr, i, freq, speed, cross, wd, turn) => {
        let vx = wd[0] * speed - wd[1] * cross, vz = wd[1] * speed + wd[0] * cross;
        if (turn) [vx, vz] = [turn[0] * vx - turn[1] * vz, turn[1] * vx + turn[0] * vz]; // a layer the shader turns
        arr[i] = (((arr[i] - vx * freq * step) % 256) + 256) % 256;
        arr[i + 1] = (((arr[i + 1] - vz * freq * step) % 256) + 256) % 256;
      };
      const wk = 0.4 + 0.8 * wind + 0.5 * storm;
      drift(this.co, 0, COVF, 16 * wk, 0, ALOFT);
      drift(this.co, 2, COVF * 2.7, 19 * wk, 2, ALOFT, T1);
      drift(this.co, 4, COVF * 6.3, 23 * wk, -3, ALOFT, T2);
      drift(this.co, 6, 0.0043, 27 * wk, 4, ALOFT);
      drift(this.so, 0, 0.83, 1.6, 0, WIND);
      drift(this.so, 2, 2.9, 1.1, 0.3, WIND);
      drift(this.so, 4, 0.42, 0.7 * (0.5 + 0.5 * windK), 0, WIND);
      drift(this.so, 6, 1.9, 0.9 * (0.5 + 0.5 * windK), 0.1, WIND, T2);
      this.shaft = (this.shaft + step * 0.035 * wk) % 256;
      this.ci[0] = (this.ci[0] + step * 0.0011) % 256;
      this.ci[1] = (this.ci[1] + step * 0.0003) % 256;

      // the sun and the moon: sky.js says where on the screen, which makes them directions here
      let sunDir = [0, -1, 0], glow = [0, 0, 0], sunS = [9, 9, 0.01], sunCol = [1, 1, 1], sunA = 0, sunI = 0, sunLin = [1, 1, 1];
      if (env.sun) {
        const s = env.sun;
        sunDir = outward(s.x, s.y);
        sunLin = lin(s.c);
        const up = sstep(-0.18, 0.02, env.elev); // its glow outlasts it a little
        glow = sunLin.map(v => v * up * s.a * lerp(1.7, 0.8, s.hi));
        const [u, v] = onScreen(s.x, s.y);
        sunS = [u, v, s.R * lerp(0.7, 0.55, s.hi) * px];
        sunCol = s.c.map(c => lerp(c, 255, 0.3) / 255);
        sunA = 0.4 + 0.6 * s.a;
        sunI = sstep(-0.04, 0.14, env.elev) * s.a;
      }
      let moonDir = [0, -1, 0], moonGlow = [0, 0, 0], moonS = [9, 9, 0.01], moonA = 0, moonI = 0;
      if (env.moon) {
        const m = env.moon;
        moonDir = outward(m.x, m.y);
        moonI = m.a;
        moonGlow = [0.42, 0.58, 0.9].map(v => v * 0.34 * m.a);
        const [u, v] = onScreen(m.x, m.y);
        moonS = [u, v, m.R * px];
        moonA = m.v;
      }
      // whichever of the two is lighting things
      let L, LCol;
      if (sunI > 0.004 || !env.moon) {
        L = norm([sunDir[0], Math.max(sunDir[1], 0.04), sunDir[2]]);
        LCol = sunLin.map(v => v * sunI * lerp(1.3, 2, env.sun ? env.sun.hi : 0));
      } else {
        L = norm([moonDir[0], Math.max(moonDir[1], 0.05), moonDir[2]]);
        LCol = [0.42, 0.58, 0.9].map(v => v * 0.4 * moonI);
      }
      // is there a cloud between us and it?
      const ls = (CB + 300) / L[1];
      const gap = 1 - this.cover(L[0] * ls, L[2] * ls, cov);
      this.gap += (gap - this.gap) * (dt > 0 ? 1 - Math.exp(-step / 1.5) : 1);

      const zen = scene(env.zen), mid = scene(env.mid), hor = scene(env.hor);
      const amb = [0, 1, 2].map(i => Math.max((zen[i] + mid[i]) * 0.45, [0.006, 0.012, 0.018][i]));

      // lightning: the brightest stroke going decides where the light is
      let I = 0, boltI = 0, forkI = 0, fl = null;
      this.flashes = this.flashes.filter(x => t - x.t0 < x.end);
      for (const x of this.flashes) {
        const age = t - x.t0;
        let v = 0;  // the light it throws: flickering while the channel is lit, then dying away
        let bv = 0; // the channel itself: gone almost at once
        for (const p of x.pulses) {
          const a = age - p.t;
          if (a < 0) continue;
          v = Math.max(v, a < p.life ? p.k * rand(0.7, 1) : p.k * Math.max(0, 1 - (a - p.life) / 0.26) ** 2);
          bv = Math.max(bv, a < p.life ? p.k : p.k * Math.max(0, 1 - (a - p.life) / 0.07));
        }
        if (v > I) { I = v; fl = x; }
        if (x.bolt && bv > boltI) {
          const pts = x.bolt.pts.map(project);
          if (!pts.every(Boolean)) continue;
          pts.forEach((p, i) => this.bolt.set(p, i * 2));
          boltI = bv;
          // the fork shows on the first stroke only; the re-strikes keep to the main channel
          forkI = x.bolt.fork && age < x.pulses[0].life + 0.07 ? 1 : 0;
        }
      }
      const km = fl ? fl.km : 5;
      const FC = [0.62, 0.76, 1.0];
      const lift = 1 + env.L; // by day there's more for it to outshine
      const flashCol = FC.map(c => c * I * 3.2 * lift);
      const seaAtt = (I * 0.8 * lift) / (1 + (km / 2.4) ** 2);
      const flashSea = FC.map(c => c * seaAtt);
      const flashAmb = I * clamp(1.1 / (0.5 + km), 0.05, 1) * 0.1;
      const flashFog = clamp(1.4 / (0.6 + km * 0.9), 0.03, 1) * 0.02;
      this.flash = clamp(I * clamp(2.2 / (0.6 + km), 0.15, 1), 0, 1);

      if (this.timer && !this.query && dt > 0) {
        this.query = gl.createQuery();
        gl.beginQuery(this.timer.TIME_ELAPSED_EXT, this.query);
        this.timing = true;
      }
      const v3 = (loc, v) => gl.uniform3f(loc, v[0], v[1], v[2]);

      // ---- the world, small
      const ps = this.pScene;
      const into = (this.cur ^= 1), from = into ^ 1;
      gl.bindFramebuffer(gl.FRAMEBUFFER, this.fbo[into]);
      gl.viewport(0, 0, this.rw, this.rh);
      gl.useProgram(ps.p);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.sceneTex[from]);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.noiseTex);
      let u = ps.u;
      gl.uniform1i(u.uN, 0);
      gl.uniform1i(u.uPrev, 2);
      gl.uniform2f(u.uRes, this.rw, this.rh);
      gl.uniform2f(u.uPrevSc, (this.prw || this.rw) / this.texW, (this.prh || this.rh) / this.texH);
      // lightning has to land at once, so while it flickers less of the last frame is kept
      const lit = I > 0.01 || this.wasLit;
      gl.uniform1f(u.uKeep, this.fresh ? 0 : lit ? 0.3 : 0.8);
      this.wasLit = I > 0.01;
      this.fresh = false;
      this.prw = this.rw; this.prh = this.rh;
      v3(u.uCam, cam); v3(u.uR, R); v3(u.uU, U); v3(u.uF, F);
      gl.uniform2f(u.uAsp, asp[0], asp[1]);
      gl.uniform1f(u.uFl, FL);
      gl.uniform1f(u.uJit, Math.random());
      gl.uniform1f(u.uPix, (2 * asp[1]) / (this.rh * FL));
      gl.uniform1f(u.uTw, t % 1000);
      gl.uniform1fv(u.uPh, this.ph32);
      gl.uniform1f(u.uAmp, amp);
      gl.uniform1f(u.uRain, clamp(rain, 0, 1.2));
      gl.uniform1f(u.uCov, cov);
      gl.uniform1f(u.uThick, thick);
      gl.uniform1f(u.uWindK, windK);
      gl.uniform1f(u.uFoam, 0.12 + 0.88 * sstep(0.3, 0.85, wind));
      gl.uniform1f(u.uFogD, fogD);
      gl.uniform1f(u.uShaft, this.shaft);
      gl.uniform1f(u.uTopY, Math.sin(Math.min(pitch + Math.atan(asp[1] / FL), 1.5)));
      gl.uniform1f(u.uShoreZ, shoreZ);
      gl.uniform1f(u.uCirrus, 1 - 0.75 * sstep(0.3, 0.9, cover));
      gl.uniform1f(u.uGap, this.gap);
      gl.uniform1f(u.uGlit, sunI > 0.004 || !env.moon ? 0.6 : 0.3);
      gl.uniform2fv(u.uCo, Float32Array.from(this.co));
      gl.uniform2fv(u.uSo, Float32Array.from(this.so));
      gl.uniform2f(u.uCi, this.ci[0], this.ci[1]);
      v3(u.uZen, zen); v3(u.uMid, mid); v3(u.uHor, hor); v3(u.uAmb, amb);
      const dim = 1 - 0.3 * env.N; // by night they're left to the moon to pick out
      v3(u.uLit, scene(env.lit).map(v => v * dim));
      v3(u.uShade, scene(env.shade).map((v, i) => v * [0.72, 0.75, 0.83][i] * dim)); // the shaded side: darker and bluer than the painting's, now there's shape to show
      v3(u.uSunDir, sunDir); v3(u.uGlow, glow); v3(u.uMoonDir, moonDir); v3(u.uMoonGlow, moonGlow);
      v3(u.uL, L); v3(u.uLCol, LCol);
      v3(u.uFlashPos, fl ? fl.pos : [0, 1200, 9000]);
      v3(u.uFlashDir, fl ? norm(fl.pos) : [0, 0.3, 0.95]);
      v3(u.uFlashCol, flashCol); v3(u.uFlashSea, flashSea);
      gl.uniform1f(u.uFlashAmb, flashAmb);
      gl.uniform1f(u.uFlashFog, flashFog);
      gl.uniform1f(u.uFlashR, 1 / (800 * 800));
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      // ---- enlarged to the screen, with what belongs to the screen
      const pf = this.pFinal;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, this.cw, this.ch);
      gl.useProgram(pf.p);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.sceneTex[into]);
      u = pf.u;
      gl.uniform1i(u.uN, 0);
      gl.uniform1i(u.uS, 1);
      gl.uniform2f(u.uSc, this.rw / this.texW, this.rh / this.texH);
      gl.uniform2f(u.uTx, 1 / this.texW, 1 / this.texH);
      gl.uniform2f(u.uAsp, asp[0], asp[1]);
      v3(u.uR, R); v3(u.uU, U); v3(u.uF, F);
      gl.uniform1f(u.uFl, FL);
      gl.uniform1f(u.uT, t % 600);
      gl.uniform1f(u.uTw, env.reduce ? 0 : t % 1000);
      gl.uniform1f(u.uJit, Math.random());
      gl.uniform1f(u.uRain, env.reduce ? rain * 0.5 : clamp(rain, 0, 1.2));
      gl.uniform1f(u.uSlant, 0.1 + 0.3 * wind + 0.15 * storm);
      gl.uniform1f(u.uPxS, (2 * asp[1]) / this.ch);
      gl.uniform1f(u.uNight, env.N * (1 - 0.6 * sstep(0.6, 1, cover)));
      gl.uniform1f(u.uHorY, (1 - 2 * env.horizon) * asp[1]);
      const rc = lerp(0.07, 0.105, env.L) * (0.6 + 0.4 * rain) + flashAmb * 1.2 + seaAtt * 0.05;
      gl.uniform3f(u.uRainCol, rc * 0.86, rc * 0.93, rc);
      gl.uniform2fv(u.uBolt, this.bolt);
      gl.uniform1f(u.uBoltI, boltI);
      gl.uniform1f(u.uForkI, forkI);
      v3(u.uSunS, sunS); v3(u.uSunCol, sunCol);
      gl.uniform1f(u.uSunA, sunA);
      v3(u.uMoonS, moonS);
      gl.uniform3f(u.uMoonCol, 1.0, 0.98, 0.9);
      gl.uniform1f(u.uMoonA, moonA);
      gl.uniform1f(u.uRays, env.sun ? env.rays : 0);
      gl.uniform1f(u.uBow, env.bow);
      if (env.bow > 0.004) { const [bx, by] = onScreen(env.bowAt.x, env.bowAt.y); gl.uniform3f(u.uBowS, bx, by, env.bowAt.R * px); }
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      if (this.timing) {
        gl.endQuery(this.timer.TIME_ELAPSED_EXT);
        this.timing = false;
      }
      if (!this.shown) { this.shown = true; remember({ ok: 1 }); }
      return true;
    }
  }

  window.Daybook3D = {
    // host: the painting's canvas, which this slips its own canvas under. null where it can't be
    // done (or has been asked not to be), so the caller paints instead.
    create(host) {
      const gl = query.get('gl');
      if (gl === 'off' || query.has('puffs')) return null;
      // a device that couldn't keep up isn't asked again for a few days
      const was = recall();
      if (was.ok === 0 && gl !== 'on' && gl !== 'soft' && Date.now() - (was.t || 0) < 3 * 864e5) return null;
      try { return (this.world = new World3D(host)); } // kept where the console can reach it, for the curious
      catch (e) { console.warn('Daybook: painting the sky instead.', e.message || e); return null; }
    },
  };
})();
