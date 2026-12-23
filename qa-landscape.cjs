/* Real input in an isolated Electron window, bound to the same ASAR as the release. */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const { randomUUID, createHash }=require('node:crypto');
const {app}=require('electron');
const root=__dirname,appRoot=process.env.JUNQI_QA_ASAR||root;
const audit=require('./qa-package-binding.cjs').beginPackageBinding();
const version=JSON.parse(fs.readFileSync(path.join(appRoot,'package.json'),'utf8')).version;
const directory=path.join(root,'research','qa-landscape-'+randomUUID());
const output=process.env.JUNQI_QA_ASAR ? path.join(root,'analysis/package-qa',version,'landscape-packaged') :
  path.join(root,'analysis/package-qa',version,'landscape-source-'+randomUUID());
fs.mkdirSync(output,{recursive:true});
exports.run=async({win})=>{
  const wc=win.webContents,run=code=>wc.executeJavaScript(code),delay=ms=>new Promise(r=>setTimeout(r,ms));
  const checks=[],errors=[],mark=name=>checks.push({name,ok:true});
  wc.on('console-message',details=>{if(details.level==='error')errors.push(details.message);});
  const wait=async code=>{
    for(let i=0;i<220;i++){if(await run(code))return;await delay(60);}
    throw Error('Timed out: '+code);
  };
  const shot=async name=>{
    await wc.capturePage();await delay(210);
    fs.writeFileSync(path.join(output,name+'.png'),(await wc.capturePage()).toPNG());
  };
  const click=async (selector,button='left')=>{
    const point=await run(`(()=>{
      const e=document.querySelector(${JSON.stringify(selector)});
      if(!e||e.disabled||e.getBoundingClientRect().height<1)return null;
      e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();
      const x=Math.round(r.x+r.width/2), y=Math.round(r.y+r.height/2);
      if(!e.contains(document.elementFromPoint(x,y)))return null;
      return {x,y};
    })()`);
    assert.ok(point,'must be reachable: '+selector);
    for(const type of ['mouseDown','mouseUp'])wc.sendInputEvent({type,...point,button,clickCount:1});
    await delay(62);
  };
  const key=async(keyCode,modifiers=[])=>{
    for(const type of ['keyDown','keyUp'])wc.sendInputEvent({type,keyCode,modifiers});
    await delay(60);
  };
  const ready=()=>wait("document.querySelectorAll('.cell').length===62&&!document.body.inert");
  const load=async()=>{
    await win.loadURL('junqi://game/index.html');await ready();wc.focus();
    await run("window.dispatchEvent(new Event('focus'))");
    await delay(220);
  };
  const snapshot=()=>run("JSON.stringify(['junqi-session-v2','junqi-learning-v1','junqi-layout-library-v1','junqi-exercises-v1'].map(k=>localStorage.getItem(k)))");
  const rendered=()=>run("!document.querySelector('#mountain-scene').hidden");
  const toggle=async()=>{
    await click('#settings-btn');
    assert.ok(await run("document.querySelector('#scene-motion').checked===!document.querySelector('#mountain-scene').hidden"));
    await click('#scene-motion');
    await click('#settings-dialog .primary');
    await delay(90);
  };
  const surface=async()=>run(`[...document.querySelectorAll('#mountain-scene canvas')].map(canvas=>{
    const bytes=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
    let h=0;for(let i=3;i<bytes.length;i+=36)h=Math.imul(h^bytes[i],16777619);
    return [h,canvas.width,canvas.height];
  })`);
  async function frame(){
    const pos=await run("[...document.querySelectorAll('#board,.cell')].map(n=>{const {x,y,width,height}=n.getBoundingClientRect();return [x,y,width,height]})");
    const [x,y,w,h]=pos[0];
    const region={x:Math.ceil(x+5),y:Math.ceil(y+5),width:Math.floor(w-11),height:Math.floor(h-11)};
    const board=createHash('sha256').update((await wc.capturePage(region)).toBitmap()).digest('hex');
    const pixels=await wc.capturePage();
    const {width,height}=pixels.getSize(),strip=Math.floor(.075*width);
    const edges=[0,width-strip].map(x=>pixels.crop({x,y:Math.floor(height*.13),width:strip,height:Math.floor(height*.72)}).toBitmap());
    return {pos,board,sides:await surface(),edges};
  }
  function movingEdges(a,b){
    return a.edges.map((first,i)=>{
      const second=b.edges[i];assert.equal(first.length,second.length);
      let changed=0;
      for(let p=0;p<first.length;p+=4)
        if(Math.max(...[0,1,2].map(j=>Math.abs(first[p+j]-second[p+j])))>=12)changed++;
      assert.ok(changed>=12,'no visible change on '+(i?'right':'left')+' landscape: '+changed);
      return changed;
    });
  }
  const measures=[];
  try{
    await load();
    assert.equal(await rendered(),await run("!matchMedia('(prefers-reduced-motion: reduce)').matches"));
    if(!await rendered())await toggle();
    const before=await snapshot();
    for(const [w,h] of [[1240,930],[920,730],[1420,755],[1040,810]]){
      win.setContentSize(w,h);await delay(300);await wc.capturePage();await delay(150);
      assert.equal(await rendered(),true);
      const a=await frame();await delay(500);const b=await frame();
      assert.equal(a.pos.length,63);assert.deepEqual(a.pos,b.pos);
      assert.equal(a.board,b.board,'animated scene changed board pixels');
      assert.equal(a.sides.length,2);
      for(let i=0;i<2;i++)assert.notEqual(a.sides[i][0],b.sides[i][0],'static canvas');
      assert.ok(await run("[...document.querySelectorAll('.cell')].every(n=>{const r=n.getBoundingClientRect();return n.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))})"));
      measures.push({width:w,height:h,boardSha256:a.board,sides:[a.sides,b.sides],changedEdgePixels:movingEdges(a,b)});
      await shot('scene-'+w);
    }
    mark('both side panels animate at four aspect ratios without changing board pixels, 62 positions or hit targets');
    await run("window.dispatchEvent(new Event('blur'))");await delay(130);
    const frozen=await surface();await delay(400);assert.deepEqual(await surface(),frozen);
    await run("window.dispatchEvent(new Event('focus'))");await delay(280);assert.notDeepEqual(await surface(),frozen);
    mark('blur pauses rendering and focus restarts it without moving the board');
    await toggle();assert.equal(await rendered(),false);
    const off=await surface();await delay(250);assert.deepEqual(await surface(),off);
    assert.equal(await snapshot(),before);
    mark('settings switch stops animation without writing to the live game, profile, layouts or puzzle progress');
    await load();assert.equal(await rendered(),false);
    await click('#settings-btn');await shot('motion-off');await key('Escape');
    await toggle();assert.equal(await rendered(),true);
    await load();assert.equal(await rendered(),true);
    const active=await surface();await delay(330);assert.notDeepEqual(active,await surface());
    mark('both preferences survive real renderer reloads');
    // The first reload persists the randomly generated opening layout.
    const beforePreview=await snapshot();
    await click('#settings-btn');
    await shot('moon-preview');
    const preview=selector=>run(`(()=>{const c=document.querySelector(${JSON.stringify(selector)});
      const bytes=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      let h=0;for(let i=3;i<bytes.length;i+=20)h=Math.imul(h^bytes[i],16777619);
      return [c.width,c.height,h];})()`);
    const moon=await preview('#scene-sample');await delay(380);
    assert.notDeepEqual(moon,await preview('#scene-sample'));
    await click('[data-weather="snow"]');
    assert.equal(await run("document.querySelector('[data-weather=snow]').getAttribute('aria-pressed')"),'true');
    await shot('snow-preview');
    assert.deepEqual(await run("[...document.querySelectorAll('[data-weather]')].map(b=>getComputedStyle(b).color)"),
      ['rgb(255, 246, 220)','rgb(56, 37, 8)']);
    await click('#scene-enlarge');
    await wait("document.querySelector('#scene-gallery').open");
    const survey=await preview('#scene-view'); assert.ok(survey[0]>=900);
    await shot('winter-panorama');assert.notDeepEqual(survey,await preview('#scene-view'));
    await key('Escape');
    await wait("!document.querySelector('#scene-gallery').open && document.querySelector('#settings-dialog').open");
    assert.equal(await run("document.querySelector('#scene-view').width"),1);
    await click('#settings-dialog .primary');
    await load();
    assert.equal(await run("localStorage.getItem('junqi-landscape-weather')"),'snow');
    await shot('winter');
    const white=await frame();await delay(430);const later=await frame();
    assert.deepEqual(white.pos,later.pos);assert.equal(white.board,later.board);
    for(let i=0;i<2;i++)assert.notDeepEqual(white.sides[i],later.sides[i]);
    measures.push({weather:'snow',changedEdgePixels:movingEdges(white,later)});
    assert.equal(beforePreview,await snapshot());
    mark('winter and moon previews animate, gallery closes back to settings, snow survives reload without changing any game pixels or data');
    await click('#settings-btn');await click('[data-weather="moon"]');
    win.setContentSize(920,730);await delay(250);
    assert.ok(await run(`['#scene-motion','#scene-enlarge','[data-weather=moon]','[data-weather=snow]','#settings-dialog .primary'].every(s=>{
      const el=document.querySelector(s),r=el.getBoundingClientRect();
      return r.top>=0 && r.bottom<=innerHeight && el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
    })`));
    await shot('smallest-settings');
    await click('#scene-enlarge');await shot('moon-panorama');
    win.setContentSize(1420,755);await delay(260);
    assert.ok(await run(`(()=>{
      const r=document.querySelector('#scene-view').getBoundingClientRect();
      return r.width>=innerWidth-1 && r.height>=innerHeight-1 &&
        document.elementFromPoint(innerWidth/2,innerHeight/2).closest('#scene-gallery')!==null;
    })()`));
    const wide=await preview('#scene-view');await delay(330);
    assert.notDeepEqual(wide,await preview('#scene-view'));
    await shot('wide-panorama');
    await click('#scene-return');
    await wait("!document.querySelector('#scene-gallery').open && document.querySelector('#settings-dialog').open");
    win.setContentSize(1040,810);await delay(220);
    mark('all settings are reachable at minimum size and the panorama fits a wide window after live resize');
    await click('#settings-dialog .primary');await load();
    assert.equal(await run("document.querySelector('[data-weather=moon]').getAttribute('aria-pressed')"),'true');
    await click('#settings-btn');await click('[data-weather="snow"]');await click('#settings-dialog .primary');
    mark('gallery return button and weather changes retain the chosen landscape');
    await click('#start-btn');
    await wait("document.querySelector('#status-title').textContent==='轮到你行棋'");
    const beforeMove=await frame();
    const action=await run(`(async()=>{const e=await import('./engine.js'),g=JSON.parse(localStorage.getItem('junqi-session-v2')).game;
      for(const [from,p] of g.board.entries())if(p?.side==='human')for(const to of e.legalMoves(g.board,from))if(!g.board[to])return [from,to]})()`);
    for(const i of action)await click('.cell[data-index="'+i+'"]');
    await wait("document.querySelector('#status-title').textContent==='轮到你行棋'");
    await delay(700);const afterMove=await frame();
    assert.deepEqual(beforeMove.pos,afterMove.pos);assert.notEqual(beforeMove.board,afterMove.board);
    assert.notDeepEqual(beforeMove.sides,afterMove.sides);
    mark('human play and a real professional response keep the grid stationary and the scene moving');
    fs.writeFileSync(path.join(output,'frames.json'),JSON.stringify(measures,null,2));
    assert.deepEqual(errors,[]);
    const report={passed:true,checks,packageBinding:audit.finish(),testSha256:createHash('sha256').update(fs.readFileSync(__filename)).digest('hex')};
    fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify({passed:true,checks:checks.length}));app.exit(0);
  }catch(error){
    await shot('failure').catch(()=>{});
    fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({passed:false,checks,errors,error:error.stack},null,2));
    console.error(error.stack);app.exit(1);
  }
};

const source=fs.readFileSync(path.join(appRoot,'main.cjs'),'utf8')
  .replace("app.setPath('userData', path.join(app.getPath('appData'), '军棋·暗战'));",`app.setPath('userData',${JSON.stringify(directory)});`)
  .replace("win.once('ready-to-show', () => { win.show(); win.focus(); });",'')
  .replace("win.webContents.on('did-finish-load', () => { win.show(); });",'')
  .replace('sandbox: true, devTools:','sandbox: true, backgroundThrottling: false, devTools:')
  .replace('const url = new URL(request.url);',`const url = new URL(request.url);if(url.hostname==='game'&&url.pathname==='/fixture.html')return new Response('<!doctype html><title>QA</title>',{headers:{'Content-Type':'text/html'}});`)
  .replace("win.loadURL('junqi://game/index.html');",`require(${JSON.stringify(__filename)}).run({win});`);
assert.ok(source.includes(`app.setPath('userData',${JSON.stringify(directory)});`));
const compiled=new Module(path.join(appRoot,'main.cjs'),module);compiled.filename=path.join(appRoot,'main.cjs');compiled.paths=Module._nodeModulePaths(appRoot);compiled._compile(source,compiled.filename);
