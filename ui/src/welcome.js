// Приветственный экран: живой фон на шейдере, недавние проекты, новый проект.
import { call, h, icon, btn, fill, modal, toast, guard, menu, ago, dir } from './util.js';
import { S } from './store.js';

const FS = `precision highp float; uniform vec2 r; uniform float t; uniform float day;
float hash(vec2 p){ p=fract(p*vec2(123.34,456.21)); p+=dot(p,p+45.32); return fract(p.x*p.y); }
float noise(vec2 p){ vec2 i=floor(p),f=fract(p); f=f*f*(3.-2.*f); return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y); }
float fbm(vec2 p){ float a=.5,s=0.; for(int i=0;i<5;i++){ s+=a*noise(p); p=mat2(1.6,1.2,-1.2,1.6)*p; a*=.5; } return s; }
float heart(vec2 p){ p.x=abs(p.x); p.y+=.55; if(p.y+p.x>1.) return length(p-vec2(.25,.75))-.35355; vec2 a=p-vec2(0,1), b=p-.5*max(p.x+p.y,0.); return sqrt(min(dot(a,a),dot(b,b)))*sign(p.x-p.y); }
void main(){
  vec2 uv=gl_FragCoord.xy/r, p=(gl_FragCoord.xy-.5*r)/r.y; float T=t*.045;
  vec2 q=vec2(fbm(p*1.5+T),fbm(p*1.5-T+4.2)); float n=fbm(p*1.7+q*1.9+vec2(T*1.4,-T));
  vec3 deep=vec3(.055,.03,.15), blue=vec3(.11,.60,.98), pink=vec3(1.,.27,.62), vio=vec3(.42,.24,.92);
  float side=smoothstep(-.75,.8,p.x*.75-p.y*.55+(q.x-.5)*1.1);
  vec3 c=mix(blue,pink,side); c=mix(c,vio,smoothstep(.25,.75,q.y)*.55);
  c=mix(deep,c,smoothstep(.22,.86,n)*.95+.1);
  // шёлковые ленты света
  for(int i=0;i<4;i++){ float f=float(i); float y=.26*sin(p.x*(1.5+f*.32)+t*(.13+f*.03)+f*1.9)+.11*sin(p.x*3.6-t*.19+f)-.27+f*.17; float d=abs(p.y-y); vec3 k=mix(blue,pink,clamp(p.x*.62+.5+.18*sin(f*2.),0.,1.)); c+=k*(.0032/(d+.0045)+.055*exp(-d*13.))*(.42+.35*sin(p.x*2.+f+t*.2)); }
  // сердечки в глубине
  for(int i=0;i<16;i++){ float f=float(i), z=.35+hash(vec2(f,1.))*.9, s=.018+.045*z*z; vec2 o=vec2((hash(vec2(f,2.))-.5)*2.1+.035*sin(t*.4+f), fract(hash(vec2(f,3.))+t*.011*z)*1.5-.75);
    float a=.35*sin(t*.3+f*2.); vec2 h=(p-o)/s; h=mat2(cos(a),sin(a),-sin(a),cos(a))*h; float blur=mix(.5,.05,clamp(z,0.,1.)), d=heart(h); vec3 k=mix(blue,pink,step(.42,hash(vec2(f,5.))));
    c=mix(c,k*1.2+.13+.22*smoothstep(-.4,.5,h.y-h.x),smoothstep(blur,-blur,d)*(.2+.42*z*.8)); c+=k*.045*exp(-max(d,0.)*2.6)*z; }
  vec2 g=gl_FragCoord.xy/2.; vec2 gi=floor(g); float st=fract(sin(dot(gi,vec2(12.9898,78.233)))*43758.5453); c+=vec3(.9,.85,1.)*step(.9986,st)*(.35+.5*sin(t*1.6+st*900.))*smoothstep(-.3,.5,p.y);
  c*=1.-.42*dot(uv-.5,uv-.5); c=mix(c,1.-(1.-c)*vec3(.62,.6,.5),day*.45); c+=(hash(gl_FragCoord.xy+t)-.5)/110.;
  gl_FragColor=vec4(pow(max(c,0.),vec3(.93)),1.); }`;
function background(cv) {
  const gl = cv.getContext('webgl', { antialias: false, powerPreference: 'low-power' }); if (!gl) return () => {};
  const mk = (t, s) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(x)); return x; };
  const p = gl.createProgram(); gl.attachShader(p, mk(gl.VERTEX_SHADER, 'attribute vec2 a; void main(){ gl_Position=vec4(a,0,1); }')); gl.attachShader(p, mk(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(p); gl.useProgram(p);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.bindAttribLocation(p, 0, 'a'); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const u = n => gl.getUniformLocation(p, n), ur = u('r'), ut = u('t'), ud = u('day'); let live = true, last = 0; const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const draw = now => {
    if (!live) return; requestAnimationFrame(draw);
    // 30 кадров в секунду и только в активном окне: батарею беречь важнее
    if (now - last < 32 || last && (still || !document.hasFocus())) return; last = now;
    const w = Math.round(cv.clientWidth * devicePixelRatio), hh = Math.round(cv.clientHeight * devicePixelRatio); if (cv.width !== w || cv.height !== hh) { cv.width = w; cv.height = hh; gl.viewport(0, 0, w, hh); }
    gl.uniform2f(ur, w, hh); gl.uniform1f(ut, 40 + now / 1000); gl.uniform1f(ud, S.set.theme === 'day' ? 1 : 0); gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
  requestAnimationFrame(draw); return () => { live = false; gl.getExtension('WEBGL_lose_context')?.loseContext(); };
}
let el, off;
export function hideWelcome() { off?.(); off = null; el?.remove(); el = null; }
export function showWelcome(openProject) {
  hideWelcome();
  const cv = h('canvas'), rec = h('div.rec'), pick = guard(async () => { const d = await call('pickFolder', 'Папка с игрой'); if (d) openProject(d); });
  const act = (ic, t, d, f, cls = '') => h('button.act', { class: cls, onclick: f }, icon(ic), h('span', t, h('small', d)));
  const list = l => fill(rec, l.length ? l.map(r => h('div.node', { title: r.path, onclick: () => openProject(r.path), oncontextmenu: e => { e.preventDefault(); menu(e.clientX, e.clientY, [{ label: 'Убрать из списка', icon: 'x', run: async () => list(await call('forget', r.path)) }, { label: 'Показать в файловом менеджере', icon: 'external', run: () => call('reveal', r.path) }]); } }, icon('heart', 'c-pink'), h('span.nm', r.name, h('small', r.path.replace(S.boot.home, '~'))), h('span.dim', { style: 'font-size:11.5px' }, ago(r.at)))) : h('div.empty', 'Здесь появятся проекты, которые ты открывал.'));
  el = h('div#welcome', cv, h('div.in2', h('div.hd', h('img.big', { src: 'logo.png', alt: '' }), h('h1', 'LoveIDE'), h('div.sub', 'Пиши игры на LÖVE и запускай их прямо здесь')), h('div.cols', h('div.card', act('plus', 'Новая игра', 'С готовым примером или с нуля', () => newProject(openProject), 'primary'), act('folderOpen', 'Открыть папку', 'Проект с файлом main.lua', pick)), h('div.card', h('h3', 'Недавние'), rec))));
  document.querySelector('#app').append(el); list(S.boot.recent); off = background(cv);
}
export function newProject(openProject) {
  const docs = S.boot.recent[0] ? dir(S.boot.recent[0].path) : S.boot.home; let where = docs, tpl = S.boot.templates[0].id;
  const name = h('input', { placeholder: 'Моя игра', autofocus: true }), wh = h('span.mono.grow', { style: 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' }, where), cards = h('div.tpls');
  const draw = () => fill(cards, S.boot.templates.map(t => h('button.tpl', { class: t.id === tpl ? 'on' : '', onclick: () => { tpl = t.id; draw(); } }, icon(t.icon, 'c-pink'), h('span', h('b', t.name), h('small', t.about))))); draw();
  modal({ title: 'Новая игра', body: [h('label.field', h('span', 'Название'), name), h('div.field', h('span', 'Где создать'), h('div.row', wh, h('button.small', { onclick: async () => { const d = await call('pickFolder', 'Где создать игру'); if (d) wh.textContent = where = d; } }, 'Выбрать'))), h('div.field', h('span', 'С чего начать'), cards)],
    actions: [{ label: 'Отмена', cls: 'ghost' }, { label: 'Создать', cls: 'primary', run: async () => { if (!name.value.trim()) { name.focus(); return false; } try { openProject(await call('createProject', { dir: where, name: name.value.trim(), template: tpl })); } catch (e) { toast(e.message, 'error'); return false; } } }] });
}
