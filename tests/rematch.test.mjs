import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createGame,applyMove,makeObservation,legalMoves} from '../dist/engine.js';
import {extendVariation} from '../dist/study.js';
import {rematchAt,rematchOpponent,rematchPoints,rematchRequest,undoRound,validReply} from '../dist/rematch.js';
import {landscapeRect} from '../dist/mountain-scene.js';

const original=JSON.parse(readFileSync(new URL('fixtures/ai-resignation-game.json',import.meta.url))).game;
const complete={...original,result:{reason:'resign',winner:'human'}};
const start=firstTurn=>createGame(...['human','ai'].map(side=>original.initial.slice(0,60).map(p=>p?.side===side?p:null)),{...original.rules,firstTurn});
const makeMove=state=>{
  const from=state.board.findIndex((p,i)=>p?.side===state.turn&&legalMoves(state.board,i).length);
  return {from,to:legalMoves(state.board,from)[0]};
};
const take=(line,move=makeMove(line.state))=>extendVariation(line,move.from,move.to);
const labels=o=>o.board.filter(p=>p?.side==='human'&&p.type).map(p=>p.type);

test('blind picker excludes played-out positions and maps consecutive clashes to actionable turns',()=>{
  assert.throws(()=>rematchPoints(original),/完成/);
  assert.throws(()=>rematchAt(original,2,'hell'),/对局结束/);
  const g={result:{reason:'flag'},history:[{side:'human',defenderId:'a'},{side:'ai',defenderId:'b'},
    {side:'human'}, {side:'ai',defenderId:'c'}, {side:'human',defenderId:'flag',capturedFlagSide:'ai'}]};
  assert.deepEqual(rematchPoints(g),{limit:4,fights:[0,2,4],choice:2});
  assert.deepEqual(rematchPoints({...g,result:{reason:'resign'},history:[]}),{limit:0,fights:[],choice:0});
  assert.equal(rematchPoints(complete).limit,original.history.length);
});

test('an AI opening uses the original rules and a redacted prefix without saved experience, marks, or the original reply',()=>{
  const game={...start('ai'),result:{reason:'resign',winner:'ai'},aiDecisions:[{note:'secret'}],aiContext:{style:'secret'},marks:{secret:true}};
  const line=rematchAt(game,0,'hell');
  const request=rematchRequest(line,13,41);
  assert.deepEqual(request.observation,makeObservation(start('ai'),'ai'));
  assert.equal(request.difficulty,'hell');
  assert.equal(request.learningProfile,null);
  assert.deepEqual(Object.keys(request).sort(),['context','difficulty','learningProfile','observation','requestId']);
  assert.deepEqual(labels(request.observation),[]);
  assert.ok(!JSON.stringify(request).includes('secret'));
  assert.equal(request.observation.firstTurn,'ai');
  const reply=makeMove(line.state);
  assert.ok(validReply(line.state,reply));
  assert.ok(!validReply(line.state,{from:30,to:25}));
  const one=take(line,reply);
  assert.equal(undoRound(one),one);
  assert.throws(()=>rematchRequest(one,1,3),/回合/);
  const two=take(one),three=take(two);
  assert.deepEqual(undoRound(two),one);
  assert.deepEqual(undoRound(three),one);
  assert.equal(game.history.length,0);
});

test('differing future records and unrevealed enemy layouts are indistinguishable at the Worker boundary',()=>{
  const game=structuredClone(complete),other=structuredClone(complete);
  const [a,b]=[30,31];
  assert.notEqual(other.initial[a].type,other.initial[b].type);
  [other.initial[a].type,other.initial[b].type]=[other.initial[b].type,other.initial[a].type];
  for(const g of [game,other])g.firstTurn='ai';
  other.history=[];other.aiContext={seed:1337};other.revealedFlags.human=true;
  const input=g=>rematchRequest(rematchAt(g,0,'professional'),1,7);
  assert.deepEqual(input(game),input(other));
  const prefix=rematchAt(complete,5,'hell');
  const req=rematchRequest(prefix,2,20);
  assert.equal(req.observation.history.length,5);
  assert.deepEqual(labels(req.observation),['engineer']);
  assert.equal(req.observation.revealedFlags.ai,false);
  assert.equal(prefix.state.board[61].type,'engineer');
  assert.equal(rematchAt(complete,90,'hell').state.revealedFlags.ai,false);
  assert.equal(rematchAt(complete,91,'hell').state.revealedFlags.ai,true);
});

test('undo drops the original response and its quiet count, repetition, and knowledge',()=>{
  const before=JSON.stringify(complete);
  for(const n of [0,4,42,90,112,114,134,146]){
    const line=rematchAt(complete,n,'hell'),e=complete.history[n],r=complete.history[n+1];
    const mid=take(line,e),after=take(mid,r);
    assert.equal(after.state.history.at(-1).result,r.result);
    assert.deepEqual(undoRound(mid),line);
    assert.deepEqual(undoRound(after),line);
    assert.equal(undoRound(after).moves.length,0);
  }
  assert.equal(JSON.stringify(complete),before);
});

function rig(){
  const workers=[],tasks=new Set(),events=[];
  const opponent=rematchOpponent({
    makeWorker:()=>{
      const worker={postMessage(req){this.req=req;},terminate(){this.closed=true;},
        reply(x){this.onmessage({data:{requestId:this.req.requestId,...x}});}};
      workers.push(worker);return worker;
    },
    schedule:(fn,delay)=>{const task={fn,delay};tasks.add(task);return task;},
    unschedule:task=>tasks.delete(task),
    onMove:(from,to)=>events.push([from,to]),onError:()=>events.push('error'),onResign:()=>events.push('resign')
  });
  return {workers,tasks,opponent,events};
}
test('cancel invalidates timers, duplicate replies and late results even across a new game at the same ply',()=>{
  const {opponent,workers,tasks,events}=rig(),line=rematchAt(complete,1,'hell');
  const move=makeMove(line.state);
  opponent.ask(line);const a=workers[0];a.reply({requestId:99,move});
  assert.ok(opponent.pending);assert.equal(tasks.size,1);
  a.reply({move});const [oldDelay]=tasks;
  a.reply({error:'duplicate'});assert.deepEqual(events,[]);
  opponent.ask(line);assert.equal(a.closed,true);
  oldDelay.fn();a.onerror();a.reply({resignation:{resign:true}});
  assert.deepEqual(events,[]);assert.equal(tasks.size,1);
  workers[1].reply({move});
  const [timer]=tasks;timer.fn();timer.fn();
  assert.deepEqual(events,[[move.from,move.to]]);
  assert.ok(workers.every(w=>w.closed));assert.equal(tasks.size,0);
  assert.equal(opponent.pending,false);
});

test('timeout and illegal replies allow a fresh retry, computer resignation ends only this line',()=>{
  const {opponent,workers,tasks,events}=rig(),line=rematchAt(complete,1,'hell');
  opponent.ask(line);workers[0].reply({move:{from:30,to:32}});
  opponent.ask(line);const [watchdog]=tasks;assert.equal(watchdog.delay,25000);watchdog.fn();
  opponent.ask(line);workers[2].onmessageerror();
  opponent.ask(line);workers[3].reply({resignation:{resign:true}});[...tasks][0].fn();
  assert.deepEqual(events,['error','error','error','resign']);assert.equal(tasks.size,0);
  assert.ok(workers.every(w=>w.closed));
  assert.equal(line.state.result,null);
});

test('painting coordinates keep the flag staff and moon anchored under every background sizing rule',()=>{
  for(const [w,h] of [[1240,930],[920,730],[1920,960],[1226,779],[690,820],[2560,1080]]){
    const [x,y,sx,sy]=landscapeRect(w,h);
    if(w<=700){assert.ok(Math.abs(sx-sy)<1e-8);assert.ok(Math.abs(x*2+sx*1536-w)<1e-7);}
    else if(w/h>=1.8){assert.equal(x,0);assert.equal(sx,sy);assert.equal(y,(h-w*1024/1536)*.36);}
    else if(w/h<=1.3){assert.ok(Math.abs((w-sx*1536)*.43-x)<1e-7);}
    else {assert.equal(x,0);assert.equal(y,0);assert.equal(sy*1024,h);}
  }
});
