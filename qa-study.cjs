/* Real input in an isolated Electron window, bound to the same ASAR as the release. */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const { randomUUID, createHash }=require('node:crypto');
const {app}=require('electron');
const root=__dirname,appRoot=process.env.JUNQI_QA_ASAR||root;
const audit=require('./qa-package-binding.cjs').beginPackageBinding();
const version=JSON.parse(fs.readFileSync(path.join(appRoot,'package.json'),'utf8')).version;
const directory=path.join(root,'research','qa-study-'+randomUUID());
const output=path.join(root,'analysis/package-qa',version,process.env.JUNQI_QA_ASAR?'study-packaged':'study-source');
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
  const cell=i=>'.cell[data-index="'+i+'"]';
  const move=async(a,b)=>{await click(cell(a));await click(cell(b));};
  const ready=()=>wait("document.querySelectorAll('.cell').length===62&&!document.body.inert");
  const snap=()=>run(`JSON.stringify(['junqi-session-v2','junqi-learning-v1','junqi-layout-library-v1'].map(k=>localStorage.getItem(k)))`);
  const session=()=>run("JSON.parse(localStorage.getItem('junqi-session-v2'))");
  const labels=()=>run("[...document.querySelectorAll('.cell')].map(e=>e.getAttribute('aria-label'))");
  const screen=()=>run("document.body.dataset.screen");
  const title=()=>run("document.querySelector('#status-title').textContent");
  const step=()=>run("Number(document.querySelector('#replay-range').value)");
  const progress=()=>run("JSON.parse(localStorage.getItem('junqi-exercises-v1'))||[]");
  const load=async value=>{
    await win.loadURL('junqi://game/fixture.html');
    await run(`localStorage.setItem('junqi-session-v2',${JSON.stringify(JSON.stringify(value))})`);
    await win.loadURL('junqi://game/index.html');await ready();wc.focus();
  };
  const layouts=async()=>run(`(()=>{
    const items=[...document.querySelectorAll('button,aside,.board-frame,dialog[open]')].filter(e=>e.getBoundingClientRect().height&&!e.closest('.battle-log,.cell,.setup-tools'));
    return items.filter(e=>{const r=e.getBoundingClientRect();return r.left<0||r.top<0||r.right>innerWidth+1||r.bottom>innerHeight+1||e.tagName==='BUTTON'&&e.scrollWidth>e.clientWidth+1}).map(e=>e.id||e.className);
  })()`);
  try{
    await win.loadURL('junqi://game/index.html');await ready();wc.focus();
    await wait(`(async()=>{const image=new Image();image.src='pass.png';await image.decode();return image.naturalWidth>=1200&&getComputedStyle(document.body).backgroundImage.includes('pass.png')})()`);
    assert.equal(await run("document.querySelectorAll('.axis span').length"),34);
    assert.equal(await run("new Set([...document.querySelectorAll('.piece.covered')].map(e=>e.outerHTML)).size"),1);
    mark('landscape decodes offline, 34 coordinate labels and identical rank-free backs');
    for(const [w,h,mode]of [[1240,930,'normal'],[920,730,'small']]){
      win.setContentSize(w,h);await delay(200);await click('.opening:nth-child(2)');await delay(180);
      assert.deepEqual(await layouts(),[]);
      assert.equal(await run("document.querySelector('.setup-tools').scrollHeight<=document.querySelector('.setup-tools').clientHeight+1"),true);
      await shot('setup-'+mode);
      await click('#exercises-btn');assert.equal(await run("document.querySelectorAll('.exercise-entry').length"),9);
      assert.deepEqual(await layouts(),[]);await shot('levels-'+mode);await key('Escape');
    }
    mark('opening controls and level chooser fit both normal and minimum sizes');
    for(const n of [1,2,3]){
      await click('.opening:nth-child('+n+')');
      const before=(await session()).setup;
      assert.equal(before.filter(Boolean).length,25);
      await click('#mirror-btn');
      const mirror=(await session()).setup;
      assert.equal(mirror[56].id,before[58].id);assert.ok(mirror.every((p,i)=>!p||p.origin===i));
      await click('#undo-setup');assert.deepEqual((await session()).setup,before);
      await click('#redo-setup');assert.deepEqual((await session()).setup,mirror);
    }
    await click(cell(30),'right');
    assert.equal(await run("document.querySelectorAll('.reserve-piece:enabled').length"),1);
    await click('.reserve-piece:enabled');await click(cell(30));assert.equal((await session()).setup.filter(Boolean).length,25);
    mark('all three deployments, mirror, undo, redo, context return and reserve replacement');
    const untouched=await snap();
    await click('#exercises-btn');await click('[data-exercise="rescue"]');await move(11,6);
    await wait("document.querySelector('#status-title').textContent==='未能过关'");
    assert.ok((await labels())[56].includes('师长'));assert.deepEqual(await progress(),[]);
    await click('#study-back');assert.equal(await title(),'红方行棋');
    assert.ok((await labels())[56].includes('军旗'));
    mark('a tempting rush loses to an immediate blue flag capture and undo restores both moves');
    await move(52,51);await click('#study-reset');await delay(680);
    assert.equal(await run("document.querySelectorAll('#study-log li').length"),0);
    await move(52,51);await click('#study-exit');await delay(670);
    assert.equal(await screen(),'setup');assert.equal(await snap(),untouched);
    mark('reset and exit during delayed replies cannot change setup, experience or progress');
    await click('#exercises-btn');await click('.exercise-entry:first-child');
    for(let n=0;n<9;n++){
      for(let j=0;j<4;j++){
        await click('#study-hint');
        const target=await run("document.querySelector('.suggested')?.dataset.index");
        assert.ok(target,'a legal hint exists at level '+(n+1));
        if(n===0&&j===0){
          assert.ok(await run("document.querySelector('#guide polyline').points.length>3"));
          await shot('hint-small');
        }
        await click(cell(target));
        await wait("document.querySelector('#status-title').textContent!=='蓝方应手'");
        if(await title()==='挑战成功')break;
      }
      assert.equal(await title(),'挑战成功');assert.equal((await progress()).length,n+1);
      assert.deepEqual(await layouts(),[]);
      if(n===8)await shot('success-small');
      else await click('#study-next');
    }
    assert.equal(await snap(),untouched);
    mark('all nine puzzles finished using hints and legal replies, without touching real-match storage');
    await click('#study-exit');await win.reload();await ready();wc.focus();
    await click('#exercises-btn');assert.equal(await run("document.querySelectorAll('.exercise-entry.cleared').length"),9);
    mark('completion survives renderer restart and level navigation');
    await run("localStorage.setItem('junqi-exercises-v1','corrupt')");
    await click('.exercise-entry:first-child');await move(34,6);await delay(690);await move(6,1);
    assert.equal(await title(),'挑战成功');assert.match(await run("document.querySelector('#message').textContent"),/未能保存/);
    assert.equal(await run("localStorage.getItem('junqi-exercises-v1')"),'corrupt');await click('#study-exit');
    mark('failure to record progress warns without replacing unreadable data');
    const record=JSON.parse(fs.readFileSync(path.join(root,'tests/fixtures/ai-resignation-game.json'),'utf8')).game;
    const setup=record.initial.slice(0,60).map(p=>p?.side==='human'?p:null);
    const game=await run(`(async()=>{const E=await import('./engine.js'),g=${JSON.stringify(record)};let state=E.createGame(...['human','ai'].map(side=>g.initial.slice(0,60).map(p=>p?.side===side?p:null)),g.rules);for(const e of g.history.slice(0,148))state=E.applyMove(state,e.from,e.to);return {...state,gameId:crypto.randomUUID()};})()`);
    await load({version:1,setup,game,difficulty:'hell',marks:{}});
    const live=await snap(), originalLabels=await labels();
    assert.equal(await screen(),'play');assert.ok(originalLabels.some(text=>text.includes('敌方暗')));
    assert.equal(await run("document.querySelectorAll('#battle-log li').length"),148);
    await click('#log-battles');
    assert.deepEqual(await run("[...document.querySelectorAll('#battle-log .step')].map(e=>Number(e.textContent))"),game.history.filter(e=>e.defenderId).map(e=>e.ply));
    await shot('filter-small');await click('#log-battles');
    mark('complete live record and battles-only filter preserve true move numbers');
    await click('#exercises-btn');await click('[data-exercise="ridge"]');
    await move(61,27);await click('#study-exit');await delay(710);
    assert.deepEqual(await labels(),originalLabels);assert.equal(await snap(),live);
    assert.equal(await run("document.querySelector('#history-btn').disabled"),true);
    assert.equal(await run("document.querySelector('#variation-start').getBoundingClientRect().height"),0);
    mark('an exercise can interrupt a human turn without revealing or changing the live game');
    await click('#resign-btn');await click('#confirm-ok');await wait("document.body.dataset.screen==='finished'");
    await wait("(async()=>{const list=await window.junqiArchive.list();return list.games.length===1})()");
    await delay(350);
    const beforePractice=await snap();
    await click('#rematch-btn');
    assert.equal(await title(),'选择再战起点');assert.deepEqual(await layouts(),[]);
    const at=async n=>run("(()=>{const r=document.querySelector('#retry-range');r.value="+n+";r.dispatchEvent(new Event('input'));return Number(r.value)})()");
    assert.equal(await at(91),91);assert.match((await labels())[1],/敌方军旗/);
    await click('#retry-prev');assert.match((await labels())[1],/敌方暗/);
    await click('#retry-next');assert.match((await labels())[1],/敌方军旗/);
    await at(44);assert.match((await labels())[15],/敌方工兵/);
    await click('#retry-prev');assert.match((await labels())[6],/敌方暗/);
    await click('#retry-prev-fight');const prior=await run("Number(document.querySelector('#retry-range').value)");assert.ok(prior<43);
    await click('#retry-next-fight');assert.ok(await run("Number(document.querySelector('#retry-range').value)")>prior);
    await shot('blind-picker');
    await at(0);assert.equal(await run("document.querySelectorAll('#study-log li').length"),0);
    assert.equal(await run("document.querySelectorAll('.enemy.covered').length"),25);
    await click('#retry-begin');assert.equal(await title(),'轮到你行棋');
    await click(cell(25),'right');await click('[data-mark="division"]');
    assert.match((await labels())[25],/敌方暗.*师长/);
    assert.equal(await snap(),beforePractice);
    await move(30,25);
    assert.equal(await title(),'电脑思考中');
    await click('#study-back');
    assert.equal(await title(),'轮到你行棋');assert.equal(await snap(),beforePractice);
    assert.ok(await run("document.querySelector('#study-reset').disabled"));
    await click('#study-forward');await at(2);await click('#retry-begin');
    const originalDark=await labels();
    await move(35,36);assert.equal(await title(),'电脑思考中');
    await click('#study-reset');assert.deepEqual(await labels(),originalDark);
    await move(35,36);await click('#study-exit');
    assert.equal(await screen(),'finished');assert.equal(await snap(),beforePractice);
    mark('direct retry has a masked timeline, exact engineer and flag reveal dates, private marks, battle jumps and cancellable replies');
    await click('#replay-btn');
    const saved=await snap(), events=game.history.filter(e=>e.defenderId);
    await click('#next-battle');assert.equal(await step(),events[0].ply);
    await click('#next-battle');assert.equal(await step(),events[1].ply);
    await click('#prev-battle');assert.equal(await step(),events[0].ply);
    mark('replay jumps to the previous and next combat, skipping ordinary moves');
    const origin=await labels(),index=await step();
    assert.equal(index,1);
    await click('#variation-start');assert.equal(await screen(),'study');
    assert.equal(await title(),'电脑思考中');
    assert.ok(await run("document.querySelectorAll('.enemy.covered').length")>0);
    assert.equal(await run("document.querySelectorAll('#replay-log button').length"),0);
    await wait("document.querySelector('#status-title').textContent==='轮到你行棋'");
    assert.equal(await run("document.querySelectorAll('#study-log span.replay-event').length"),index+1);
    const afterOpening=await labels();
    await click(cell(0));assert.equal(await run("document.querySelectorAll('.selected').length"),0);
    const other=await run(`(async()=>{const E=await import('./engine.js'),M=await import('./study.js');const game=JSON.parse(localStorage.getItem('junqi-session-v2')).game;const s=M.variationAt(game,${index}).state;for(let i=0;i<62;i++)if(s.board[i]?.side==='human'&&document.querySelector('.cell[data-index="'+i+'"] .piece:not(.enemy)')){for(const j of E.legalMoves(s.board,i))if(!s.board[j]&&!document.querySelector('.cell[data-index="'+j+'"] .piece')&&i!==35)return [i,j]}})()`);
    await move(...other);assert.equal(await title(),'电脑思考中');
    await wait("document.querySelector('#status-title').textContent==='轮到你行棋'");
    assert.equal(await run("document.querySelectorAll('#study-log span.replay-event').length"),4);
    assert.deepEqual(await layouts(),[]);await shot('retry-small');
    await key('Left');assert.deepEqual(await labels(),afterOpening);
    await key('Right');assert.deepEqual(await labels(),afterOpening);
    assert.equal(await run("document.querySelectorAll('#study-log span.replay-event').length"),2);
    await click('#study-exit');assert.equal(await step(),index);assert.deepEqual(await labels(),origin);assert.equal(await snap(),saved);
    mark('real hell Worker opens at an AI turn and answers a different human move, undo restores a full round without exposing future moves');
    await click('#replay-exit');await click('#again-btn');await click('#history-btn');await wait("!!document.querySelector('.history-entry')");
    const beforeArchivePractice=await snap();
    await click('.history-rematch');await wait("document.body.dataset.screen==='study'");
    assert.equal(await title(),'选择再战起点');
    assert.ok(await run("document.querySelectorAll('.enemy.covered').length")>0);
    assert.ok(await run("document.querySelector('#replay-panel').classList.contains('hidden')"));
    await click('#study-exit');await wait("document.querySelector('#history-dialog').open&&!!document.querySelector('.history-entry')");
    assert.equal(await snap(),beforeArchivePractice);
    mark('historical retry works without ever entering a revealed replay');
    await click('.history-entry');await wait("document.body.dataset.screen==='replay'");
    await click('#replay-last');await click('#variation-start');
    assert.equal(await title(),'轮到你行棋');
    const beforeFinish=await labels(), lastMove=record.history[148];
    assert.equal(lastMove.side,'human');
    await move(lastMove.from,lastMove.to);
    await wait("document.querySelector('#status-title').textContent==='你赢了'");
    assert.match(await run("document.querySelector('#status-help').textContent"),/电脑认输/);
    assert.equal(await run("document.querySelectorAll('#study-log span.replay-event').length"),149);
    await shot('retry-won');
    await click('#study-back');assert.equal(await title(),'轮到你行棋');
    assert.deepEqual(await labels(),beforeFinish);
    assert.equal(await run("document.querySelectorAll('#study-log span.replay-event').length"),148);
    assert.equal(await snap(),beforeArchivePractice);
    mark('a lost game can be turned into an AI resignation, then undone without adding a fictitious move');
    await click('#study-exit');assert.equal(await step(),148);
    assert.equal(await run("(async()=>{const r=await window.junqiArchive.list();return r.games.length})()"),1);
    assert.equal(await run("localStorage.getItem('junqi-learning-v1')"),JSON.parse(saved)[1]);
    mark('archived resignations remain explorable and create no duplicate archive or learning update');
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
