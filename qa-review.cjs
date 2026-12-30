/* Isolated player checks. Use the existing synthetic fixture and a
 * hidden, disposable profile. Never send input to the user's desktop. */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const {randomUUID,createHash}=require('node:crypto');
const {app}=require('electron');
const root=__dirname,appRoot=process.env.JUNQI_QA_ASAR||root;
const audit=require('./qa-package-binding.cjs').beginPackageBinding();

const version=JSON.parse(fs.readFileSync(path.join(appRoot,'package.json'),'utf8')).version;
const directory=path.join(root,'research','qa-review-'+randomUUID());
const output=process.env.JUNQI_REVIEW_QA_OUTPUT||path.join(root,'analysis','package-qa',version,'review');
const $v=e=>'document.querySelector('+JSON.stringify(e)+')';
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


  const report=passed=>({passed,checks,version,packageBinding:audit.finish(),testSha256:createHash('sha256').update(fs.readFileSync(__filename)).digest('hex')});
  const text=q=>run($v(q)+'.textContent');
  const step=()=>run('Number('+ $v('#replay-range')+'.value)');
  const storage=()=>run("JSON.stringify(['junqi-session-v2','junqi-learning-v1'].map(k=>localStorage.getItem(k)))");
  const labels=()=>run("Array.from(document.querySelectorAll('.cell'),e=>e.getAttribute('aria-label'))");
  const seek=async i=>{await run(`(()=>{const e=document.querySelector('#replay-range');e.value=${i};e.dispatchEvent(new Event('input',{bubbles:true}))})()`);};
  const route=async (from,to)=>{
    const state=await run("['.selected','.suggested'].map(s=>Number(document.querySelector('#board .cell'+s)?.dataset.index))");
    assert.deepEqual(state,[from,to]);
    assert.equal(await run("document.querySelectorAll('#guide polyline').length"),2);
  };
  const visible=async selector=>assert.ok(await run(`(()=>{const e=${$v(selector)},p=e.getBoundingClientRect(),parent=e.closest('.battle-log')?.getBoundingClientRect();
    return p.width>0&&p.height>0&&p.top>=0&&p.bottom<=innerHeight+1&&p.right<=innerWidth+1&&
    (!parent||(p.top>=parent.top-1&&p.bottom<=parent.bottom+1))&&e.scrollWidth<=e.clientWidth+1;})()`),'fits '+selector);
  try{
    assert.ok(!win.isVisible(),'QA must remain hidden');
    win.setContentSize(1240,930);
    await win.loadURL('junqi://game/fixture.html');
    const g=JSON.parse(fs.readFileSync(path.join(root,'tests/fixtures/ai-resignation-game.json'),'utf8')).game;
    g.gameId='review-'+randomUUID();g.result||={winner:'human',reason:'resign'};
    const setup=g.initial.slice(0,60).map(p=>p?.side==='human'?p:null);
    await run(`localStorage.setItem('junqi-session-v2',${JSON.stringify(JSON.stringify({version:1,setup,game:g,difficulty:'professional',marks:{}}))})`);
    await win.loadURL('junqi://game/index.html');
    await wait("document.querySelector('#phase-label').textContent==='战局结束'&&!document.body.inert");
    const saved=await storage();
    await click('#replay-btn');
    const full=await labels();
    assert.equal(await run("document.querySelectorAll('.covered').length"),0);
    assert.equal(await run("document.querySelectorAll('#replay-log button').length"),g.history.length+1);
    await click('#replay-play');await click('[data-view="ai"]');
    assert.equal(await text('#replay-play'),'播放');assert.equal(await step(),0);
    assert.equal(await run("document.querySelectorAll('.piece.covered:not(.enemy)').length"),25);
    assert.equal(await run("document.querySelectorAll('#replay-log button').length"),1);
    mark('open mode preserved and changing view pauses playback without future records');
    for(const side of ['ai','human']){
      await click('[data-view="'+side+'"]');
      assert.equal(await run("document.querySelector('#replay-view [aria-pressed=true]').dataset.view"),side);
      for(const i of [0,1,4,5,22,44,91,114,116,135,149,30,0]){
        await seek(i);
        const actual=await run("Array.from(document.querySelectorAll('.cell'),c=>[Number(c.dataset.index),c.querySelector('.piece span')?.textContent??null,c.getAttribute('aria-label'),c.querySelector('.piece')?.classList.contains('covered')||false])");
        const expected=await run(`(async()=>{const E=await import('./engine.js'),g=${JSON.stringify(g)};
          let s=E.createGame(...['human','ai'].map(side=>g.initial.slice(0,60).map(p=>p?.side===side?p:null)),{...g.rules,firstTurn:g.firstTurn});
          for(const e of g.history.slice(0,${i}))s=E.applyMove(s,e.from,e.to);
          return E.makeObservation(s,'${side}').board.map(p=>p?p.type?E.TYPES[p.type].name:'暗':null)})()`);
        assert.equal(actual.length,expected.length);
        for (const [at,label,aria,covered] of actual){
          assert.equal(label,expected[at],side+' ply '+i+' at '+at);
          assert.equal(covered,label==='暗');
          if(covered)assert.ok(aria.endsWith('暗'));
        }
        assert.equal(await run("document.querySelectorAll('#replay-log button').length"),i+1);
      }
      await seek(side==='ai'?58:63);
      await delay(200);
      assert.equal(await run("document.querySelector('#replay-view [aria-pressed=true]').dataset.view"),side);
      await shot('view-'+side);
      if(side==='ai'){
        await seek(4);
        await click('.cell[data-index="33"]');
        const ranks=()=>run("Array.from(document.querySelectorAll('.possible-ranks span'),s=>s.textContent)");
        const choices=await ranks();
        assert.ok(choices.includes('工兵')&&choices.length>1);
        assert.ok(!choices.some(t=>['地雷','军旗','炸弹'].includes(t)));
        await click('#replay-next');
        assert.deepEqual(await ranks(),['工兵']);
        assert.equal(await run("document.querySelector('.cell.selected').dataset.index"),'61');
        await click('#replay-prev');
        assert.deepEqual(await ranks(),choices);
        assert.equal(await run("document.querySelectorAll('#replay-points [data-ply]').length"),1);
        await click('#replay-keys');
        assert.equal(await step(),4);
        mark('trace follows the token into a mountain and forgets that future reveal on rewind');
      }else{
        await seek(90);await click('.cell[data-index="1"]');
        assert.ok(await run("document.querySelectorAll('.possible-ranks span').length>1"));
        await seek(91);assert.equal(await text('.possible-ranks'),'军旗');
        await click('#replay-prev');
        assert.ok(await run("document.querySelectorAll('.possible-ranks span').length>1"));
        await click('#replay-keys');
        await seek(62);
        const at=await run(`(async()=>{const {buildReplay}=await import('./replay.js'),g=${JSON.stringify(g)},frames=buildReplay(g),b=frames[62].board;
          const unknown=b.map((p,i)=>p?.side==='ai'&&p.moved&&p.type!=='engineer'?{i,n:g.history.slice(0,62).filter(e=>[e.attackerId,e.defenderId].includes(p.id)).length}:null).filter(Boolean);
          return unknown.sort((a,b)=>b.n-a.n)[0].i;})()`);
        await click('.cell[data-index="'+at+'"]');
        assert.ok(await run("document.querySelectorAll('#replay-points [data-ply]').length>1"));
        assert.ok(await run("!['地雷','军旗'].some(x=>document.querySelector('.possible-ranks').textContent.includes(x))"));
        await shot('trace');
        await click('#replay-points [data-ply="0"]');assert.equal(await step(),0);
        assert.equal(await run("document.querySelectorAll('#replay-points [data-ply]').length"),1);
        await click('#replay-keys');
        mark('headquarters remains uncertain until the commander falls, moved pieces and trace history rewind together');
      }
      mark('chronological '+side+' board, ARIA and log match the live referee on forward and backward seeks');
    }
    await click('#replay-keys');
    assert.equal(await run("document.querySelectorAll('#replay-points .current').length"),1);
    assert.equal(await run("document.querySelectorAll('#guide polyline').length"),0);
    await click('#replay-points [data-point="54"]');
    assert.equal(await step(),54);
    await click('#replay-points .point-toggle');
    await route(32,38);
    await click('#replay-points .point-toggle');
    assert.equal(await run("document.querySelectorAll('#guide polyline').length"),0);
    await click('#replay-next');assert.equal(await step(),55);
    assert.equal(await run("document.querySelectorAll('#replay-log button').length"),56);
    mark('hidden view lands before the choice and hands control back to the timeline');
    await click('[data-view="all"]');
    await click('#replay-keys');await click('#replay-points [data-point="54"]');
    await route(48,49);
    await shot('original');
    await click('#replay-points .point-toggle');
    await route(32,38);
    const guideBoard=await labels();
    for(const [w,h] of [[1240,930],[920,730],[1024,768],[1366,768],[1536,864]]){
      win.setContentSize(w,h);await delay(130);
      await visible('#replay-view');await visible('#replay-step');await visible('#variation-start');
      await visible('#replay-points .current');await visible('#replay-points .point-toggle');
      await visible('#replay-again');
      if(w===920||w===1240)await shot('alternative-'+w);
    }
    assert.deepEqual(await labels(),guideBoard);
    mark('original line and camp alternative draw on the prior board at five screen sizes');
    await click('#variation-start');
    await wait("document.querySelector('#phase-label').textContent==='暗棋再战'");
    assert.ok(await run("document.querySelectorAll('.covered').length>0"));
    assert.equal(await run("document.querySelectorAll('#replay-points li,#replay-log li,#guide polyline').length"),0);
    await click('.cell[data-index="32"]');await click('.cell[data-index="38"]');
    await wait("document.querySelector('#study-step').textContent.includes('2 步')");
    await click('#study-exit');
    assert.equal(await step(),54);assert.deepEqual(await labels(),guideBoard);
    await route(32,38);
    assert.equal(await storage(),saved);
    mark('real worker replies to a different move, return restores the selected line without writing a session or experience');
    await click('#replay-exit');await click('#rematch-btn');await click('#retry-keys');
    await click('#retry-points [data-point="54"]');await click('#retry-points .point-toggle');
    await route(32,38);
    assert.ok(await run("document.querySelectorAll('.covered').length>0"));
    win.setContentSize(920,730);await delay(130);
    await visible('#retry-keys');await visible('#retry-points .current');await visible('#retry-begin');
    await shot('retry');
    await click('#retry-begin');
    assert.equal(await run("document.querySelectorAll('#retry-points li,#guide polyline').length"),0);
    assert.equal(await text('#status-title'),'轮到你行棋');
    await click('#study-forward');await click('#retry-keys');await click('#retry-next');
    assert.equal(await run("document.querySelector('#retry-keys').getAttribute('aria-pressed')"),'false');
    await click('#study-exit');
    assert.equal(await storage(),saved);mark('select a red decision directly from dark rematch without exposing the original reply');
    await click('#replay-btn');assert.equal(await step(),0);assert.deepEqual(await labels(),full);
    await click('#replay-exit');await click('#history-btn');await wait("!!document.querySelector('.history-entry')");
    await click('.history-entry');await click('[data-view="ai"]');await click('#replay-keys');
    assert.ok(await run("document.querySelectorAll('#replay-points li').length>0"));
    await click('#replay-exit');assert.equal(await storage(),saved);
    assert.equal(win.isVisible(),false);assert.deepEqual(errors,[]);
    mark('archive launch supports both features, second entry resets to the full initial board');
    const result=report(true);
    fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(result,null,2));console.log(JSON.stringify(result));app.exit(0);
  }catch(error){
    fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({checks,errors,error:error.stack},null,2));
    try {await shot('failure');}catch{}
    console.error(error.stack,errors);app.exit(1);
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
assert.ok(!source.includes('win.show()'),'test window must not be presented');
const compiled=new Module(path.join(appRoot,'main.cjs'),module);compiled.filename=path.join(appRoot,'main.cjs');compiled.paths=Module._nodeModulePaths(appRoot);compiled._compile(source,compiled.filename);
