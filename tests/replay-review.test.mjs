import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createGame, legalMoves, makeObservation, applyMove, randomLayout } from '../dist/engine.js';
import { buildReplay } from '../dist/replay.js';
import { evidenceAt, pieceEvidence, replayKnowledge, boardAt, moveAt, publicChoice, reviewTurns } from '../dist/replay-review.js';
import { closestPoint } from '../dist/replay-points.js';
import { guideRoute } from '../dist/study.js';
import { rematchAt, rematchRequest } from '../dist/rematch.js';

const record=JSON.parse(fs.readFileSync(new URL('./fixtures/ai-resignation-game.json',import.meta.url))).game;
record.result??={winner:'human',reason:'resign'};
const frames=buildReplay(record),known=replayKnowledge(frames);
const view=(i,s)=>evidenceAt(record,frames,i,s);
const piece=(s,type,moved=true)=>({side:s,type,moved});

test('every ply of a legacy record has exactly the board and history that each side saw',()=>{
  const layout=s=>record.initial.slice(0,60).map(p=>p?.side===s?p:null);
  let real=createGame(layout('human'),layout('ai'),record.rules);
  for (const f of frames) {
    const {event:e,ply}=f;
    if(e)real=applyMove(real,e.from,e.to);
    for (const s of ['human','ai']) {
      const observed=makeObservation(real,s);
      assert.deepEqual(view(ply,s),observed);
      assert.deepEqual(boardAt(f,s,known),observed.board.map(p=>p?piece(p.side,p.type,!!p.moved):null));
    }
  }
});

test('reveals follow the piece, happen on the correct move, and vanish on rewind',()=>{
  assert.ok(!moveAt(frames[0],record.initial,String,'human',known).includes('双方棋子已明置'));
  assert.ok(moveAt(frames[0],record.initial,String,'all',known).includes('双方棋子已明置'));
  const original=pieceEvidence(view(4,'ai'),33);
  assert.ok(original.options.length>1 && original.options.includes('engineer'));
  assert.ok(!original.options.some(k=>['mine','flag','bomb'].includes(k)));
  assert.deepEqual(pieceEvidence(view(5,'ai'),61).options,['engineer']);
  assert.ok(moveAt(frames[5],record.initial,String,'ai',known).includes('工兵明置'));
  assert.equal(boardAt(frames[43],'human',known)[6].type,null);
  assert.equal(boardAt(frames[44],'human',known)[15].type,'engineer');
  assert.deepEqual(pieceEvidence(view(4,'ai'),33),original);
  assert.ok(pieceEvidence(view(90,'human'),1).options.length>1);
  assert.deepEqual(pieceEvidence(view(91,'human'),1).options,['flag']);
  assert.equal(boardAt(frames[90],'human',known)[1].type,null);
  assert.ok(moveAt(frames[91],record.initial,String,'human',known).includes('电脑亮旗'));
  assert.match(moveAt(frames.at(-1),record.initial,String,'human',known),/认输/);
});

test('neither new information nor the true layout can change past trace or advice',()=>{
  const i=54,at=27,original=view(i,'human');
  const past=frames.slice(0,i+1),alternative=structuredClone(record);
  const changes=structuredClone(past);
  for(const p of [...alternative.initial,...changes[i].board])
    if(p?.side==='ai'&&p.type!=='flag'&&p.type!=='engineer')p.type='brigade';
  const other=evidenceAt(alternative,changes,i,'human');
  assert.deepEqual(other,original);
  assert.deepEqual(pieceEvidence(original,at),pieceEvidence(other,at));
  const partial=reviewTurns({...alternative,history:alternative.history.slice(0,i+1)},[...changes,frames[i+1]]);
  const now=reviewTurns(record,frames);
  assert.deepEqual(partial.human.find(p=>p.index===i),now.human.find(p=>p.index===i));
  assert.ok(!JSON.stringify(original).includes('repetitions'));
});

test('all offered trace ranks fit at least one complete army, including captured identities',()=>{
  const o=view(64,'human');
  for (const [at,p] of o.board.entries()){
    if(!p||p.side==='human')continue;
    const track=pieceEvidence(o,at);
    assert.ok(track.options.includes(frames[64].board[at].type));
    assert.ok(track.events.every(e=>e.ply<=64 && (e.attackerId===p.id||e.defenderId===p.id)));
    if(p.moved) assert.ok(!track.options.some(k=>k==='mine'||k==='flag'));
  }
});

test('key choices are made before a legal turn, never at the result or an opponent-only branch',()=>{
  const frozen=JSON.stringify(record),points=reviewTurns(record,frames);
  for(const [s,group] of Object.entries(points)){
    assert.ok(group.length && group.length<=14);
    let last=-1;
    for(const p of group) {
      assert.ok(p.index>last && p.index<record.ply);
      const before=rematchAt(record,p.index,'hell');
      assert.equal(before.state.turn,p.side);
      if(s!=='all')assert.equal(p.side,s);
      const {from,to}=p.choice||{};
      if(from!=null){
        assert.equal(before.state.board[from].side,p.side);
        assert.ok(legalMoves(before.state.board,from).includes(to));
        assert.equal(guideRoute(before.state.board,from,to).at(-1),to);
      }
      last=p.index;
    }
  }
  assert.equal(JSON.stringify(record),frozen);
  assert.equal(closestPoint([],3),null);
  assert.equal(closestPoint(points.human,55).index,54);
  const next=rematchAt(record,54,'hell');next.state=applyMove(next.state,32,38);
  const request=rematchRequest(next,1,162);
  assert.equal(request.observation.history.length,55);
  assert.equal(request.observation.history.at(-1).to,38);
  assert.ok(!Object.hasOwn(request,'review') && !Object.hasOwn(request,'trace'));
});

test('no review of active games, default red and random blue opening correctly reconstructed',()=>{
  const active=createGame(randomLayout('human'),randomLayout('ai'),{firstTurn:'ai',engineerMountains:true});
  assert.throws(()=>reviewTurns(active,frames));assert.throws(()=>evidenceAt(active,frames,0,'ai'));
  const closed={...active,result:{winner:'ai',reason:'resign'}},initial=buildReplay(closed);
  assert.equal(evidenceAt(closed,initial,0,'ai').turn,'ai');
  assert.deepEqual(reviewTurns(closed,initial),{all:[],human:[],ai:[]});
  assert.throws(()=>evidenceAt(closed,initial,1,'human'));
  assert.equal(view(0,'ai').turn,'human');
});

for(const s of ['human','ai']){
  const mirror=i=>s==='ai'?i:59-i,t=s==='ai'?'human':'ai';
  test('take the public flag now, do not infer it from a covered HQ '+s,()=>{
    const b=Array(62).fill(null);
    b[mirror(1)]=piece(s,'flag',false);b[mirror(58)]=piece(t,null,false);
    b[mirror(53)]=piece(s,'company');
    assert.equal(publicChoice(b,s),null);
    b[mirror(58)].type='flag';
    assert.deepEqual([publicChoice(b,s).from,publicChoice(b,s).to],[mirror(53),mirror(58)]);
  });
  test('a guard must remove the intruder in every supported combat outcome '+s,()=>{
    const b=Array(62).fill(null);
    b[mirror(1)]=piece(s,'flag',false);b[mirror(6)]=piece(t,null);b[mirror(7)]=piece(s,'company');
    assert.equal(publicChoice(b,s).from,null);
    assert.equal(publicChoice(b,s,()=>['engineer','platoon']).from,mirror(7));
    b[mirror(7)].type='bomb';
    assert.equal(publicChoice(b,s).to,mirror(6));
    b[mirror(2)]=piece(t,null);
    assert.equal(publicChoice(b,s).from,null);
  });
  test('an identified weak attacker, blocked road or occupied camp is never a retreat tip '+s,()=>{
    const b=Array(62).fill(null);
    b[mirror(1)]=piece(s,'flag',false);b[mirror(31)]=piece(s,'commander');
    b[mirror(30)]=piece(t,'engineer');
    assert.equal(publicChoice(b,s),null);
    b[mirror(30)].type=null;
    assert.equal(publicChoice(b,s,()=>['general','company']),null);
    const answer=publicChoice(b,s);assert.equal(answer.to,mirror(36));
    b[mirror(36)]=piece(t,'engineer');
    assert.equal(publicChoice(b,s),null);
  });
}
