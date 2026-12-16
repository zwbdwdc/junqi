// The painting stays still. Two transparent strips are drawn underneath the
// instruments, in the same coordinate system as the 1536 x 1024 landscape.
const WIDTH = 1536, HEIGHT = 1024;
const { sin, cos, PI } = Math;
const KEY = 'junqi-moving-landscape';
export function landscapeRect(w,h) {
  if (w <= 700) {
    const scale = Math.max(w/WIDTH,h/HEIGHT);
    return [(w-WIDTH*scale)/2,(h-HEIGHT*scale)/2,scale,scale];
  }
  if (w/h >= 1.8) return [0,(h-w*HEIGHT/WIDTH)*0.36,w/WIDTH,w/WIDTH];
  if (w/h <= 1.3) return [-0.06*w*0.43,0,1.06*w/WIDTH,h/HEIGHT];
  return [0,0,w/WIDTH,h/HEIGHT];
}

// A translucent cloud bank with several scales of turbulence. Build it once,
// then move separate layers across the passes at different wind speeds.
function cloud() {
  const tile = document.createElement('canvas');
  tile.width = 400; tile.height = 108;
  const ctx = tile.getContext('2d');
  const field = ctx.createImageData(tile.width,tile.height);
  let state = 913;
  const values = Float32Array.from({length:4096},()=>((state=Math.imul(state,1664525)+1013904223)>>>0)/4294967296);
  function noise(x,y) {
    const a = Math.floor(x), b = Math.floor(y), i = a+64*b;
    x -= a; y -= b; x *= x*(3-2*x); y *= y*(3-2*y);
    return (values[i&4095]*(1-x)+values[(i+1)&4095]*x)*(1-y)+
      (values[(i+64)&4095]*(1-x)+values[(i+65)&4095]*x)*y;
  }
  for(let y=0;y<108;y++) for(let x=0;x<400;x++) {
    const u=x/75, v=y/37, i=4*(400*y+x);
    const vapor = noise(u,v)*0.51+noise(2*u,2*v)*0.27+noise(4*u,4*v)*0.14+noise(8*u,8*v)*0.08;
    const edge = Math.sin(PI*x/400)*Math.sin(PI*y/108)**2;
    field.data[i]=216;field.data[i+1]=225;field.data[i+2]=207;
    field.data[i+3]=Math.max(0,Math.min(1,(vapor-0.31)*2.3))*edge*255;
  }
  ctx.putImageData(field,0,0);
  return tile;
}

function glow(ctx,x,y,r,strength) {
  const g=ctx.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0,'rgba(255,218,131,'+strength+')');
  g.addColorStop(0.4,'rgba(255,180,73,'+(0.62*strength)+')');
  g.addColorStop(1,'rgba(255,156,60,0)');
  ctx.fillStyle=g;ctx.fillRect(x-r,y-r,r*2,r*2);
}

function mist(ctx,texture,t,x,y,w,h,velocity,opacity) {
  const offset = (t*velocity+0.57*w)%w;
  ctx.globalAlpha=opacity;
  for(const left of [x+offset-w, x+offset]) ctx.drawImage(texture,left,y+4*sin(t*0.32+y),w,h);
  ctx.globalAlpha=1;
}

// The staff is fixed at the watchtower. Each strip of cloth follows a
// travelling wave with increasing freedom towards the forked tips.
function pennant(ctx,t) {
  // A feathered patch of haze behind the moving fabric prevents the painted
  // streamers from showing through the gaps between the two new tails.
  ctx.save();ctx.translate(103,334);ctx.rotate(.24);ctx.scale(53,18);
  const haze=ctx.createRadialGradient(0,0,0,0,0,1);
  haze.addColorStop(0,'#43555b');haze.addColorStop(.61,'#42535b');
  haze.addColorStop(.82,'#45565bb0');haze.addColorStop(1,'#47575c00');
  ctx.fillStyle=haze;ctx.fillRect(-1,-1,2,2);ctx.restore();
  const gust = 0.84 + 0.16*sin(t*1.37);
  const wave = u => u*(5.4*sin(u*9.5-t*4.4)+2.8*cos(15*u-2.8*t))*gust;
  function ribbon(length,top,base,width,phase) {
    function position(i) {
      const u=i/length;
      const y=top+(base-top)*(1-Math.exp(-2.1*u))+wave(u)+u*3.6*sin(t*3.7-11*u+phase);
      return [53+i*(1+0.04*gust),y,Math.max(0.55,width*(1-u*0.88))];
    }
    let [x,y,b]=position(0);
    for(let i=1;i<=length;i+=1) {
      const [nx,ny,nb]=position(i);
      const shade=Math.round(19*cos(i/7-t*3.2+phase)+6*gust);
      ctx.fillStyle='rgb('+(132+shade)+','+(45+Math.round(shade*0.42))+',25)';
      ctx.beginPath();ctx.moveTo(x-.4,y);ctx.lineTo(nx,ny);ctx.lineTo(nx,ny+nb);
      ctx.lineTo(x-.4,y+b);ctx.closePath();ctx.fill();
      if (width>3) {
        ctx.strokeStyle='#f8af6175';ctx.lineWidth=0.65;
        ctx.beginPath();ctx.moveTo(x,y);ctx.lineTo(nx,ny);ctx.stroke();
      }
      [x,y,b]=[nx,ny,nb];
    }
  }
  ribbon(83,307,335,4.7,0);
  ribbon(72,312,345,5,2);
  // The upper and lower edges are tethered at the staff. Streamers emerge
  // from a pleat with a moving edge and a reflected highlight.
  const edge=(i,lower=0)=>305.5+lower*16+i*(.55-.094*lower)+wave(i/68)+
    Math.sin(i*.29-t*2.2+lower*.55)*Math.min(i/7,1)*1.4;
  ctx.beginPath();ctx.moveTo(53,305);
  for(let i=1;i<=33;i++)ctx.lineTo(53+i,edge(i));
  for(let i=33;i>=0;i--)ctx.lineTo(53+i,edge(i,1));
  ctx.closePath();
  const cloth=ctx.createLinearGradient(53,0,86,0);
  cloth.addColorStop(0,'#612414');cloth.addColorStop(0.36+sin(t*3.5)*.15,'#9a3019');
  cloth.addColorStop(.65,'#6b210f');cloth.addColorStop(1,'#7b2a13');
  ctx.fillStyle=cloth;ctx.fill();
  for(const [position,color] of [[0,'#f9b96aab'],[.26,'#ffc5814d'],[.62,'#4817047a'],[1,'#3b14076b']]){
    ctx.beginPath();
    for(let i=0;i<=33;i++)ctx.lineTo(53+i,edge(i,position));
    ctx.strokeStyle=color;ctx.lineWidth=position===.62?1.35:.72;ctx.stroke();
  }

}

// The bird glides between beats. Elbow and primaries lag the shoulder. The
// neck leads and the legs trail, independent of the wing cycle.
function crane(c,x,y,s,beat,glide) {
  c.save();c.translate(x,y);c.scale(s,s);c.rotate(-.15);
  const wing=(far)=>{
    const phase=beat+(far ? .17 : 0);
    const lift=glide*.44+(1-glide)*sin(phase);
    const elbow=-6*lift, tip=-14*(glide*.45+(1-glide)*sin(phase-.46));
    const sweep=far?1:-1;
    c.fillStyle=far?'#1b3036':'#132730';
    c.beginPath();c.moveTo(0,0);c.quadraticCurveTo(2+sweep*2,elbow*.45,sweep*4,elbow);
    c.quadraticCurveTo(sweep*6-2,tip*.88,sweep*8-6,tip);
    c.quadraticCurveTo(sweep*6-5,tip*.6,sweep*3-4,elbow+1.4);
    c.lineTo(-3,1);c.closePath();c.fill();
  };
  wing(true);
  c.fillStyle='#122631';c.beginPath();c.ellipse(-.5,0,5.2,1.35,.05,0,2*PI);c.fill();
  c.strokeStyle='#122631';c.lineWidth=.9;
  c.beginPath();c.moveTo(-4,0);c.lineTo(-12,1);c.moveTo(2,0);
  c.bezierCurveTo(6,-.2,6,-3,8,-2.5);c.lineTo(11,-2.3);c.stroke();
  wing(false);c.restore();
}

function west(ctx,texture,t) {
  glow(ctx,118,265,106,.18+.055*sin(t*.74));
  mist(ctx,texture,t,0,213,410,86,8.6,.28);
  const flight = (t + 2.4) % 35;
  if (flight<23) for(let i=0;i<4;i++){
    const x=flight*27-34-i*27, y=266-x*.18+[0,-9,14,26][i]+3*sin(.64*t+i);
    crane(ctx,x,y,[.95,.74,.82,.61][i],t*(6.5+i*.2)+i*2.4,Math.max(0,sin(t*.91+i*.28))**3);
  }
  pennant(ctx,t);
  for (const [x,y,i] of [[12,419,0],[28,418,1],[42,416,2],[64,416,3],[76,418,4],[87,418,5]]){
    const warmth=.25+.095*sin(5.5*t+i)+.04*sin(13*t+9*i);
    glow(ctx,x,y,10,warmth);
    ctx.fillStyle='rgba(255,189,89,'+warmth+')';ctx.fillRect(x-.9,y-2,1.9,3);
  }
  mist(ctx,texture,t,162,492,450,120,7,.28);
  mist(ctx,texture,t,84,708,431,100,12,.18);
  mist(ctx,texture,t,0,840,600,190,5,.13);
}

function east(ctx,texture,t) {
  mist(ctx,texture,t,1425,300,482,130,7,.22);
  mist(ctx,texture,t,1280,446,595,210,12,.36);
  mist(ctx,texture,t,1460,672,480,152,6,.30);
  mist(ctx,texture,t,1300,845,610,173,9,.29);
  // Pine needles carried away from the overhanging branches.
  for (let i=0;i<14;i++) {
    const f=((t*(.04+.004*(i%4)))+i*.381966)%1;
    const x=1558-258*f-20*sin(17*f+i*6)-i%4*21;
    const y=106+f*452+14*sin(f*10+i);
    ctx.save();ctx.translate(x,y);ctx.rotate(f*12+sin(f*17+i));
    ctx.globalAlpha=.7*Math.sin(PI*f);
    ctx.fillStyle=i%3?'#e4c17f':'#d19d59';
    ctx.beginPath();ctx.ellipse(0,0,2.6+sin(i),.65,0,0,PI*2);ctx.fill();
    ctx.restore();
  }
}

export function installLandscape(layer,control) {
  const reduced=matchMedia('(prefers-reduced-motion: reduce)');
  let preference=null;
  try { preference=localStorage.getItem(KEY); } catch {}
  let texture=null, timer=null, elapsed=0, last=0, focused=true, dirty=true;
  const views=[...layer.children].map(canvas=>({canvas,ctx:canvas.getContext('2d')}));
  const fits=views.every(v=>v.ctx);
  const enabled=()=>fits && (preference===null?!reduced.matches:preference==='on');
  function size() {
    const w=innerWidth,h=innerHeight;
    const [x,y,sx,sy]=landscapeRect(w,h);
    const gutter=Math.min(w/2,Math.max(w*.23,(w-770)/2));
    const ratio=Math.min(devicePixelRatio||1,1.45,1750/h);
    views.forEach(({canvas,ctx},i)=>{
      const offset=i===0?0:w-gutter;
      canvas.width=Math.ceil(gutter*ratio);canvas.height=Math.ceil(h*ratio);
      canvas.style.width=gutter+'px';canvas.style.height=h+'px';
      ctx.setTransform(sx*ratio,0,0,sy*ratio,(x-offset)*ratio,y*ratio);
      canvas.style.maskImage='linear-gradient(to '+(i?'left':'right')+',black 78%,transparent)';
    });
    dirty=false;
  }
  function draw() {
    if(dirty)size();
    if(!texture)texture=cloud();
    const stamp=performance.now();
    if(last)elapsed+=Math.min(100,stamp-last)/1000;
    last=stamp;
    views.forEach(({ctx,canvas},i)=>{
      ctx.save();ctx.resetTransform();ctx.clearRect(0,0,canvas.width,canvas.height);ctx.restore();
      (i?east:west)(ctx,texture,elapsed);
    });
    // No animation tick touches the board or its layout.
    timer=setTimeout(draw,1000/24);
  }
  function sync() {
    clearTimeout(timer);timer=null;last=0;
    control.disabled=!fits;
    control.checked=enabled();
    layer.hidden=!control.checked;
    if(!layer.hidden && focused && !document.hidden)draw();
  }
  control.onchange=()=>{
    preference=control.checked?'on':'off';
    try {localStorage.setItem(KEY,preference);} catch {}
    sync();
  };
  window.addEventListener('resize',()=>{dirty=true;});
  window.addEventListener('blur',()=>{focused=false;sync();});
  window.addEventListener('focus',()=>{focused=true;sync();});
  document.addEventListener('visibilitychange',sync);
  reduced.addEventListener('change',sync);
  sync();
}
