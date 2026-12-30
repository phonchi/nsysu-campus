/** v22 節慶: falling snow and fireworks, one draw call each. Positions are computed in the vertex shader from the time. */
import * as T from 'three';
import type { Tier } from '../render/quality';
import { BURST_S, CONFETTI, random, RISE_S, SLOTS, type Shell } from './show';

/** Shared by fireworks, ornaments and the panel's swatches. */
export const FESTIVE_COLORS = ['#ff5a4f', '#ffc83d', '#4fd67a', '#4fb7ff', '#c58bff', '#fff0d0'] as const;
export const COLOR_NAMES = ['紅', '金', '綠', '藍', '紫', '白'] as const;
const FLAKES: Record<Tier, number> = { A: 1200, B: 600, C: 250 }, SPARKS: Record<Tier, number> = { A: 4680, B: 3240, C: 2016 };
const OUTPUT = '#include <tonemapping_fragment>\n#include <colorspace_fragment>';
/** Pixels a one-metre object covers at one metre distance. */
export const pointScale = (camera: T.PerspectiveCamera, bufferHeight: number) => bufferHeight / (2 * Math.tan(T.MathUtils.degToRad(camera.fov) / 2));

export class Snow {
  readonly points: T.Points<T.BufferGeometry, T.ShaderMaterial>;
  private amount = 0;
  constructor(tier: Tier) {
    const n = FLAKES[tier], r = random(20261225), at = new Float32Array(n * 3), seed = new Float32Array(n);
    for (let i = 0; i < n; i++) { at.set([r(), r(), r()], i * 3); seed[i] = r(); }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(at, 3)); g.setAttribute('aSeed', new T.BufferAttribute(seed, 1));
    this.points = new T.Points(g, new T.ShaderMaterial({
      name: 'Festival snow', transparent: true, depthWrite: false, fog: false,
      uniforms: { uTime: { value: 0 }, uCentre: { value: new T.Vector3() }, uScale: { value: 600 }, uAmount: { value: 0 }, uFlake: { value: tier === 'C' ? .085 : .068 } },
      vertexShader: `attribute float aSeed; uniform float uTime,uScale,uAmount,uFlake; uniform vec3 uCentre; varying float vA;
const vec3 BOX=vec3(21.,13.,21.);
void main(){ vec3 p=position*BOX; float s=6.2832*aSeed;
 p.y-=uTime*(.75+.6*aSeed); p.x+=.35*sin(uTime*.7+s)+uTime*.22; p.z+=.35*cos(uTime*.55+s*1.7);
 p=mod(p-uCentre,BOX)-BOX*.5; float edge=max(max(abs(p.x)/10.5,abs(p.z)/10.5),abs(p.y)/6.5);
 vec4 mv=viewMatrix*vec4(p+uCentre,1.); float d=-mv.z;
 vA=uAmount*(1.-smoothstep(.72,1.,edge))*smoothstep(.5,1.4,d)*(.55+.45*aSeed);
 gl_Position=vA<.01?vec4(2.,2.,2.,1.):projectionMatrix*mv; gl_PointSize=clamp(uFlake*(.7+.7*aSeed)*uScale/max(d,.1),1.5,24.); }`,
      fragmentShader: `varying float vA; void main(){ float r=length(gl_PointCoord-.5)*2.; float a=vA*(1.-smoothstep(.45,1.,r)); if(a<.01)discard; gl_FragColor=vec4(.93,.96,1.,a);
${OUTPUT}
}`,
    }));
    this.points.name = 'Festival snow'; this.points.frustumCulled = false; this.points.renderOrder = 6; this.points.visible = false;
  }
  update(dt: number, camera: T.PerspectiveCamera, scale: number, open: boolean, calm: boolean) {
    this.amount = T.MathUtils.clamp(this.amount + (open ? dt : -dt) / .6, 0, 1);
    const u = this.points.material.uniforms;
    u.uTime.value += dt * (calm ? .45 : 1); u.uAmount.value = this.amount * (calm ? .7 : 1); u.uScale.value = scale; u.uCentre.value.setFromMatrixPosition(camera.matrixWorld);
    this.points.visible = this.amount > .01;
    this.points.geometry.setDrawRange(0, calm ? this.points.geometry.getAttribute('position').count >> 1 : Infinity);
  }
  dispose() { this.points.removeFromParent(); this.points.geometry.dispose(); this.points.material.dispose(); }
}

export class Fireworks {
  readonly points: T.Points<T.BufferGeometry, T.ShaderMaterial>;
  private readonly palette = FESTIVE_COLORS.map(c => new T.Color(c));
  /** A shell keeps its slot (and with it its sparks) from launch to end; one that found no slot is left out for good. */
  private readonly slots: (string | undefined)[] = Array(SLOTS).fill(undefined);
  private readonly dropped = new Set<string>();
  constructor(tier: Tier) {
    const each = SPARKS[tier] / SLOTS, n = each * SLOTS, r = random(20270101), dir = new Float32Array(n * 3), info = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const k = i % each, y = 1 - 2 * (k + .5) / each, a = k * 2.399963, q = Math.sqrt(1 - y * y);
      dir.set([Math.cos(a) * q, y, Math.sin(a) * q], i * 3); info.set([Math.floor(i / each), k ? (k + .5) / each : -1, r()], i * 3); // the first point of a slot is the glow of its burst
    }
    const g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(dir, 3)); g.setAttribute('aInfo', new T.BufferAttribute(info, 3));
    const vec4s = () => Array.from({ length: SLOTS }, () => new T.Vector4()), colors = () => Array.from({ length: SLOTS }, () => new T.Color());
    this.points = new T.Points(g, new T.ShaderMaterial({
      name: 'Festival fireworks', transparent: true, depthWrite: false, fog: false, blending: T.AdditiveBlending,
      uniforms: { uShell: { value: vec4s() }, uKind: { value: vec4s() }, uA: { value: colors() }, uB: { value: colors() }, uScale: { value: 600 }, uCalm: { value: 0 }, uGain: { value: tier === 'C' ? 1.3 : 1.05 }, uSpark: { value: tier === 'A' ? 3 : tier === 'B' ? 3.5 : 4.8 } },
      vertexShader: `attribute vec3 aInfo; uniform vec4 uShell[${SLOTS}]; uniform vec4 uKind[${SLOTS}]; uniform vec3 uA[${SLOTS}]; uniform vec3 uB[${SLOTS}]; uniform float uScale,uCalm,uSpark; varying vec4 vC;
const float RISE=${RISE_S.toFixed(2)}, LIFE=${BURST_S.toFixed(2)};
vec2 star(float u){ float a=u*10.,k=floor(a),f=a-k; float r0=mod(k,2.)<.5?1.:.42,r1=mod(k,2.)<.5?.42:1.; float t0=1.5708+k*.62832,t1=t0+.62832; return mix(r0*vec2(cos(t0),sin(t0)),r1*vec2(cos(t1),sin(t1)),f); }
vec2 heart(float u){ float t=u*6.28318; float s=sin(t); return vec2(16.*s*s*s,13.*cos(t)-5.*cos(2.*t)-2.*cos(3.*t)-cos(4.*t))/16.; }
void main(){ int i=int(aInfo.x+.5); vec4 sh=uShell[i],k=uKind[i]; float age=sh.w,seed=k.z,rnd=aInfo.z; vC=vec4(0.); gl_Position=vec4(2.,2.,2.,1.); gl_PointSize=1.;
 if(age<0.)return; vec3 p; float px=uSpark,a; vec3 col=mix(uA[i],uB[i],step(.68,fract(rnd*7.3+seed)));
 if(k.x>4.5&&aInfo.y<0.)return;
 if(k.x>5.5){ float t=age/.8; if(t>1.)return; p=sh.xyz+position*k.y*(1.-exp(-6.*age))*(.5+.5*rnd)-vec3(0.,2.2*age*age,0.); px=.075; a=1.-t; col=vec3(.95,.98,1.); }
 else if(k.x>4.5){ float t=age/4.9; if(t>1.)return; float q=fract(rnd+age*.62); if(age*.62<fract(rnd))return; p=sh.xyz+vec3(position.x*q*k.y*.22,k.y*4.*q*(1.-q)*(.72+.28*fract(rnd*17.)),position.z*q*k.y*.22); px*=.72; a=smoothstep(0.,.08,q)*(1.-q)*1.25*(1.-smoothstep(.8,1.,t)); col=mix(vec3(1.,.8,.42),uA[i],.45); }
 else if(k.x>3.5){ float t=age/2.6; if(t>1.)return; p=sh.xyz+position*vec3(1.,.5,1.)*k.y*(1.-exp(-3.*age))+vec3(0.,1.6*(1.-exp(-4.*age))-.42*age*age,0.); px=k.y>4.?.15:.085; a=1.-smoothstep(.6,1.,t); col=.55+.45*cos(6.2832*(rnd+vec3(0.,.33,.67))); }
 else if(age<RISE){ if(aInfo.y>.14)return; float lag=rnd*.22,q=clamp((age-lag)/RISE,0.,1.); float e=1.-(1.-q)*(1.-q); p=vec3(sh.x+(rnd-.5)*.8,sh.y*e,sh.z+(fract(rnd*9.)-.5)*.8); a=(1.-lag*4.)*.75; px*=.7; col=mix(vec3(1.,.82,.5),uA[i],.3); }
 else if(aInfo.y<0.){ float t=age-RISE; p=sh.xyz; px=k.y*2.5; a=.2*exp(-1.9*t)*smoothstep(0.,.06,t)*(1.-.5*uCalm); col=uA[i]; }
 else { float t=age-RISE; if(k.x<.5)t=max(0.,t-.2*fract(rnd*13.7)); float q=t/LIFE; if(q>1.)return; float drag=k.x>2.5?1.5:2.4, spread=k.y*(1.-exp(-drag*t)); vec3 d;
  if(k.x<.5)d=position*(.8+.2*rnd); else if(k.x<1.5||k.x<2.5){ vec2 s=k.x<1.5?star(aInfo.y):heart(aInfo.y); s*=.94+.06*rnd; d=vec3(s.x*k.w,s.y,s.x*sqrt(max(0.,1.-k.w*k.w)))+position*.03; } else d=position*vec3(.8,.62,.8)*(.6+.4*rnd)+vec3(0.,.3,0.);
  float g=k.x>2.5?4.6:1.7; p=sh.xyz+d*spread-vec3(0.,.5*g*t*t,0.);
  a=smoothstep(0.,.12,t)*(1.-smoothstep(k.x>2.5?.6:.58,1.,q)); a*=mix(.72+.28*sin(t*9.+rnd*40.),1.,max(uCalm,1.-smoothstep(.35,.6,q)));
  px*=mix(1.25,.7,q); col=mix(pow(col,vec3(1.5)),vec3(1.,.95,.85),.5*exp(-6.*t)); if(k.x>2.5)col=mix(col,vec3(1.,.74,.3),.65); }
 vec4 mv=viewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv; gl_PointSize=clamp(px*uScale/max(-mv.z,.1),2.4,aInfo.y<0.?480.:44.); vC=vec4(col,a); }`,
      fragmentShader: `uniform float uGain; varying vec4 vC; void main(){ float r=length(gl_PointCoord-.5)*2.; float a=vC.a*(exp(-4.5*r*r)+.35*(1.-smoothstep(.0,.4,r)))*(1.-smoothstep(.85,1.,r)); if(a<.01)discard; gl_FragColor=vec4(vC.rgb*uGain,a);
${OUTPUT}
}`,
    }));
    this.points.name = 'Festival fireworks'; this.points.frustumCulled = false; this.points.renderOrder = 5; this.points.visible = false;
  }
  update(shells: readonly Shell[], scale: number, calm: boolean) {
    const u = this.points.material.uniforms;
    for (let i = 0; i < SLOTS; i++) if (this.slots[i] && !shells.some(s => s.id === this.slots[i])) this.slots[i] = undefined;
    for (const s of shells) {
      if (this.slots.includes(s.id) || this.dropped.has(s.id)) continue;
      const free = this.slots.indexOf(undefined); if (free < 0) this.dropped.add(s.id); else this.slots[free] = s.id;
    }
    if (!shells.length) this.dropped.clear();
    for (let i = 0; i < SLOTS; i++) {
      const s = this.slots[i] === undefined ? undefined : shells.find(x => x.id === this.slots[i]), at = u.uShell.value[i] as T.Vector4;
      if (!s) { at.w = -1; continue; }
      at.set(s.x, s.y, s.z, s.age);
      // Shapes stand upright and face the shore (east); .w is the cosine of their turn.
      (u.uKind.value[i] as T.Vector4).set(s.kind, s.size * (calm && s.kind !== CONFETTI ? .85 : 1), s.seed, .35);
      u.uA.value[i].copy(this.palette[s.color]); u.uB.value[i].copy(this.palette[s.second]);
    }
    u.uScale.value = scale; u.uCalm.value = calm ? 1 : 0; this.points.visible = shells.length > 0;
  }
  dispose() { this.points.removeFromParent(); this.points.geometry.dispose(); this.points.material.dispose(); }
}
