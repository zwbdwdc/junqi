import {test} from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TYPES, canPlace, isHQ, isMountain, validateLayout, createGame, legalMoves, applyMove, railEdges } from '../dist/engine.js';
import { buildReplay } from '../dist/replay.js';
import { OPENINGS, openingLayout, mirrorLayout } from '../dist/openings.js';
import { EXERCISES } from '../dist/exercises.js';
import { variationAt, extendVariation, seekVariation, makeExercise, exercisePlan, readProgress, saveProgress, PROGRESS_KEY, guideRoute } from '../dist/study.js';

function moves(state) {
  return state.board.flatMap((piece, from) => piece?.side === state.turn
    ? legalMoves(state.board,from).map(to => [from,to]) : []);
}
const play = (s,m) => applyMove(s,m.from,m.to);

test('illustrated openings have legal, independent identities and mirror without losing a piece',()=>{
  assert.equal(OPENINGS.length,3);
  for (const item of OPENINGS) {
    const board=openingLayout(item), other=openingLayout(item), copy=structuredClone(board);
    assert.deepEqual(validateLayout(board,'human'),[]);
    assert.deepEqual(board.map(p=>p?.type),other.map(p=>p?.type));
    assert.notEqual(board[30].id,other[30].id);
    const mirror=mirrorLayout(board);
    assert.deepEqual(validateLayout(mirror,'human'),[]);
    assert.equal(mirror[56].id,board[58].id);
    assert.deepEqual(mirrorLayout(mirror),board);
    mirror.forEach((p,i)=>{if(p)assert.equal(p.origin,i);});
    assert.deepEqual(board,copy);
    board[30]=null;
    assert.equal(mirrorLayout(board)[34],null);
    assert.deepEqual(mirrorLayout(mirrorLayout(board)),board);
  }
});

const fixture=JSON.parse(readFileSync(new URL('fixtures/ai-resignation-game.json',import.meta.url))).game;
const makeGame=(firstTurn='human')=>createGame(...['human','ai'].map(side=>fixture.initial.slice(0,60).map(p=>p?.side===side?p:null)),{...fixture.rules,firstTurn});
const resigned=s=>({...s,result:{winner:'human',reason:'resign'}});

test('a live private game cannot be used as a branch or guessed by choosing a bad ply',()=>{
  assert.throws(()=>variationAt(fixture,0),/对局结束/);
  for (const i of [-1,1.1,fixture.history.length+1])assert.throws(()=>variationAt(resigned(fixture),i),/棋谱/);
  const bad=structuredClone(resigned(fixture));bad.history[0].result='wrong';
  assert.throws(()=>variationAt(bad,1),/交战/);
});

test('a branch rebuilds turn, public reveals, repetitions and quiet counter of the exact historical ply',()=>{
  const game=resigned(fixture),saved=structuredClone(game);
  const frames=buildReplay(game);
  let state=makeGame();
  for(let i=0;i<=game.history.length;i++){
    if([0,1,52,98,148,149].includes(i)){
      const line=variationAt(game,i);
      assert.deepEqual(line.base,state);
      assert.deepEqual(line.state.board,frames[i].board);
      assert.equal(line.state.result,null);
    }
    if(i<game.history.length)state=play(state,game.history[i]);
  }
  assert.deepEqual(game,saved);
});

test('a variation can start with blue, seek, fork again, and leave both records intact',()=>{
  const game=resigned(makeGame('ai')), prior=structuredClone(game);
  const root=variationAt(game,0);
  const [a,b]=moves(root.state);
  const first=extendVariation(root,...a);
  const second=extendVariation(first,...moves(first.state)[0]);
  const back=seekVariation(second,0);
  assert.deepEqual(seekVariation(back,2),second);
  const alternative=extendVariation(back,...b);
  assert.equal(alternative.cursor,1);assert.equal(alternative.moves.length,1);
  assert.equal(alternative.moves[0].side,'ai');assert.equal(alternative.state.turn,'human');
  assert.throws(()=>seekVariation(alternative,2));
  assert.throws(()=>extendVariation(alternative,-1,0));
  assert.deepEqual(game,prior);
  assert.equal(second.moves.length,2);
});

test('the original prefix counts toward a draw and play cannot continue through a board terminal',()=>{
  let state=makeGame();
  const out=moves(state).find(([i,j])=>j===36&&i===30)??moves(state).find(([i,j])=>!state.board[j]&&!isMountain(j));
  const red=applyMove(state,...out);
  const blueMove=moves(red).find(([i,j])=>!red.board[j]&&j<25&&!isHQ(j)&&j!==out[0]);
  const cycle=[out,blueMove,[...out].reverse(),[...blueMove].reverse()];
  for (const pair of cycle) state=applyMove(state,...pair);
  let branch=variationAt(resigned(state),4);
  for(const pair of cycle)branch=extendVariation(branch,...pair);
  assert.deepEqual(branch.state.result,{winner:null,reason:'repetition'});
  assert.throws(()=>extendVariation(branch,...out));
  assert.throws(()=>variationAt(branch.state,8),/终局/);
  assert.equal(seekVariation(branch,3).state.result,null);
});

// Independent exhaustiveness check. No pruning by rank, evaluation score or
// hint order. For each suggested red move, enumerate every legal defence and
// recurse; a single escaping reply fails the test.
function verifyHintTree(state, remaining) {
  if(state.result){assert.equal(state.result.winner,'human');return 1;}
  assert.ok(remaining>0);
  const hint=exercisePlan(state,remaining);assert.ok(hint);
  const after=play(state,hint);
  if(after.result){assert.equal(after.result.winner,'human');return 1;}
  const replies=moves(after);assert.ok(replies.length);
  return replies.reduce((count,[a,b])=>count+verifyHintTree(applyMove(after,a,b),remaining-1),0);
}

for (const level of EXERCISES) test('forced exercise, every defence and exact red budget — '+level.id,t=>{
  assert.ok(level.limit>=2&&level.limit<=4);
  const start=makeExercise(level), copy=structuredClone(start);
  for(const side of ['human','ai']){
    const army=start.board.filter(p=>p?.side===side);
    assert.equal(army.filter(p=>p.type==='flag').length,1);
    for(const [rank,meta] of Object.entries(TYPES))assert.ok(army.filter(p=>p.type===rank).length<=meta.count);
  }
  start.board.forEach((p,i)=>{
    if(!p)return;if(isMountain(i))assert.equal(p.type,'engineer');
    if(['flag','mine'].includes(p.type))assert.ok(canPlace(p.type,p.side,i));
  });
  assert.equal(exercisePlan(start,level.limit-1),null);
  const leaves=verifyHintTree(start,level.limit);
  assert.ok(leaves>1);t.diagnostic('verified terminal continuations '+leaves);
  let s=start, left=level.limit;
  while(!s.result){
    const m=exercisePlan(s,left);
    assert.ok(m?.forced);
    if(s.turn==='human')left--;
    s=play(s,m);
  }
  assert.equal(s.result.winner,'human');assert.equal(left,0);
  assert.deepEqual(start,copy);
});

test('defence reacts to the played move and accepts alternative winning mountain exits',()=>{
  const state=makeExercise(EXERCISES.find(x=>x.id==='ridge'));
  const accepted=legalMoves(state.board,61).filter(to=>exercisePlan(applyMove(state,61,to),2)?.forced);
  assert.deepEqual(accepted,[27,28,29]);
  const rush=makeExercise(EXERCISES.find(x=>x.id==='rescue'));
  const exposed=applyMove(rush,11,6), counter=exercisePlan(exposed,2);
  assert.equal(counter.forced,false);
  assert.deepEqual(play(exposed,counter).result,{winner:'ai',reason:'flag'});
});

test('hint follows connected rails around obstacles and never attacks directly from a mountain',()=>{
  const s=makeExercise(EXERCISES[0]);s.board[19]={side:'ai',type:'regiment',id:'extra'};
  const path=guideRoute(s.board,34,6);
  assert.equal(path[0],34);assert.equal(path.at(-1),6);assert.ok(!path.includes(19));
  for(let j=1;j<path.length;j++)assert.ok(railEdges.some(edge=>edge.includes(path[j-1])&&edge.includes(path[j])));
  assert.ok(path.slice(1,-1).every(i=>!s.board[i]));
  const ridge=makeExercise(EXERCISES[4]);
  assert.deepEqual(guideRoute(ridge.board,61,8),[]);
  assert.deepEqual(guideRoute(ridge.board,61,28),[61,28]);
});

test('only completed exercise IDs persist; invalid or future progress and real records are not overwritten',()=>{
  const values=new Map([['junqi-session-v2','live'],['junqi-learning-v1','experience']]);
  const storage={getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v)};
  assert.equal(new Set(EXERCISES.map(e=>e.id)).size,9);
  assert.equal(readProgress(storage,EXERCISES).size,0);
  values.set(PROGRESS_KEY,'["future"]');
  saveProgress(storage,EXERCISES[0].id);saveProgress(storage,EXERCISES[0].id);
  assert.equal(readProgress(storage,EXERCISES).size,1);assert.deepEqual(JSON.parse(values.get(PROGRESS_KEY)),['future',EXERCISES[0].id]);
  values.set(PROGRESS_KEY,'{"bad":1}');assert.throws(()=>saveProgress(storage,'another'));assert.equal(values.get(PROGRESS_KEY),'{"bad":1}');
  assert.equal(values.get('junqi-session-v2'),'live');assert.equal(values.get('junqi-learning-v1'),'experience');
});
