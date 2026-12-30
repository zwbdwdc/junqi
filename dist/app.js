import { TYPES, isCamp, isHQ, isMountain, railEdges, roadEdges, canPlace, randomLayout, legalMoves, validateLayout, createGame, applyMove, makeObservation, revealedEngineerIds } from './engine.js';
import { createAILayout } from './formations.js';
import { buildReplay } from './replay.js';
import { evidenceAt, moveAt, pieceEvidence, replayKnowledge, reviewTurns, seenAt } from './replay-review.js';
import { closestPoint, pointsList, traceList } from './replay-points.js';
import { captureBattlePieces, playBattleEffect, clearBattleEffect } from './battle-effects.js';
import { createLearningProfile, sanitizeProfile, learnFromGame } from './learning.js';
import { createAIContext, sanitizeAIContext, decisionDiagnostics } from './ai-context.js';
import { sanitizeMarks } from './piece-marks.js';
import { drawFirstTurn } from './first-turn.js';
import { readLayoutLibrary, changeLayoutLibrary, copyLayout } from './layout-library.js';
import { createStudyPanel } from './study-panel.js';
import { decorate } from './ornaments.js';
import { OPENINGS, openingLayout, mirrorLayout } from './openings.js';
import { guideRoute } from './study.js';
import { installLandscape } from './mountain-scene.js';

const $ = selector => document.querySelector(selector);
const names = { professional:'职业', hell:'地狱' };
const descriptions = { professional:'攻守均衡。', hell:'推演更深，思考稍久。' };
const STORE='junqi-session-v2', LEARNING='junqi-learning-v1';
let setup=randomLayout('human'), game=null, difficulty='professional', selected=null, reserve=null, thinking=false, worker=null, requestId=0;
let pointerDrag=null, canceledPointer=false, suppressClick=false, replay=null, replayTimer=null;
const setupPast=[], setupFuture=[];
const copySetup=()=>setup.map(piece=>piece?{...piece}:null);
function editSetup(change){
  const before=copySetup();change();
  if(JSON.stringify(before)===JSON.stringify(setup))return;
  setupPast.push(before);if(setupPast.length>50)setupPast.shift();setupFuture.length=0;
}
function travelSetup(redo=false){
  if(initializing||restoringExperience||game||replay||study.active)return;
  const source=redo?setupFuture:setupPast,destination=redo?setupPast:setupFuture;
  if(!source.length)return;
  destination.push(copySetup());setup=source.pop();cancelPointerDrag();selected=null;reserve=null;
  render();persist();message(redo?'已重做布阵调整。':'已撤销布阵调整。');
}
let pieceMarks=Object.create(null), markTarget=null, markAnchor=null;
let historyRequest=0;
let learning=createLearningProfile();
const archivedGames=new Map();
let archiveFailure=null;
let finalization=Promise.resolve(), learningGeneration=0, restoringExperience=false;
let initializing=true;
let layoutLibrary=null, selectedLayout=null;
document.body.inert=true;
let sessionSaveFailed=false, lastSavedSession=null, messageText=$('#message').textContent, messageError=false;
try{learning=sanitizeProfile(JSON.parse(localStorage.getItem(LEARNING)));}catch{}
const pos = i => i>=60?[i===60?150:350,332]:[50+(i%5)*100, 38+Math.floor(i/5)*50+(i>=30?38:0)];
const coord = i => i>=60?(i===60?'左山界':'右山界'):`${'ABCDE'[i%5]}${12-Math.floor(i/5)}`;
const count = (board,side) => board.filter(p=>p?.side===side).length;
let previousMessage, battlesOnly=false;
const study=createStudyPanel({
  coord, refresh:()=>render(), notify:message, getReplay:()=>replay, eventText, closeMarkMenu,
  canOpen:()=>!initializing&&!restoringExperience&&!thinking&&!replay&&(!game||game.result||game.turn==='human'),
  onOpen(){
    previousMessage=[messageText,messageError];
    if(replay)clearReplayRows();
    if(game?.result){$('#battle-log').replaceChildren();delete $('#battle-log').dataset.signature;}
    stopReplay();cancelPointerDrag();closeMarkMenu();selected=reserve=null;
  },
  onClose(origin){
    cancelPointerDrag();selected=reserve=null;message(...previousMessage);
    if(origin==='history')void openHistory();
  }
});
decorate(pos);
for(const opening of OPENINGS){
  const button=document.createElement('button'),mini=document.createElement('span');
  button.className='opening';button.title=opening.note;button.setAttribute('aria-label',opening.name+'，'+opening.note);
  mini.className='mini-board';mini.setAttribute('aria-hidden','true');
  for(const token of opening.rows.join('')){
    const point=document.createElement('i');
    point.className=token==='.'?'empty':token==='F'?'flag':token==='M'?'mine':'SGD'.includes(token)?'strong':'';
    mini.append(point);
  }
  button.append(mini,opening.name);
  button.onclick=()=>{
    if(initializing||restoringExperience||game||replay||study.active)return;
    const layout=openingLayout(opening);
    editSetup(()=>{setup=layout;});selected=reserve=null;render();persist();message(opening.name+'阵。'+opening.note);
  };
  $('#openings').append(button);
}

function renderMessage(){
  const box=$('#message');box.textContent=messageText;box.classList.toggle('error',messageError||sessionSaveFailed);
  if(archiveFailure?.gameId===game?.gameId&&game?.result){
    const warning=document.createElement('div');warning.id='archive-save-warning';warning.setAttribute('role','alert');
    warning.textContent='这局棋谱尚未保存，已保留终局。保存成功后才能开始新局。';
    const retry=document.createElement('button');retry.id='retry-archive-save';retry.className='quiet';retry.textContent='重试保存';
    retry.onclick=event=>{event.stopPropagation();const finishedGame=game;retry.disabled=true;archiveFinishedGame(finishedGame,difficulty).then(result=>{if(game===finishedGame&&result?.ok)message('棋谱已保存，可以开始新局。');});};
    warning.append(retry);box.append(warning);box.classList.add('error');
  }
  if(!sessionSaveFailed)return;
  const warning=document.createElement('div');warning.id='session-save-warning';warning.setAttribute('role','alert');
  warning.textContent='当前进度尚未保存。可以继续下棋，但关闭后可能丢失。';
  const retry=document.createElement('button');retry.id='retry-session-save';retry.className='quiet';retry.textContent='重试保存';
  retry.onclick=event=>{event.stopPropagation();if(persist())message('当前进度已保存。');};
  warning.append(retry);box.append(warning);
}
function message(text,error=false) { messageText=text;messageError=error;renderMessage(); }
function publicEnemyIds(state=game){
  const ids=state?revealedEngineerIds(state):new Set();
  if(state?.revealedFlags?.ai){const flag=state.board.find(p=>p?.side==='ai'&&p.type==='flag');if(flag)ids.add(flag.id);}
  return ids;
}
function markingState(){return study.active?study.interactive?study.state:null:replay?null:game;}
function markingNotes(){return study.rematch?study.marks:pieceMarks;}
function sessionSnapshot(){return JSON.stringify({version:1,setup,game,difficulty,marks:pieceMarks});}
function persist(){
  if(initializing)return false;
  pieceMarks=sanitizeMarks(pieceMarks,game?.board,publicEnemyIds());
  try{const snapshot=sessionSnapshot();localStorage.setItem(STORE,snapshot);lastSavedSession=snapshot;sessionSaveFailed=false;renderMessage();return true;}
  catch{sessionSaveFailed=true;renderMessage();return false;}
}
function restore(){try{const raw=localStorage.getItem(STORE),data=JSON.parse(raw);if(data?.version!==1)return;if(Array.isArray(data.setup)&&data.setup.length===60)setup=data.setup;if(data.game?.board?.length===62 && Array.isArray(data.game.history))game=data.game;if(names[data.difficulty])difficulty=data.difficulty;pieceMarks=sanitizeMarks(data.marks,game?.board,publicEnemyIds());lastSavedSession=raw;}catch{message('未能恢复上次对局，已重新准备棋盘。');}}

function closeMarkMenu(restoreFocus=false){const anchor=markAnchor;markTarget=null;markAnchor=null;$('#mark-menu').classList.add('hidden');if(restoreFocus)anchor?.focus();}
function openMarkMenu(index,event){
  closeMarkMenu();
  const state=markingState(),piece=state?.board[index],notes=markingNotes();
  if(!state||state.result||piece?.side!=='ai'||publicEnemyIds(state).has(piece.id))return;
  markTarget=piece.id;markAnchor=$(`.cell[data-index="${index}"]`);
  const menu=$('#mark-menu');
  menu.querySelectorAll('[data-mark]').forEach(button=>button.setAttribute('aria-pressed',String(notes[piece.id]===button.dataset.mark)));
  $('#clear-mark').disabled=!notes[piece.id];
  menu.classList.remove('hidden');
  const anchor=markAnchor.getBoundingClientRect(),rect=menu.getBoundingClientRect();
  const x=event.clientX||anchor.right,y=event.clientY||anchor.top;
  menu.style.left=`${Math.max(8,Math.min(x,innerWidth-rect.width-8))}px`;
  menu.style.top=`${Math.max(8,Math.min(y,innerHeight-rect.height-8))}px`;
  (menu.querySelector('[aria-pressed="true"]')||menu.querySelector('[data-mark]')).focus();
}
function setPieceMark(type){
  const state=markingState(),notes=markingNotes();
  if(!markTarget||!state||state.result)return closeMarkMenu();
  const piece=state.board.find(p=>p?.id===markTarget&&p.side==='ai');
  if(!piece||publicEnemyIds(state).has(piece.id))return closeMarkMenu();
  if(type)notes[piece.id]=type;else delete notes[piece.id];
  closeMarkMenu(true);if(!study.rematch)persist();render();
  message(type?`已标记为“${TYPES[type].name}？”。`:'已清除标记。');
}
for(const [type,meta] of Object.entries(TYPES)){
  const button=document.createElement('button');button.className='secondary';button.dataset.mark=type;button.textContent=meta.name;button.onclick=()=>setPieceMark(type);$('#mark-options').append(button);
}
$('#clear-mark').onclick=()=>setPieceMark(null);
$('#close-mark').onclick=()=>closeMarkMenu(true);
document.addEventListener('pointerdown',event=>{if(markTarget&&!$('#mark-menu').contains(event.target))closeMarkMenu();});
window.addEventListener('resize',()=>closeMarkMenu());

function finishLearning(){
  if(!game?.result)return;
  // The full referee record is supplied ONLY after the game ends; future AI workers receive aggregate weights, never this record.
  game.gameId ||= 'legacy-'+game.initial.find(p=>p?.side==='ai').id;
  game.finishedAt ||= new Date().toISOString();
  if(window.junqiArchive&&window.junqiExperience?.review){
    finalization=archiveFinishedGame(game,difficulty);
    return finalization;
  }
  archiveFinishedGame(game,difficulty);
  if(game.skipRestoredExperience)return;
  const previousGames=learning.games;
  learning=learnFromGame(learning,{gameId:game.gameId,observation:makeObservation(game,'ai'),decisions:game.aiDecisions||[],completedGame:game});
  if(learning.games!==previousGames)saveExperience();
}
function acceptSavedLearning(result){
  if(result?.profile){learning=sanitizeProfile(result.profile);try{localStorage.setItem(LEARNING,JSON.stringify(learning));}catch{}}
  $('#learning-storage').textContent=result?.error||'已自动保存';
  if(result?.ok===false)message('经验暂未保存，将在下次打开时重试。',true);
}
function archiveFinishedGame(finishedGame,level){
  if(!window.junqiArchive)return Promise.resolve();
  if(archivedGames.has(finishedGame.gameId))return archivedGames.get(finishedGame.gameId);
  const generation=learningGeneration;
  const pending=window.junqiArchive.save({game:finishedGame,difficulty:level,finishedAt:finishedGame.finishedAt})
    .catch(error=>({ok:false,error:error.message})).then(result=>{
      if(!result.ok){archivedGames.delete(finishedGame.gameId);archiveFailure={gameId:finishedGame.gameId,error:result.error};message('棋谱保存失败，请重试。',true);}
      else {
        if(archiveFailure?.gameId===finishedGame.gameId)archiveFailure=null;
        renderMessage();
      }
      if(result.ok&&result.learning&&generation===learningGeneration){
        acceptSavedLearning(result.learning);
        if(result.learning.ok===false)archivedGames.delete(finishedGame.gameId);
        render();
      }
      return result;
    });
  archivedGames.set(finishedGame.gameId,pending);
  return pending;
}
function closeHistory(){historyRequest++;$('#history-dialog').close();}
$('#history-dialog').addEventListener('cancel',()=>{historyRequest++;});
$('#history-dialog').addEventListener('close',()=>{if(!$('#history-dialog').open)historyRequest++;});
async function openHistory(){
  if(study.active||game&&!game.result)return;
  const request=++historyRequest;
  stopReplay();if(replay)render();
  const list=$('#history-list'),empty=$('#history-empty');list.innerHTML='';empty.textContent='正在读取…';$('#history-dialog').showModal();
  if(!window.junqiArchive){empty.textContent='请在桌面软件中查看历史棋谱。';return;}
  const result=await window.junqiArchive.list().catch(error=>({ok:false,error:error.message}));
  if(request!==historyRequest||!$('#history-dialog').open)return;
  if(!result.ok){empty.textContent='读取失败：'+result.error;return;}
  empty.textContent=result.games.length?'最近 100 局，自动保存。':'还没有保存的棋谱。完成一局后会出现在这里。';
  for(const item of result.games){
    const button=document.createElement('button');button.className='history-entry';
    const title=document.createElement('strong'),detail=document.createElement('span');
    title.textContent=`${names[item.difficulty]} · ${item.result.winner==='human'?'你赢了':item.result.winner==='ai'?'电脑获胜':'和棋'}`;
    detail.textContent=`${new Date(item.finishedAt).toLocaleString('zh-CN',{hour12:false})} · ${item.ply} 步`;
    const row=document.createElement('div'),retry=document.createElement('button');
    row.className='history-row';retry.className='secondary history-rematch';retry.textContent='暗棋再战';
    retry.setAttribute('aria-label',detail.textContent+'，暗棋再战');
    button.append(title,detail);
    async function openRecord(challenge){
      const selection=++historyRequest;
      button.disabled=retry.disabled=true;
      const loaded=await window.junqiArchive.load(item.id).catch(error=>({ok:false,error:error.message}));
      button.disabled=retry.disabled=false;
      if(selection!==historyRequest||!$('#history-dialog').open)return;
      if(!loaded.ok){empty.textContent='棋谱无法打开：'+loaded.error;return;}
      closeHistory();
      if(challenge)study.startRematch(loaded.record.game,loaded.record.difficulty,null,'history');
      else enterReplay(loaded.record.game,loaded.record.difficulty);
    }
    button.onclick=()=>openRecord(false);retry.onclick=()=>openRecord(true);
    row.append(button,retry);list.append(row);
  }
}
async function saveExperience(){
  let localOK=true;
  try{localStorage.setItem(LEARNING,JSON.stringify(learning));}catch{localOK=false;}
  if(window.junqiExperience){
    const result=await window.junqiExperience.save(learning).catch(error=>({ok:false,error:error.message}));
    $('#learning-storage').textContent=result.ok?'已自动保存':'保存失败，请备份经验。';
    if(!result.ok)message('经验保存失败：'+result.error,true);
  }else $('#learning-storage').textContent=localOK?'已自动保存':'经验保存失败，请备份经验。';
}
async function initialize(){
  // Restore before asynchronous experience review. Closing during startup must
  // never replace a saved game with the renderer's initial empty state.
  restore();drawRoutes();render();
  try{
    if(window.junqiExperience){
      try{
        const saved=await window.junqiExperience.load();
        acceptSavedLearning(saved);
        if(!saved.profile&&learning.games>0&&!saved.error)await saveExperience();
      }catch(error){$('#learning-storage').textContent='经验文件读取失败：'+error.message;}
    }
    await finishLearning();
  }finally{
    initializing=false;document.body.inert=false;render();
  }
  if(game){message('已恢复上次对局。');if(game.turn==='ai'&&!game.result)startAI();}
}
function stopReplay(){clearInterval(replayTimer);replayTimer=null;}
function clearReplayRows(){
  $('#replay-log').replaceChildren();$('#replay-points').replaceChildren();
  if(replay){replay.logButtons=null;replay.logIndex=null;}
}
function leaveReplay(){if(study.active)return;stopReplay();clearReplayRows();clearBattleEffect($('#board'));replay=null;selected=null;render();message(game?'已回到终局。':'已返回布阵。');}
function replayGuide(){
  if(!replay?.point)return null;
  if(replay.hint)return replay.point.choice;
  return replay.view==='all'?replay.frames[replay.index+1].event:null;
}
function showPoint(point){
  if(!replay||study.active)return;
  stopReplay();clearBattleEffect($('#board'));
  replay.hint=false;replay.point=point;replay.trace=null;
  if(point)replay.index=point.index;
  render();
}
function toggleTrace(i) {
  if(!replay||study.active||replay.view==='all')return;
  const p=replay.frames[replay.index].board[i];
  if(!p||p.side===replay.view||p.id===replay.trace){
    if(replay.trace)showPoint(null);
    return;
  }
  stopReplay();clearBattleEffect($('#board'));clearReplayRows();
  replay.point=null;replay.hint=false;replay.trace=p.id;
  render();
}
function findBattle(direction){
  if(!replay)return -1;
  for(let i=replay.index+direction;i>=0&&i<replay.frames.length;i+=direction){
    if(replay.frames[i].event?.defenderId)return i;
  }
  return -1;
}
function replayAt(index){
  if(!replay||study.active)return;
  replay.point=null;replay.hint=false;
  const previous=replay.index, next=Math.max(0,Math.min(replay.frames.length-1,index));
  const event=replay.frames[next].event;
  const pieces=next===previous+1&&event?captureBattlePieces($('#board'),event.from,event.to):null;
  replay.index=next;
  if(replay.index===replay.frames.length-1)stopReplay();
  clearBattleEffect($('#board'));render();
  if(pieces)playBattleEffect($('#board'),event,pieces);
}
function enterReplay(replayGame=game,level=difficulty){
  if(!replayGame?.result||game&&!game.result)return;
  closeMarkMenu();
  try{
    const frames=buildReplay(replayGame),known=replayKnowledge(frames);
    const review=reviewTurns(replayGame,frames,known);
    stopReplay();clearBattleEffect($('#board'));clearReplayRows();
    replay={game:replayGame,difficulty:level,frames,known,review,index:0,view:'all',point:null,hint:false,trace:null};
    selected=null;reserve=null;pointerDrag=null;
    render();message('方向键逐步查看，空格播放或暂停。');
  }
  catch(error){message('复盘无法打开：'+error.message,true);}
}
function toggleReplayPlay(){
  if(!replay||study.active)return;
  replay.point=null;replay.hint=false;
  if(replayTimer)stopReplay();
  else{if(replay.index===replay.frames.length-1)replay.index=0;replayTimer=setInterval(()=>replayAt(replay.index+1),1000);}
  render();
}

function drawRoutes(){
  const line=(a,b,cls)=>{const [x1,y1]=pos(a),[x2,y2]=pos(b);return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${cls}"/>`;};
  $('#routes').innerHTML=roadEdges.map(([a,b])=>line(a,b,'route-road')).join('')+railEdges.map(([a,b])=>line(a,b,'route-rail')).join('')+railEdges.map(([a,b])=>line(a,b,'route-rail-inner')).join('');
  for(let i=0;i<62;i++){
    const cell=document.createElement('button');cell.className='cell';cell.dataset.index=i;
    const [x,y]=pos(i);cell.style.left=`${x/5}%`;cell.style.top=`${y/6.65}%`;
    cell.addEventListener('click',()=>clickCell(i));
    cell.addEventListener('pointerdown',event=>{
      const allowed=study.active?study.selectable(i):!replay&&(game?.board||setup)[i]?.side==='human'&&!thinking&&!game?.result;
      if(event.button===0&&allowed)pointerDrag={from:i,x:event.clientX,y:event.clientY,active:false};
    });
    cell.addEventListener('contextmenu',event=>{event.preventDefault();if(study.active&&!study.rematch)return;if(!study.active&&!replay&&!game&&setup[i]?.side==='human'){editSetup(()=>{setup[i]=null;});selected=null;render();persist();message('棋子已收回棋盒。');}else openMarkMenu(i,event);});
    $('#stations').append(cell);
  }
}

function render(skipArsenal=false){
  const marked=markingState();
  if(markTarget&&(!marked||marked.result||!marked.board.some(p=>p?.id===markTarget)||publicEnemyIds(marked).has(markTarget)))closeMarkMenu();
  const frame=replay?.frames[replay.index], board=study.state?.board||frame?.board||game?.board||setup;
  const planning=!study.active&&!replay&&!game, choice=study.active?study.selection:selected;
  const concealed=study.rematch?study.state:!study.active&&!replay?game:null;
  const visible=publicEnemyIds(concealed),notes=markingNotes();
  const route=study.active?study.reviewGuide:replayGuide();
  const traced=replay?.trace&&!study.active?board.findIndex(p=>p?.id===replay.trace):-1;
  if(replay&&!study.active&&traced<0)replay.trace=null;
  const last=study.active?study.state.history.at(-1):replay?frame.event:game?.history?.at(-1);
  document.body.dataset.screen=study.active?'study':replay?'replay':game?game.result?'finished':'play':'setup';
  let targets=[];
  if(study.active){if(choice!==null)targets=legalMoves(board,choice);}
  else if(!replay && selected!==null && board[selected]?.side==='human')targets=game?legalMoves(board,selected):Array.from({length:60},(_,i)=>i).filter(i=>canSwap(selected,i));
  if(planning&&reserve)targets=Array.from({length:60},(_,i)=>i).filter(i=>!board[i]&&canPlace(reserve,'human',i));
  const guide=$('#guide');
  guide.replaceChildren();
  if(route||study.active&&study.hint!==null&&choice!==null){
    const points=guideRoute(board,route?.from??choice,route?.to??study.hint).map(i=>pos(i).join(',')).join(' ');
    guide.innerHTML=`<polyline points="${points}"/><polyline points="${points}"/>`;
  }
  for(const cell of document.querySelectorAll('.cell')){
    const i=Number(cell.dataset.index),piece=board[i],placeholder=planning&&i<30&&!isCamp(i);
    cell.className=`cell${isCamp(i)?' camp':''}${isHQ(i)?' hq':''}${isMountain(i)?' mountain':''}${choice===i?' selected':''}${targets.includes(i)?' target':''}${planning&&targets.includes(i)?' placement':''}`;
    if(route?.from===i||i===traced)cell.classList.add('selected');
    if(route?.to===i)cell.classList.add('suggested','target');
    if(!route&&last&&(last.from===i||last.to===i))cell.classList.add('last-move',last.from===i?'origin':'arrival');
    if(study.active&&study.hint===i)cell.classList.add('suggested');
    let text='',hidden=false,enemy=placeholder||piece?.side==='ai';
    if(placeholder){text='暗';hidden=true;}else if(piece){
      hidden=!study.active&&replay?!seenAt(piece,replay.view,replay.index,replay.known):
        !!concealed&&piece.side==='ai'&&!visible.has(piece.id);
      text=hidden?'暗':TYPES[piece.type].name;
    }
    cell.innerHTML=piece||placeholder?`<span class="piece${enemy?' enemy':''}${hidden?' covered':''}"><span>${text}</span></span>`:`<span class="station-name">${isCamp(i)?'行营':isHQ(i)?'本营':isMountain(i)?'山界':''}</span>`;
    const mark=hidden&&piece&&concealed&&notes[piece.id];
    if(mark){const badge=document.createElement('span');badge.className='piece-mark';badge.textContent=TYPES[mark].name+'？';cell.append(badge);}
    cell.setAttribute('aria-label',`${coord(i)} ${piece||placeholder?(enemy?'敌方':'我方')+text:isCamp(i)?'行营':isHQ(i)?'大本营':isMountain(i)?'仅工兵可进入，不能被攻击':'空位'}`);
    if(mark)cell.setAttribute('aria-label',cell.getAttribute('aria-label')+`，我的标记：${TYPES[mark].name}`);
    cell.draggable=false;
    cell.title=`${coord(i)}${isCamp(i)?' · 行营':isHQ(i)?' · 大本营':isMountain(i)?' · 工兵入山受保护':''}`;
    if(replay&&!study.active&&replay.view!=='all'&&piece&&piece.side!==replay.view)
      cell.title+=traced===i?' · 结束追踪':' · 查看这枚棋子的线索';
  }
  $('#setup-panel').classList.toggle('hidden',!planning);
  $('#play-panel').classList.toggle('hidden',!game||!!replay||study.active);
  $('#replay-panel').classList.toggle('hidden',!replay||study.active);
  $('#study-panel').classList.toggle('hidden',!study.active);
  $('#undo-setup').disabled=initializing||restoringExperience||!!game||!!replay||!setupPast.length;
  $('#redo-setup').disabled=initializing||restoringExperience||!!game||!!replay||!setupFuture.length;
  $('#history-btn').disabled=study.active||!!game&&!game.result;$('#history-btn').title=study.active?'先退出练习':game&&!game.result?'本局结束后可查看历史棋谱':'历史棋谱';
  $('#exercises-btn').disabled=study.rematch||!!replay||thinking||!!game&&!game.result&&game.turn!=='human'||restoringExperience;
  $('#exercises-btn').title=study.rematch?'退出再战后可进入残局':replay?'退出复盘后可进入残局':thinking?'电脑走完后可进入残局':'残局挑战';
  $('#learning-count').textContent=`累计 ${learning.games} 局`;
  $('#import-experience').disabled=study.active||restoringExperience||!!game&&!game.result;
  $('#export-experience').disabled=restoringExperience;
  for(const id of ['new-btn','again-btn','replay-again'])$('#'+id).disabled=study.active||restoringExperience;
  $('#enemy-count').textContent=`${planning?25:count(board,'ai')} 枚`;$('#human-count').textContent=`${count(board,'human')} 枚`;
  if(study.active){study.render();return;}
  $('#enemy-name').textContent='电脑';$('#human-name').textContent='我方';
  $('#enemy-sub').textContent=replay?'明棋复盘':!game?'部署保密':game.revealedFlags?.ai?'军旗已公开':'暗子作战';
  $('#human-sub').textContent=replay?'明棋复盘':!game?'布阵中':game.revealedFlags?.human?'军旗已公开':'红方';
  $('#difficulty-caption').textContent=`${names[replay?.difficulty||difficulty]}难度`;
  $('#status-title').classList.toggle('thinking',thinking);
  if(!game){
    $('#phase-label').textContent='布阵';$('#status-title').textContent='请排兵布阵';$('#status-help').textContent=reserve?`已选${TYPES[reserve].name}，点击高亮位置部署。`:selected!==null?'已选棋子，点击高亮位置移动或换位。':'点选两子或拖动换位，右键收回。';$('#turn-number').textContent='尚未开战';
    $('#difficulty-help').textContent=descriptions[difficulty];
    document.querySelectorAll('[data-level]').forEach(button=>{button.classList.toggle('active',button.dataset.level===difficulty);button.setAttribute('aria-pressed',String(button.dataset.level===difficulty));});
    if(!skipArsenal)renderArsenal();
    const deployed=count(setup,'human');
    $('#placed-count').textContent=`已部署 ${deployed} / 25`;
    $('#deployment-meter').style.width=deployed*4+'%';
    $('#mirror-btn').disabled=$('#clear-btn').disabled=deployed===0;
    $('#openings').classList.toggle('hidden',deployed!==25);
    $('#arsenal-title').textContent=deployed===25?'参考阵型':'我的棋盒';
    $('#setup-help').innerHTML=deployed===25
      ?'<span class="legend-key leader">师长及以上</span><span class="legend-key flag">军旗</span><span class="legend-key mine">地雷</span>'
      :'点选或拖动棋盒中的棋子上阵。';
    $('#start-btn').disabled=restoringExperience||validateLayout(setup,'human').length>0;
    $('#load-layout').disabled=initializing||restoringExperience;
  }else{
    $('#phase-label').textContent=game.result?'战局结束':game.turn==='ai'?'对手回合':'战斗阶段';
    const reasons={flag:'军旗被夺，战局结束。','no-moves':'已没有合法可走的棋子。',quiet:'连续 100 步没有吃子，判为和棋。',repetition:'同一局面出现三次，判为和棋。',resign:game.result?.winner==='human'?'电脑认输，本局结束。':'你已认输，本局结束。'};
    $('#status-title').textContent=game.result?(game.result.winner==='human'?'你赢了':game.result.winner==='ai'?'电脑获胜':'双方和棋'):(thinking?'电脑思考中':game.turn==='ai'?'电脑等待行棋':'轮到你行棋');
    $('#status-help').textContent=game.result?(reasons[game.result.reason]||'本局已结束。'):(thinking?'请稍候。':game.turn==='ai'?'等待电脑行棋。':'选中我方棋子，再点击高亮位置行棋。右键暗子可标记。');
    $('#turn-number').textContent=`第 ${Math.floor(game.ply/2)+1} 回合 · ${game.ply} 步`;
    $('#resign-btn').classList.toggle('hidden',!!game.result);$('#replay-btn').classList.toggle('hidden',!game.result);$('#finished-actions').classList.toggle('hidden',!game.result);$('#again-btn').classList.toggle('hidden',!game.result);
    if(!replay)renderLog();
  }
  if(replay){
    const {view,known,point,review}=replay;
    const open=view==='all',moves=review[view];
    if(!open) {
      $('#enemy-sub').textContent=view==='ai'?'本方棋子':frame.revealedFlags.ai?'军旗已公开':'暗子作战';
      $('#human-sub').textContent=view==='human'?'本方棋子':frame.revealedFlags.human?'军旗已公开':'暗子作战';
    }
    $('#phase-label').textContent=open?'明棋复盘':view==='human'?'我方视角':'电脑视角';
    $('#status-title').textContent=point?'第 '+(point.index+1)+' 步前':replay.index===0?'查看初始布阵':`第 ${replay.index} 步`;
    const describe=item=>moveAt(item,replay.game.initial,coord,view,known);
    const original=point&&open?replay.frames[point.index+1].event:null;
    $('#status-help').textContent=point ? replay.hint ? point.choice.why :
      original ? describe(replay.frames[point.index+1]) :
      (point.side==='human'?'轮到我方。':'轮到电脑。')+(point.choice.from===null?point.choice.why:'可以先想一想，再看提示。') :
      describe(frame);
    $('#turn-number').textContent=`${replay.index} / ${replay.frames.length-1} 步`;
    for(const b of document.querySelectorAll('#replay-view button'))b.setAttribute('aria-pressed',String(b.dataset.view===view));
    const special=!!point || traced>=0;
    $('#replay-keys').setAttribute('aria-pressed',String(special));
    $('#replay-keys').textContent=special?'回到棋谱':'关键手';
    $('#replay-keys').disabled=!special&&!moves.length;
    $('#replay-keys').title=special?'显示全部已知记录':moves.length?'跳到关键一步之前':'这个视角下没有可提示的局面';
    $('#replay-log').classList.toggle('hidden',special);
    $('#replay-points').classList.toggle('hidden',!special);
    $('#replay-step').textContent=`第 ${replay.index} / ${replay.frames.length-1} 步`;
    $('#replay-range').max=replay.frames.length-1;$('#replay-range').value=replay.index;
    $('#replay-first').disabled=$('#replay-prev').disabled=replay.index===0;
    $('#replay-next').disabled=$('#replay-last').disabled=replay.index===replay.frames.length-1;
    $('#replay-play').textContent=replayTimer?'暂停':'播放';$('#replay-play').disabled=replay.frames.length<2;
    $('#prev-battle').disabled=findBattle(-1)<0;$('#next-battle').disabled=findBattle(1)<0;
    $('#variation-start').disabled=replay.index===replay.frames.length-1&&replay.game.result.reason!=='resign';
    $('#variation-start').title=$('#variation-start').disabled?'已到终局，请先回退一步':'从当前局面执红方，电脑按新走法应战';
    if(traced>=0){
      const trace=pieceEvidence(evidenceAt(replay.game,replay.frames,replay.index,view),traced);
      $('#status-title').textContent=coord(traced)+' · 棋子线索';
      $('#status-help').textContent='从 '+coord(trace.origin)+' 出发，移动 '+trace.events.filter(e=>e.attackerId===replay.trace).length+' 次，交战 '+trace.battles+' 次。';
      traceList($('#replay-points'),trace,{describe:i=>describe(replay.frames[i]),coord,jump:i=>{
        stopReplay();replayAt(i);
        $('#replay-points [data-ply="'+i+'"]')?.focus();
      }});
    }else if(!point){
      $('#replay-points').replaceChildren();
      renderReplayLog();
    } else {
      pointsList($('#replay-points'),moves,{index:replay.index,board,coord,original,showHint:replay.hint,
        choose:p=>{showPoint(p);$('#replay-points .current .point-link')?.focus({preventScroll:true});},
        toggle:()=>{replay.hint=!replay.hint;render();$('#replay-points .point-toggle')?.focus({preventScroll:true});}});
    }
  }
  if(initializing){$('#status-title').textContent='正在载入';$('#status-help').textContent='请稍候。';}
}

function renderReplayLog(){
  const log=$('#replay-log');
  const size=replay.view==='all'?replay.frames.length:replay.index+1;
  const focused=log.contains(document.activeElement);
  if(!replay.logButtons){log.replaceChildren();replay.logButtons=[];}
  while(replay.logButtons.length>size)replay.logButtons.pop().parentElement.remove();
  while(replay.logButtons.length<size){
      const index=replay.logButtons.length,item=replay.frames[index];
      const li=document.createElement('li'),button=document.createElement('button');
      button.textContent=`${String(index).padStart(2,'0')}  ${moveAt(item,replay.game.initial,coord,replay.view,replay.known)}`;
      button.className='replay-event';button.onclick=()=>{stopReplay();replayAt(index);};
      li.append(button);log.append(li);replay.logButtons.push(button);
  }
  // Playback controls can render without changing position. Leave the player's
  // scroll and focus alone in that case, and retain the row nodes across steps.
  if(replay.logIndex===replay.index)return;
  const previous=replay.logButtons[replay.logIndex],current=replay.logButtons[replay.index];
  previous?.classList.remove('current');previous?.removeAttribute('aria-current');
  current.classList.add('current');current.setAttribute('aria-current','step');
  replay.logIndex=replay.index;
  if(focused)current.focus({preventScroll:true});
  const row=current.getBoundingClientRect(),bounds=log.getBoundingClientRect();
  log.scrollTop+=row.top-bounds.top-(log.clientHeight-row.height)/2;
}

function renderArsenal(){
  $('#arsenal').innerHTML='';
  for(const [type,meta] of Object.entries(TYPES)){
    const left=meta.count-setup.filter(p=>p?.type===type).length;
    const button=document.createElement('button');button.className=`reserve-piece${left===0?' depleted':''}${reserve===type?' active':''}`;button.innerHTML=`${meta.name}<b>${left}</b>`;button.setAttribute('aria-label',`${meta.name}，剩余${left}枚`);button.disabled=left===0;button.draggable=false;
    button.addEventListener('pointerdown',event=>{if(event.button===0&&left>0)pointerDrag={type,x:event.clientX,y:event.clientY,active:false};});
    button.addEventListener('click',()=>{reserve=reserve===type?null:type;selected=null;render();message(reserve?`选择高亮位置放置${meta.name}。`:'已取消选择。');});
    $('#arsenal').append(button);
  }
}

function canSwap(a,b){if(a===b||!setup[a]||b<30)return false;return canPlace(setup[a].type,'human',b)&&(!setup[b]||canPlace(setup[b].type,'human',a));}
function restriction(type){return type==='flag'?'军旗只能放在大本营。':type==='mine'?'地雷只能放在我方最后两排。':type==='bomb'?'炸弹不能放在最前排；行营内不能布子。':'只能部署在我方空兵站或大本营，行营内不能布子。';}
function clickCell(i){
  if(study.active){study.click(i);return;}
  if(replay){toggleTrace(i);return;}
  if(initializing||replay||restoringExperience)return;
  if(!game){
    if(isMountain(i)){message('山界不能用于布阵。开战后，工兵可从周围前线铁路站进入。');return;}
    if(i<30){message('这里是对手阵地，布阵时不可查看或放置棋子。',true);return;}
    if(reserve){
      if(setup[i]){message('这个位置已有棋子，请选空位或先收回原棋子。',true);return;}
      if(!canPlace(reserve,'human',i)){message(restriction(reserve),true);return;}
      const type=reserve;editSetup(()=>{setup[i]={id:crypto.randomUUID(),side:'human',type,origin:i,moved:false};});
      if(setup.filter(p=>p?.type===type).length>=TYPES[type].count)reserve=null;
      render();persist();message(`已放置${TYPES[type].name}。`);return;
    }
    if(selected===i){selected=null;render();return;}
    if(selected!==null){
      if(canSwap(selected,i)){editSetup(()=>{const other=setup[i];setup[i]=setup[selected];setup[selected]=other;setup[i].origin=i;if(other)other.origin=selected;});selected=null;render();persist();message('阵型已调整。');return;}
      message(restriction(setup[selected].type),true);if(setup[i])selected=i;render();return;
    }
    if(setup[i]){selected=i;render();message('点击高亮位置换位或移动；右键可把棋子收回棋盒。');}else message('先从右侧棋盒选择棋子，再点击位置。');
    return;
  }
  if(game.result){message('本局已结束，可复盘或再来一局。');return;}
  if(thinking||game.turn!=='human'){message('请等待电脑完成行棋。');return;}
  const p=game.board[i];
  if(p?.side==='human'){
    selected=selected===i?null:i;render();
    if(selected!==null&&legalMoves(game.board,i).length===0)message(p.type==='mine'||p.type==='flag'?'地雷和军旗不能移动。':isHQ(i)?'进入大本营的棋子不能再移动。':'这枚棋子暂时没有可走的位置。',true);
    else message('点击高亮位置行棋。');return;
  }
  if(selected===null){message('请先选择我方棋子。');return;}
  if(!legalMoves(game.board,selected).includes(i)){message((isCamp(i)||isMountain(i))&&p?'行营和山界内的棋子不能被攻击。':isMountain(i)?'只有工兵能从周围前线铁路站进入空山界。':'这个位置不能到达，请选择高亮位置。',true);return;}
  commitMove(selected,i);if(!game.result)startAI();
}

function eventText(event,knownEngineers,state=game){
  knownEngineers??=revealedEngineerIds({history:state.history.filter(item=>item.ply<=event.ply)});
  const own=(state.initial||[]).find(p=>p?.id===(event.side==='human'?event.attackerId:event.defenderId));
  const ownName=own?TYPES[own.type].name:'棋子';
  const enemyAttacker=knownEngineers.has(event.attackerId)?'电脑工兵':'电脑暗子';
  const reveal=event.engineerTurn||event.mountainMove?'；工兵明置':'';
  if(event.result==='move')return `${event.side==='human'?'我方 '+ownName:enemyAttacker} ${coord(event.from)} → ${coord(event.to)}${reveal}`;
  let text;
  if(event.result==='both')text=`${coord(event.to)} 交战，双方同归于尽（我方${ownName}）`;
  else if(event.side==='human')text=event.result==='win'?`我方${ownName}攻克 ${coord(event.to)}，敌子被吃`:`我方${ownName}进攻 ${coord(event.to)} 后阵亡`;
  else text=event.result==='win'?`敌方进攻 ${coord(event.to)}，我方${ownName}阵亡`:`敌方进攻 ${coord(event.to)}，被我方${ownName}击退`;
  if(event.flagRevealed?.length)text+='；'+event.flagRevealed.map(f=>`${f.side==='human'?'我方':'敌方'}司令阵亡，军旗亮出`).join('；');
  if(event.capturedFlagSide)text+=`；${event.capturedFlagSide==='human'?'我方':'敌方'}军旗被夺`;
  return text+reveal;
}
function renderLog(){
  const log=$('#battle-log'),signature=`${game.gameId||game.startedAt}:${game.ply}:${game.result?.reason}:${game.result?.winner}:${battlesOnly}`;
  if(log.dataset.signature===signature)return;
  const follow=log.dataset.gameId!==game.gameId||log.dataset.filtered!==String(battlesOnly)||log.scrollHeight-log.clientHeight-log.scrollTop<32,previousTop=log.scrollTop;
  log.dataset.filtered=String(battlesOnly);
  $('#log-battles').setAttribute('aria-pressed',String(battlesOnly));
  log.innerHTML='';log.dataset.signature=signature;log.dataset.gameId=game.gameId;
  if(!game.history.length){const li=document.createElement('li');li.textContent=game.firstTurn==='ai'?'战局已开启，本局电脑先手。':'战局已开启，本局你先手。';log.append(li);}
  const events=battlesOnly?game.history.filter(e=>e.defenderId):game.history;
  if(game.history.length&&!events.length){const li=document.createElement('li');li.textContent='双方尚未交战。';log.append(li);}
  const knownEngineers=new Set();
  for(const event of game.history){
    if(event.engineerTurn||event.mountainMove)knownEngineers.add(event.attackerId);
    if(battlesOnly&&!event.defenderId)continue;
    const li=document.createElement('li');li.dataset.side=event.side;
    if(event.defenderId)li.className='fought';
    const number=document.createElement('span');number.className='step';number.textContent=String(event.ply).padStart(2,'0');
    const text=document.createElement('span');text.textContent=eventText(event,knownEngineers);li.append(number,text);log.append(li);
  }
  if(game.result?.reason==='resign'){const li=document.createElement('li');li.textContent=game.result.winner==='human'?'电脑认输，你赢了。':'我方认输，本局结束。';log.append(li);}
  log.scrollTop=follow?log.scrollHeight:previousTop;
  updateLogFollow();
}
function updateLogFollow(){const log=$('#battle-log');$('#log-latest').classList.toggle('hidden',log.scrollHeight-log.clientHeight-log.scrollTop<32);}
function commitMove(from,to){
  closeMarkMenu();
  try{const pieces=captureBattlePieces($('#board'),from,to);game=applyMove(game,from,to);selected=null;reserve=null;finishLearning();persist();render();const event=game.history.at(-1);playBattleEffect($('#board'),event,pieces);message(eventText(event));}catch(error){message(`无法行棋：${error.message}`,true);}
}
function cancelAI(){requestId++;thinking=false;if(worker){worker.terminate();worker=null;}}
function finishByResignation(side){
  if(study.active||!game||game.result)return;
  cancelAI();closeMarkMenu();selected=null;reserve=null;pointerDrag=null;
  game={...game,result:{winner:side==='ai'?'human':'ai',reason:'resign'}};
  finishLearning();persist();render();message(side==='ai'?'电脑认输，你赢了。':'本局已结束。');
}
async function startAI(){
  // Use the last game's confirmed aggregate experience even when a new game
  // is started immediately after its final move.
  await finalization;
  if(initializing||study.active||!game||game.result||game.turn!=='ai'||thinking)return;
  thinking=true;selected=null;render();const ticket=++requestId;
  // The worker receives only the redacted observation. Never send game or setup.
  const observation=makeObservation(game,'ai');
  const started=performance.now();
  try{
    if(!worker)worker=new Worker(new URL('./ai-worker.js',import.meta.url),{type:'module'});
    const response=await new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>reject(new Error('电脑推演超时')),25000);
      worker.onmessage=event=>{if(event.data.requestId!==ticket)return;clearTimeout(timer);if(event.data.error)reject(new Error(event.data.error));else resolve(event.data);};
      worker.onerror=event=>{clearTimeout(timer);reject(new Error(event.message||'电脑引擎未能启动'));};
      worker.postMessage({observation,difficulty,learningProfile:sanitizeProfile(learning),context:sanitizeAIContext(game.aiContext),requestId:ticket});
    });
    await new Promise(resolve=>setTimeout(resolve,Math.max(0,650-(performance.now()-started))));
    if(ticket!==requestId||!game||game.result)return;
    if(response.resignation?.resign===true){finishByResignation('ai');return;}
    const move=response.move;if(!move||!Number.isInteger(move.from)||!legalMoves(game.board,move.from).includes(move.to)||game.board[move.from]?.side!=='ai')throw new Error('电脑返回了无效走法');
    game.aiDecisions ||= [];
    game.aiDecisions.push({ply:game.ply+1,from:move.from,to:move.to,info:{learningFeatures:move.info?.learningFeatures,actionClass:move.info?.actionClass,diagnostics:decisionDiagnostics(move.info)}});
    thinking=false;commitMove(move.from,move.to);render();
  }catch(error){
    if(ticket!==requestId)return;cancelAI();render();message(`电脑推演中断：${error.message}。点击这里重试。`,true);$('#message').onclick=()=>{$('#message').onclick=null;startAI();};
  }
}
function begin(){
  if(initializing||restoringExperience||game||replay||study.active)return;
  const errors=validateLayout(setup,'human');
  if(errors.length){message(errors[0],true);return;}
  const firstTurn=drawFirstTurn();
  cancelAI();closeMarkMenu();pieceMarks=Object.create(null);
  game=createGame(setup,createAILayout(difficulty),{engineerMountains:true,firstTurn});
  setupPast.length=0;setupFuture.length=0;
  game.gameId=crypto.randomUUID();game.startedAt=new Date().toISOString();
  game.aiContext=createAIContext(crypto.getRandomValues(new Uint32Array(1))[0]);game.aiDecisions=[];
  selected=null;reserve=null;render();persist();
  message(firstTurn==='ai'?'本局电脑先手。':'本局你先手。');
  if(game.turn==='ai')startAI();
}
async function reset(){
  if(initializing||restoringExperience||study.active)return;
  battlesOnly=false;
  const previousGame=game;
  if(previousGame?.result&&window.junqiArchive){
    const saved=await archiveFinishedGame(previousGame,difficulty);
    if(game!==previousGame||initializing||restoringExperience||study.active)return;
    if(!saved?.ok){message('请先保存这局棋谱，再开始新局。',true);return;}
  }
  cancelAI();closeMarkMenu();pieceMarks=Object.create(null);stopReplay();clearBattleEffect($('#board'));replay=null;game=null;selected=null;reserve=null;archiveFailure=null;render();persist();message('已返回布阵。可沿用刚才的阵型，或重新部署。');
}
function confirmAction(title,text,action){$('#confirm-title').textContent=title;$('#confirm-text').textContent=text;$('#confirm-dialog').showModal();$('#confirm-ok').onclick=()=>{$('#confirm-dialog').close();action();};}
$('#confirm-cancel').onclick=()=>$('#confirm-dialog').close();
$('#rules-btn').onclick=()=>{if(replay){stopReplay();render();}$('#rules-dialog').showModal();};$('#settings-btn').onclick=()=>{if(replay){stopReplay();render();}$('#settings-dialog').showModal();};document.querySelectorAll('[data-close]').forEach(button=>button.onclick=()=>button.dataset.close==='history-dialog'?closeHistory():document.getElementById(button.dataset.close).close());
$('#history-btn').onclick=openHistory;
$('#new-btn').onclick=()=>game&&!game.result?confirmAction('开始新对局','当前对局将结束，返回布阵。',reset):reset();
$('#random-btn').onclick=()=>{editSetup(()=>{setup=randomLayout('human');});selected=null;reserve=null;render();persist();message('已生成合法阵型，可以继续拖动调整。');};
$('#mirror-btn').onclick=()=>{
  if(initializing||restoringExperience||game||replay||study.active)return;
  editSetup(()=>{setup=mirrorLayout(setup);});
  selected=reserve=null;render();persist();message('左右两翼已对调，可撤销。');
};
$('#clear-btn').onclick=()=>{editSetup(()=>{setup=Array(60).fill(null);});selected=null;reserve=null;render();persist();message('棋盘已清空。先选棋盒中的棋子，再选择位置部署。');};
$('#undo-setup').onclick=()=>travelSetup();$('#redo-setup').onclick=()=>travelSetup(true);
function layoutNotice(text,error=false){$('#layout-notice').textContent=text;$('#layout-notice').classList.toggle('error',error);}
function nextLayoutName(){let i=1;while(layoutLibrary?.items.some(item=>item.name===`阵型 ${i}`))i++;return `阵型 ${i}`;}
function renderLayoutLibrary(){
  const items=layoutLibrary?.items||[], chosen=items.find(item=>item.id===selectedLayout), list=$('#layout-list');list.replaceChildren();
  $('#layout-count').textContent=`${items.length} / 20 套`;
  $('#layout-empty').classList.toggle('hidden',items.length>0);
  for(const item of items){
    const button=document.createElement('button');button.type='button';button.className='layout-entry';button.dataset.layoutId=item.id;
    button.textContent=item.name;button.setAttribute('aria-pressed',String(item.id===selectedLayout));
    button.onclick=()=>{selectedLayout=item.id;$('#layout-name').value=item.name;renderLayoutLibrary();layoutNotice('预览选中的阵型，载入后可撤销。');list.querySelector('[aria-pressed="true"]')?.focus();};list.append(button);
  }
  $('#layout-preview-title').textContent=chosen?chosen.name:'当前布阵';
  const preview=$('#layout-preview');preview.replaceChildren();
  const board=chosen?.board||setup;
  for(let i=30;i<60;i++){
    const tile=document.createElement('span');tile.className='layout-preview-cell'+(board[i]?' occupied':isCamp(i)?' camp':'');
    tile.textContent=board[i]?TYPES[board[i].type].name:isCamp(i)?'行营':isHQ(i)?'本营':'';
    tile.title=`${coord(i)}${tile.textContent?' · '+tile.textContent:''}`;preview.append(tile);
  }
  const valid=validateLayout(setup,'human').length===0;
  $('#layout-add').disabled=!layoutLibrary||!valid||items.length>=20;
  $('#layout-update').disabled=!layoutLibrary||!chosen||!valid;
  $('#layout-load').disabled=!chosen;$('#layout-delete').disabled=!chosen;
  $('#layout-save-help').textContent=valid?'保存的是棋盘上当前布阵。':'先完成合法的 25 枚棋子布阵，才能保存或更新。';
}
function openLayoutLibrary(mode){
  if(initializing||restoringExperience||game||replay)return;
  cancelPointerDrag();selected=null;reserve=null;render();layoutLibrary=null;selectedLayout=null;
  try{layoutLibrary=readLayoutLibrary(localStorage);layoutNotice('');}
  catch(error){layoutNotice(error.message,true);}
  if(mode==='load')selectedLayout=layoutLibrary?.items[0]?.id||null;
  $('#layout-name').value=layoutLibrary?.items.find(item=>item.id===selectedLayout)?.name||nextLayoutName();
  renderLayoutLibrary();$('#layout-dialog').showModal();
  if(mode==='save'){$('#layout-name').focus();$('#layout-name').select();}
  else ($('#layout-list button')||$('#layout-name')).focus();
}
function changeSavedLayout(type){
  if(!layoutLibrary||game||replay)return;
  try{
    layoutLibrary=changeLayoutLibrary(localStorage,layoutLibrary,{type,id:selectedLayout,name:$('#layout-name').value,board:setup});
    if(type==='add')selectedLayout=layoutLibrary.items.at(-1).id;
    if(type==='remove')selectedLayout=layoutLibrary.items[0]?.id||null;
    $('#layout-name').value=layoutLibrary.items.find(item=>item.id===selectedLayout)?.name||nextLayoutName();
    renderLayoutLibrary();layoutNotice(type==='remove'?'已删除选中阵型。':type==='update'?'已用当前布阵更新。':'阵型已保存。');
  }catch(error){layoutNotice(error.message,true);}
}
$('#save-layout').onclick=()=>openLayoutLibrary('save');
$('#load-layout').onclick=()=>openLayoutLibrary('load');
$('#layout-save-form').onsubmit=event=>{event.preventDefault();if(!$('#layout-add').disabled)changeSavedLayout('add');};
$('#layout-update').onclick=()=>changeSavedLayout('update');
$('#layout-delete').onclick=()=>{
  const item=layoutLibrary?.items.find(item=>item.id===selectedLayout);if(!item)return;
  confirmAction('删除阵型',`删除“${item.name}”？棋盘上当前布阵不受影响。`,()=>changeSavedLayout('remove'));
};
$('#layout-load').onclick=()=>{
  const item=layoutLibrary?.items.find(item=>item.id===selectedLayout);if(!item||game||replay)return;
  editSetup(()=>{setup=copyLayout(item.board);});selected=null;reserve=null;
  $('#layout-dialog').close();render();persist();message(`已载入“${item.name}”，可撤销此操作。`);
};
document.querySelectorAll('[data-level]').forEach(button=>button.onclick=()=>{if(game)return;difficulty=button.dataset.level;render();persist();});
$('#start-btn').onclick=begin;$('#again-btn').onclick=reset;
$('#rematch-btn').onclick=()=>{if(!replay&&game?.result)study.startRematch(game,difficulty);};
$('#replay-btn').onclick=()=>enterReplay();$('#replay-exit').onclick=leaveReplay;$('#replay-again').onclick=reset;
$('#replay-first').onclick=()=>{stopReplay();replayAt(0);};$('#replay-prev').onclick=()=>{stopReplay();replayAt(replay.index-1);};
$('#replay-next').onclick=()=>{stopReplay();replayAt(replay.index+1);};$('#replay-last').onclick=()=>{stopReplay();replayAt(replay.frames.length-1);};
$('#replay-play').onclick=toggleReplayPlay;$('#replay-range').oninput=event=>{stopReplay();replayAt(Number(event.target.value));};
for(const b of document.querySelectorAll('#replay-view button'))b.onclick=()=>{
  if(!replay||study.active||replay.view===b.dataset.view)return;
  clearReplayRows();replay.view=b.dataset.view;showPoint(null);
  message(replay.view==='all'?'显示双方棋子，可查看全部棋谱。':'点击暗子，查看当时的身份线索。');
};
$('#replay-keys').onclick=()=>{
  if(!replay||study.active)return;
  const next=replay.point||replay.trace?null:closestPoint(replay.review[replay.view],replay.index);
  clearReplayRows();showPoint(next);
};
for(const [id,direction] of [['prev-battle',-1],['next-battle',1]])$('#'+id).onclick=()=>{
  const index=findBattle(direction);
  if(index>=0){stopReplay();replayAt(index);}
};
$('#log-battles').onclick=()=>{if(game&&!replay&&!study.active){battlesOnly=!battlesOnly;renderLog();}};
$('#resign-btn').onclick=()=>confirmAction('确认认输','认输后本局结束，电脑获胜。',()=>finishByResignation('human'));
window.addEventListener('keydown',event=>{
  if(study.active&&markTarget&&event.key==='Escape'){event.preventDefault();closeMarkMenu(true);return;}
  if(study.active){
    if(!event.defaultPrevented&&!document.querySelector('dialog[open]')&&!event.altKey&&!event.metaKey){
      if(event.key==='Escape')cancelPointerDrag();
      study.key(event);
    }
    return;
  }
  if(!event.defaultPrevented&&(event.ctrlKey||event.metaKey)&&!event.altKey&&!game&&!replay&&!document.querySelector('dialog[open]')){
    const target=event.target,key=event.key.toLowerCase();
    if(!target.closest?.('input,select,textarea')&&!target.isContentEditable&&(key==='z'||key==='y')){
      event.preventDefault();travelSetup(key==='y'||event.shiftKey);return;
    }
  }
  if(event.defaultPrevented||event.ctrlKey||event.altKey||event.metaKey)return;
  if(markTarget&&event.key==='Escape'){event.preventDefault();closeMarkMenu(true);return;}
  if(replay&&!document.querySelector('dialog[open]')){
    const target=event.target;
    // Native sliders and text inputs own their keys; focused buttons and links
    // own Space so keyboard users can activate the same controls as the mouse.
    if(target.closest?.('input,select,textarea')||target.isContentEditable||event.key===' '&&target.closest?.('button,a[href]'))return;
    if(['ArrowLeft','ArrowRight',' '].includes(event.key)){
      event.preventDefault();
      if(event.key===' ')toggleReplayPlay();
      else{stopReplay();replayAt(replay.index+(event.key==='ArrowLeft'?-1:1));}
      return;
    }
  }
  if(event.key==='Escape'){cancelPointerDrag();selected=null;reserve=null;render();}
});
function cancelPointerDrag(){
  if(!pointerDrag)return false;
  pointerDrag=null;canceledPointer=true;selected=null;reserve=null;study.select(null);return true;
}
document.addEventListener('pointerdown',()=>{canceledPointer=false;suppressClick=false;},true);
document.addEventListener('pointermove',event=>{
  if(!pointerDrag||pointerDrag.active||Math.hypot(event.clientX-pointerDrag.x,event.clientY-pointerDrag.y)<7)return;
  if(study.active){pointerDrag.active=true;study.select(pointerDrag.from);render(true);return;}
  pointerDrag.active=true;selected=pointerDrag.type?null:pointerDrag.from;reserve=pointerDrag.type||null;render(true);
});
document.addEventListener('pointerup',event=>{
  const drag=pointerDrag,canceled=canceledPointer;pointerDrag=null;canceledPointer=false;if(!canceled&&!drag?.active)return;
  suppressClick=true;setTimeout(()=>{suppressClick=false;},80);
  if(canceled)return;
  const target=document.elementFromPoint(event.clientX,event.clientY)?.closest('.cell');
  if(target)clickCell(Number(target.dataset.index));else render();
});
document.addEventListener('pointercancel',()=>{if(cancelPointerDrag())render();});
document.addEventListener('click',event=>{if(suppressClick){event.preventDefault();event.stopImmediatePropagation();}},true);
$('#export-experience').onclick=async()=>{
  await finalization;
  if(!window.junqiExperience){message('经验备份请在桌面软件中使用。');return;}
  const result=await window.junqiExperience.export(learning).catch(error=>({error:error.message}));
  if(result.error)message('备份失败：'+result.error,true);else if(!result.cancelled)message('经验备份已保存。');
};
$('#import-experience').onclick=async()=>{
  if(study.active||restoringExperience||game&&!game.result)return;
  if(!window.junqiExperience){message('恢复经验请在桌面软件中使用。');return;}
  const result=await window.junqiExperience.import().catch(error=>({error:error.message}));
  if(result.error){message('读取备份失败：'+result.error,true);return;}
  if(result.cancelled||!result.profile)return;
  const imported=sanitizeProfile(result.profile);
  $('#settings-dialog').close();
  confirmAction('恢复经验备份',`将当前 ${learning.games} 局经验替换为备份中的 ${imported.games} 局。建议先备份当前经验。`,()=>{
    if(restoringExperience||game&&!game.result)return;
    restoringExperience=true;
    learningGeneration++;
    const previous=finalization;
    render();
    finalization=(async()=>{
      try{
        await previous;
        if(window.junqiExperience.restore){
          const restored=await window.junqiExperience.restore(imported);
          if(!restored.ok)throw new Error(restored.error);
          acceptSavedLearning(restored);
        }else{learning=imported;await saveExperience();}
        if(game?.result){game.skipRestoredExperience=true;persist();}
        message('已恢复电脑经验。');
      }catch(error){message('恢复经验失败：'+error.message,true);}
      finally{restoringExperience=false;render();}
    })();
  });
};
window.addEventListener('beforeunload',event=>{
  if(initializing)return;
  if(!persist()&&sessionSnapshot()!==lastSavedSession){event.preventDefault();event.returnValue=false;}
});
$('#battle-log').addEventListener('scroll',updateLogFollow);
$('#log-latest').onclick=()=>{const log=$('#battle-log');log.scrollTop=log.scrollHeight;updateLogFollow();};
window.junqiApp?.version().then(version=>{if(version)$('#app-version').textContent=`军棋 · 暗战 ${version}`;}).catch(()=>{});
initialize();
installLandscape($('#mountain-scene'), $('#scene-motion'));
