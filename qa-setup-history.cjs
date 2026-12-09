const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),Module=require('node:module');
const {randomUUID,createHash}=require('node:crypto');
const {app}=require('electron');
const appRoot=process.env.JUNQI_QA_ASAR||__dirname;
const audit=require('./qa-package-binding.cjs').beginPackageBinding();
const version=JSON.parse(fs.readFileSync(path.join(appRoot,'package.json'))).version;
const baseline=process.env.JUNQI_SETUP_BASELINE==='1';
const output=process.env.JUNQI_SETUP_QA_OUTPUT||path.join(__dirname,'analysis/package-qa',version,process.env.JUNQI_QA_ASAR?'setup-history-packaged':'setup-history-source');
const directory=path.join(__dirname,'research','qa-setup-history-'+randomUUID());fs.mkdirSync(output,{recursive:true});
exports.run=async({win})=>{
  const run=code=>win.webContents.executeJavaScript(code),delay=ms=>new Promise(r=>setTimeout(r,ms));
  const captureRecoveries=[];let rendererFailure=null,paintReady=false;
  win.webContents.on('render-process-gone',(event,details)=>{rendererFailure=details.reason;});
  const firstPaint=new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('Hidden QA window did not produce its first paint')),10000);
    win.once('ready-to-show',()=>{clearTimeout(timer);paintReady=true;resolve();});
  });
  // DOM readiness precedes the first compositor surface in a hidden test window.
  // Never replay input when capture races that surface; retry only the capture.
  const capture=async()=>{
    for(let attempt=0;attempt<4;attempt++){
      try{const picture=await win.webContents.capturePage();assert.equal(picture.isEmpty(),false,'Empty compositor capture');return picture;}
      catch(error){
        if(!String(error.message).includes('UnknownVizError')||rendererFailure||win.webContents.isDestroyed()||attempt===3)throw error;
        captureRecoveries.push({attempt:attempt+1,error:error.message,paintReady,documentReady:await run('document.readyState')});await delay(100);
      }
    }
  };
  const wait=async code=>{for(let i=0;i<150;i++){if(await run(code))return;await delay(50);}throw Error('Timed out: '+code);};
  const point=selector=>run(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});e.scrollIntoView({block:'nearest'});const r=e.getBoundingClientRect();return{x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}})()`);
  let held=false;
  const mouse=async(type,p,button='left')=>{if(type==='mouseDown')held=true;if(type==='mouseUp')held=false;win.webContents.sendInputEvent({type,...p,button,clickCount:1,modifiers:held&&button==='left'?['leftButtonDown']:[]});await capture();await delay(35);};
  const click=async(selector,button)=>{const p=await point(selector);await mouse('mouseDown',p,button);await mouse('mouseUp',p,button);};
  const key=async(keyCode,modifiers=[])=>{win.webContents.sendInputEvent({type:'keyDown',keyCode,modifiers});win.webContents.sendInputEvent({type:'keyUp',keyCode,modifiers});await delay(60);};
  const setup=()=>run("JSON.parse(localStorage.getItem('junqi-session-v2')).setup");
  const disabled=id=>run(`document.querySelector('#${id}').disabled`);
  const checks=[],mark=name=>checks.push({name,ok:true});
  try{
    await win.loadURL('junqi://game/index.html');await wait("!document.body.inert&&document.querySelectorAll('.cell').length===62");await firstPaint;await capture();assert.equal(app.getPath('userData'),directory);
    await click('#random-btn');const original=await setup();
    await click('#clear-btn');assert.equal((await setup()).filter(Boolean).length,0);
    if(baseline){
      const result={reproduced:true,originalPieces:original.filter(Boolean).length,afterClear:0,undoAvailable:await run("!!document.querySelector('#undo-setup')"),packageBinding:audit.finish()};
      assert.equal(result.undoAvailable,false);fs.writeFileSync(path.join(output,'baseline.json'),JSON.stringify(result,null,2));fs.writeFileSync(path.join(output,'before.png'),(await capture()).toPNG());console.log(JSON.stringify(result));app.exit(0);return;
    }
    await click('#undo-setup');assert.deepEqual(await setup(),original);assert.equal(await disabled('redo-setup'),false);
    await click('#redo-setup');assert.equal((await setup()).filter(Boolean).length,0);
    await click('#clear-btn');await click('#undo-setup');assert.deepEqual(await setup(),original);
    mark('clear can be undone and redone; repeated clear does not consume history');
    await click('#save-layout');await click('#layout-add');await click('#layout-dialog [data-close]');await click('#random-btn');const random=await setup();assert.notDeepEqual(random,original);
    await click('#load-layout');await click('#layout-load');assert.deepEqual(await setup(),original);await click('#undo-setup');assert.deepEqual(await setup(),random);
    await click('#redo-setup');assert.deepEqual(await setup(),original);await click('#load-layout');await click('#layout-load');await click('#undo-setup');assert.deepEqual(await setup(),random);
    mark('random and load are reversible; loading the identical formation does not add a step');
    await click('#redo-setup');
    const pair=await run("(async()=>{const {canPlace}=await import('./engine.js');const b=JSON.parse(localStorage.getItem('junqi-session-v2')).setup;for(let a=30;a<60;a++)for(let z=30;z<60;z++)if(a!==z&&b[a]&&b[z]&&b[a].type!==b[z].type&&canPlace(b[a].type,'human',z)&&canPlace(b[z].type,'human',a))return[a,z];throw Error('No pair')})()");
    const cell=i=>`.cell[data-index="${i}"]`;
    await click(cell(pair[0]));await click(cell(pair[1]));const swapped=await setup();assert.notDeepEqual(swapped,original);
    await key('z',['control']);assert.deepEqual(await setup(),original);await key('y',['control']);assert.deepEqual(await setup(),swapped);
    await key('z',['control']);await key('z',['control','shift']);assert.deepEqual(await setup(),swapped);
    mark('native Ctrl+Z, Ctrl+Y and Ctrl+Shift+Z undo and redo piece exchanges');
    await click(cell(pair[0]),'right');const removed=await setup();assert.equal(removed.filter(Boolean).length,24);await click('#undo-setup');assert.deepEqual(await setup(),swapped);
    await click(cell(pair[1]),'right');assert.equal(await disabled('redo-setup'),true);await click('#undo-setup');assert.deepEqual(await setup(),swapped);
    mark('right-click removal is reversible and a different edit discards the redo branch');
    await click('#clear-btn');const reserve=await run("[...document.querySelectorAll('.reserve-piece')].find(e=>e.textContent.includes('司令')).textContent");assert.match(reserve,/司令/);
    const reserveIndex=await run("[...document.querySelectorAll('.reserve-piece')].findIndex(e=>e.textContent.startsWith('司令'))+1");
    await click(`.reserve-piece:nth-child(${reserveIndex})`);
    const target=await run("Number(document.querySelector('.cell.target').dataset.index)");await click(cell(target));const placed=await setup();assert.equal(placed.filter(Boolean).length,1);
    await click('#undo-setup');assert.equal((await setup()).filter(Boolean).length,0);await click('#redo-setup');assert.deepEqual(await setup(),placed);await click('#undo-setup');await click('#undo-setup');assert.deepEqual(await setup(),swapped);
    mark('placing from the piece box and undoing a series restore exact piece identities and origins');
    const from=await point(cell(pair[0])),to=await point(cell(pair[1]));
    await mouse('mouseDown',from);await mouse('mouseMove',to);await key('Escape');await mouse('mouseUp',to);
    assert.deepEqual(await setup(),swapped);await click('#undo-setup');assert.deepEqual(await setup(),original);await click('#redo-setup');assert.deepEqual(await setup(),swapped);
    mark('canceled drag adds no edit; the next undo still reverses the preceding real exchange');
    await mouse('mouseDown',from);await mouse('mouseMove',to);await mouse('mouseUp',to);assert.deepEqual(await setup(),original);await click('#undo-setup');assert.deepEqual(await setup(),swapped);
    mark('completed native drag can be undone');
    await run("const input=document.createElement('input');input.id='qa-text-input';document.body.append(input);input.focus();void 0");await key('z',['control']);assert.deepEqual(await setup(),swapped);await run("document.querySelector('#qa-text-input').remove()");
    await click('#settings-btn');await key('z',['control']);assert.deepEqual(await setup(),swapped);await click('#settings-dialog [data-close]');
    mark('text fields and open dialogs keep their own keyboard shortcuts');
    for(const [width,height,name]of [[1240,930,'normal'],[920,730,'minimum']]){
      win.setSize(width,height);await delay(150);await capture();
      await run("document.querySelector('#setup-panel').scrollTop=0");
      const geometry=await run("(()=>{const p=document.querySelector('#setup-panel').getBoundingClientRect();const a=[...document.querySelectorAll('.layout-actions button')].map(e=>{const r=e.getBoundingClientRect();return {id:e.id,left:r.left,right:r.right,width:r.width,scroll:e.scrollWidth,client:e.clientWidth}});return{panel:{left:p.left,right:p.right},buttons:a,bodyOverflow:document.documentElement.scrollWidth>innerWidth}})()");
      assert.equal(geometry.bodyOverflow,false);for(const b of geometry.buttons){assert.ok(b.left>=geometry.panel.left&&b.right<=geometry.panel.right+1);assert.ok(b.scroll<=b.client+1);}
      fs.writeFileSync(path.join(output,`setup-${name}.png`),(await capture()).toPNG());
    }
    mark('formation controls fit the default and minimum desktop widths without horizontal clipping');
    const beforeReload=await setup();await win.reload();await wait("!document.body.inert&&document.querySelectorAll('.cell').length===62");assert.deepEqual(await setup(),beforeReload);assert.equal(await disabled('undo-setup'),true);assert.equal(await disabled('redo-setup'),true);
    mark('reload preserves the formation and starts a fresh editing history');
    const bounded=await run("(()=>{const read=()=>JSON.parse(localStorage.getItem('junqi-session-v2')).setup;let first;for(let i=0;i<51;i++){document.querySelector('#random-btn').click();if(i===0)first=read();}const last=read();for(let i=0;i<50;i++)document.querySelector('#undo-setup').click();const oldest=read(),undoDisabled=document.querySelector('#undo-setup').disabled;for(let i=0;i<50;i++)document.querySelector('#redo-setup').click();return{first,last,oldest,undoDisabled,latest:read(),redoDisabled:document.querySelector('#redo-setup').disabled}})()");
    assert.deepEqual(bounded.oldest,bounded.first);assert.equal(bounded.undoDisabled,true);assert.deepEqual(bounded.latest,bounded.last);assert.equal(bounded.redoDisabled,true);
    mark('history keeps exactly the last 50 edits and restores all retained redo steps');
    await click('#random-btn');await require('./qa-randomness.cjs').forceHumanFirstTurn(win);await click('#start-btn');await wait("document.querySelector('#status-title').textContent==='轮到你行棋'");const playing=await run("localStorage.getItem('junqi-session-v2')");await key('z',['control']);await key('y',['control']);assert.equal(await run("localStorage.getItem('junqi-session-v2')"),playing);assert.equal(await disabled('undo-setup'),true);assert.equal(await disabled('redo-setup'),true);
    mark('starting a battle clears editing history and shortcuts cannot undo battle moves');
    assert.equal(rendererFailure,null);
    const report={passed:true,checks,directory,paintReady,captureRecoveries,packageBinding:audit.finish(),testSha256:createHash('sha256').update(fs.readFileSync(__filename)).digest('hex')};fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:true,checks:checks.length,output}));app.exit(0);
  }catch(error){fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({passed:false,checks,paintReady,captureRecoveries,rendererFailure,error:error.stack},null,2));console.error(error.stack);app.exit(1);}
};
const source=fs.readFileSync(path.join(appRoot,'main.cjs'),'utf8').replace("app.setPath('userData', path.join(app.getPath('appData'), '军棋·暗战'));",`app.setPath('userData',${JSON.stringify(directory)});`).replace("win.once('ready-to-show', () => { win.show(); win.focus(); });",'').replace("win.webContents.on('did-finish-load', () => { win.show(); });",'').replace('sandbox: true, devTools:','sandbox: true, backgroundThrottling: false, devTools:').replace("win.loadURL('junqi://game/index.html');",`require(${JSON.stringify(__filename)}).run({win});`);
const compiled=new Module(path.join(appRoot,'main.cjs'),module);compiled.filename=path.join(appRoot,'main.cjs');compiled.paths=Module._nodeModulePaths(appRoot);compiled._compile(source,compiled.filename);
