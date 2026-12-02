// Real filesystem failures, preload IPC, native close, and separate-process recovery.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const Module=require('node:module');
const {spawn}=require('node:child_process');
const {randomUUID,createHash}=require('node:crypto');
const {app,dialog}=require('electron');
const audit=require('./qa-package-binding.cjs').beginPackageBinding();
const appRoot=process.env.JUNQI_QA_ASAR||__dirname;
const version=JSON.parse(fs.readFileSync(path.join(appRoot,'package.json'))).version;
const output=path.join(__dirname,'analysis/package-qa',version,process.env.JUNQI_QA_ASAR?'archive-recovery-packaged':'archive-recovery-source');
const phase=process.env.JUNQI_ARCHIVE_RECOVERY_PHASE;
const directory=process.env.JUNQI_ARCHIVE_RECOVERY_PROFILE||path.join(__dirname,'research','qa-archive-recovery-'+randomUUID());
fs.mkdirSync(output,{recursive:true});
const dialogs=[];let closeChoice=0, reportedLearningFailure=false;
dialog.showMessageBoxSync=(win,options)=>{dialogs.push({options,choice:closeChoice});return closeChoice;};
exports.archiveResult=result=>reportedLearningFailure&&result.ok?{...result,learning:{ok:false,error:'QA experience write failure'}}:result;
if(phase==='restart'){
  const blocker=path.resolve(directory,'games');
  assert.ok(blocker.startsWith(path.resolve(__dirname,'research')+path.sep));
  assert.equal(fs.readFileSync(blocker,'utf8'),'temporary archive blocker');
  fs.unlinkSync(blocker);
}
exports.run=async({win})=>{
  const run=code=>win.webContents.executeJavaScript(code);
  const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const wait=async code=>{for(let i=0;i<180;i++){if(await run(code))return;await delay(50);}throw Error('Timed out: '+code);};
  const ready=()=>wait("!document.body.inert&&document.querySelectorAll('.cell').length===62");
  const click=selector=>run(`document.querySelector(${JSON.stringify(selector)}).click()`);
  const read=()=>run("JSON.parse(localStorage.getItem('junqi-session-v2'))");
  const checks=[];
  const mark=name=>checks.push({name,ok:true});
  const finish=()=>{
    const report={passed:true,checks,dialogs,directory,packageBinding:audit.finish(),testSha256:createHash('sha256').update(fs.readFileSync(__filename)).digest('hex')};
    fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify({passed:true,checks:checks.length,output}));
  };
  const begin=async()=>{await require('./qa-randomness.cjs').forceHumanFirstTurn(win);await click('#start-btn');await wait("document.querySelector('#status-title').textContent==='轮到你行棋'");};
  const resign=()=>run("document.querySelector('#resign-btn').click();document.querySelector('#confirm-ok').click()");
  const failArchive=async()=>{
    fs.writeFileSync(path.join(directory,'games'),'temporary archive blocker');
    await begin();await resign();await wait("!!document.querySelector('#archive-save-warning')");
  };
  try{
    await win.loadURL('junqi://game/index.html');await ready();
    assert.equal(app.getPath('userData'),directory);
    if(phase==='close'){
      await failArchive();
      const game=(await read()).game;
      fs.writeFileSync(path.join(directory,'expected.json'),JSON.stringify({gameId:game.gameId,packageBinding:audit.finish()}));
      win.on('closed',()=>{assert.equal(dialogs.length,0);fs.writeFileSync(path.join(directory,'closed.json'),JSON.stringify({closed:true,dialogs}));});
      win.close();return;
    }
    if(phase==='restart'){
      const expected=JSON.parse(fs.readFileSync(path.join(directory,'expected.json')));
      const state=await run("(async()=>({session:JSON.parse(localStorage.getItem('junqi-session-v2')),archive:await window.junqiArchive.list(),learning:await window.junqiExperience.load()}))()");
      assert.equal(state.session.game.gameId,expected.gameId);assert.equal(state.archive.games.length,1);assert.equal(state.learning.profile.games,1);
      assert.equal(await run("!!document.querySelector('#archive-save-warning')"),false);
      assert.deepEqual(expected.packageBinding,audit.finish());
      fs.writeFileSync(path.join(directory,'restarted.json'),JSON.stringify({recovered:true,gameId:expected.gameId,archives:1,learned:1}));app.exit(0);return;
    }
    await failArchive();
    const failedGame=(await read()).game;
    await run("document.querySelector('#again-btn').click();document.querySelector('#again-btn').click();document.querySelector('#new-btn').click()");
    await delay(200);
    assert.equal((await read()).game.gameId,failedGame.gameId);assert.equal(await run("!!document.querySelector('#archive-save-warning')"),true);
    mark('failed archive survives repeated new-game and Again requests');
    await click('#replay-btn');await click('#replay-exit');
    assert.equal(await run("!!document.querySelector('#archive-save-warning')"),true);
    fs.writeFileSync(path.join(output,'archive-warning.png'),(await win.webContents.capturePage()).toPNG());
    mark('save warning survives other messages and replay remains usable');
    fs.unlinkSync(path.join(directory,'games'));
    await click('#retry-archive-save');await wait("!document.querySelector('#archive-save-warning')");
    let saved=await run("(async()=>({archive:await window.junqiArchive.list(),learning:await window.junqiExperience.load()}))()");
    assert.equal(saved.archive.games.length,1);assert.equal(saved.learning.profile.games,1);
    const duplicate=await run("window.junqiArchive.save({game:JSON.parse(localStorage.getItem('junqi-session-v2')).game,difficulty:'professional'})");
    assert.equal(duplicate.duplicate,true);assert.equal(duplicate.learning.profile.games,1);
    mark('retry writes the original game and repeated saves learn it only once');
    await click('#again-btn');await wait("!JSON.parse(localStorage.getItem('junqi-session-v2')).game");
    mark('new game is available after confirmed archive success');
    reportedLearningFailure=true;
    await begin();await resign();await wait("document.querySelector('#message').textContent.includes('经验暂未保存')");
    await click('#again-btn');await wait("!JSON.parse(localStorage.getItem('junqi-session-v2')).game");
    reportedLearningFailure=false;
    mark('a successful archive does not block new play when experience saving reports failure');

    const childDirectory=path.join(directory,'restart-child');
    for(const childPhase of ['close','restart']){
      const result=await new Promise((resolve,reject)=>{
        const child=spawn(process.execPath,[__filename],{windowsHide:true,stdio:['ignore','pipe','pipe'],env:{...audit.childEnv,JUNQI_ARCHIVE_RECOVERY_PROFILE:childDirectory,JUNQI_ARCHIVE_RECOVERY_PHASE:childPhase}});
        let stdout='',stderr='';const timer=setTimeout(()=>{child.kill();reject(Error('Recovery child timed out'));},30000);
        child.stdout.on('data',data=>stdout+=data);child.stderr.on('data',data=>stderr+=data);child.on('error',reject);child.on('exit',code=>{clearTimeout(timer);resolve({code,stdout,stderr});});
      });
      assert.equal(result.code,0,JSON.stringify(result));
    }
    assert.equal(JSON.parse(fs.readFileSync(path.join(childDirectory,'closed.json'))).closed,true);
    assert.equal(JSON.parse(fs.readFileSync(path.join(childDirectory,'restarted.json'))).recovered,true);
    mark('native close with durable terminal session recovers archive and learning in a new process');

    const failSession="(()=>{window.__qaSetItem=Storage.prototype.setItem;Storage.prototype.setItem=function(key,value){if(key==='junqi-session-v2')throw Error('QA full storage');return window.__qaSetItem.call(this,key,value)}})()";
    await run(failSession);await click('#clear-btn');
    let prevented=0;win.webContents.on('will-prevent-unload',()=>prevented++);
    win.close();await delay(300);
    assert.equal(win.isDestroyed(),false);assert.equal(prevented,1);assert.equal(dialogs.length,1);assert.equal(dialogs[0].options.defaultId,0);
    mark('unsaved progress blocks native close and defaults to returning to the game');
    const stillTrusted=await run("window.junqiArchive.list()");assert.equal(stillTrusted.ok,true);
    await run("Storage.prototype.setItem=window.__qaSetItem;void 0");await click('#retry-session-save');
    assert.equal((await read()).setup.filter(Boolean).length,0);assert.equal(await run("!!document.querySelector('#session-save-warning')"),false);
    const retryAfterCancel=await run(`window.junqiArchive.save({game:${JSON.stringify(failedGame)},difficulty:'professional'})`);
    assert.equal(retryAfterCancel.ok,true);assert.equal(retryAfterCancel.duplicate,true);
    mark('canceling close leaves save IPC working and permits retry without duplicate learning');
    await run(failSession);await click('#random-btn');closeChoice=1;
    win.on('closed',()=>{
      assert.equal(prevented,2);assert.equal(dialogs.at(-1).choice,1);
      mark('explicit discard choice permits native close');finish();
    });
    win.close();
  }catch(error){fs.writeFileSync(path.join(output,'failure.json'),JSON.stringify({passed:false,checks,error:error.stack},null,2));console.error(error.stack);app.exit(1);}
};
const source=fs.readFileSync(path.join(appRoot,'main.cjs'),'utf8')
  .replace("app.setPath('userData', path.join(app.getPath('appData'), '军棋·暗战'));",`app.setPath('userData',${JSON.stringify(directory)});`)
  .replace("win.once('ready-to-show', () => { win.show(); win.focus(); });",'')
  .replace("win.webContents.on('did-finish-load', () => { win.show(); });",'')
  .replace('sandbox: true, devTools:','sandbox: true, backgroundThrottling: false, devTools:')
  .replace('return saved.ok ? { ...saved, learning:await profileTask(reviewArchivedGames) } : saved;',`return require(${JSON.stringify(__filename)}).archiveResult(saved.ok ? { ...saved, learning:await profileTask(reviewArchivedGames) } : saved);`)
  .replace("win.loadURL('junqi://game/index.html');",`require(${JSON.stringify(__filename)}).run({win});`);
assert.ok(source.includes(`app.setPath('userData',${JSON.stringify(directory)});`));
assert.ok(source.includes('.archiveResult('));
const compiled=new Module(path.join(appRoot,'main.cjs'),module);compiled.filename=path.join(appRoot,'main.cjs');compiled.paths=Module._nodeModulePaths(appRoot);compiled._compile(source,compiled.filename);
