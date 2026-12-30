// Post-game only. Keep the facts revealed on a particular move separate
// from retrospective descriptions and from advice given before that move.
import { TYPES, combat, legalMoves, isCamp, isHQ, isMountain, makeObservation } from './engine.js';
import { inferDomains, sampleHiddenLayouts } from './beliefs.js';
import { describeReplay } from './replay.js';

const member = side => side === 'human' ? '我方' : '电脑';
const grade = p => TYPES[p?.type]?.rank ?? -1;
const name = p => TYPES[p?.type]?.name || '暗子';
const mobile = Object.keys(TYPES).filter(kind => !['flag','mine'].includes(kind));

// Frames have been re-adjudicated by buildReplay. Only project the prefix
// that the player has reached, even if the rest of the record is available.
export function evidenceAt(game,frames,index,side) {
  if(!game?.result||!Number.isInteger(index)||!frames[index])throw new Error('复盘位置无效。');
  const frame=frames[index],history=frames.slice(1,index+1).map(f=>f.event);
  const turn=frame.event?(frame.event.side==='ai'?'human':'ai'):(game.firstTurn||'human');
  return makeObservation({initial:game.initial,firstTurn:game.firstTurn,rules:game.rules,
    ply:index,board:frame.board,revealedFlags:frame.revealedFlags,history,turn,
    quiet:index-(history.findLast(e=>e.defenderId)?.ply||0)},side);
}

// Constrain one token at a time, then check whether the remaining slots
// admit a complete matching, including pieces already off the board.
// A single successful matching is sufficient. No sampling frequency is used.
export function pieceEvidence(view,at) {
  const p=view.board[at];
  if(!p||p.side===view.side)return null;
  const events=view.history.filter(e=>e.attackerId===p.id||e.defenderId===p.id);
  const domains=inferDomains(view);
  const options=(domains[p.id]||[]).filter(type=>
    sampleHiddenLayouts(view,1,()=>0.5,{...domains,[p.id]:[type]}).length===1);
  return {at,origin:p.origin,options,events,shown:p.type,moved:p.moved,
    battles:events.filter(e=>e.defenderId).length};
}

export function replayKnowledge(frames) {
  const known = new Map();
  for (const {event:e,ply} of frames) {
    if (!e) continue;
    if ((e.engineerTurn || e.mountainMove) && !known.has(e.attackerId)) known.set(e.attackerId,ply);
    for (const flag of e.flagRevealed || []) known.set(flag.id,ply);
  }
  return known;
}

export function seenAt(piece, side, ply, known) {
  return !piece || side === 'all' || piece.side === side || known.get(piece.id) <= ply;
}

export function boardAt(frame, side, known) {
  return frame.board.map(p => !p ? null : {
    side:p.side, moved:!!p.moved, type:seenAt(p,side,frame.ply,known) ? p.type : null
  });
}

export function moveAt(frame, initial, coord, side, known) {
  if (side === 'all') return describeReplay(frame,initial,coord);
  const e=frame.event;
  const end = frame.result?.reason === 'resign' ?
    ' · ' + (frame.result.winner === 'human' ? '电脑' : '我方') + '认输' : '';
  if (!e) return '初始布阵 · 只看' + member(side) + '当时能看到的棋子' + end;
  const token = id => {
    const p=initial.find(x=>x?.id===id);
    return member(p.side)+(seenAt(p,side,frame.ply,known) ? name(p) : '暗子');
  };
  let line=token(e.attackerId)+' '+coord(e.from)+' → '+coord(e.to);
  if (e.capturedFlagSide) line+='，夺旗';
  else if (e.defenderId) {
    const target=token(e.defenderId);
    line+= e.result==='win' ? '，吃掉'+target : e.result==='lose' ? '，不敌'+target : '，与'+target+'同归于尽';
  }
  if (e.mountainMove || e.engineerTurn) line+=' · 工兵明置';
  for (const f of e.flagRevealed||[]) line+=' · '+member(f.side)+'亮旗';
  return line+end;
}

const price=p => p.type==='bomb'?7:p.type==='engineer'?3:grade(p);
const rankPiece = (board,a,b) => price(board[a])-price(board[b]) || a-b;
function canContact(board, from, at) {
  const p=board[from];
  if (!p || isHQ(from)) return false;
  if (p.type) return legalMoves(board,from).includes(at);
  if (!p.moved) return false;
  // Use the movement shared by every movable rank. A turning engineer
  // is not assumed until that particular piece has shown itself.
  const probe=board.slice();
  probe[from]={...p,type:'platoon'};
  return legalMoves(probe,from).includes(at);
}

// Called with an already redacted board. No history after this position,
// result, hidden rank, token id, inferred probability or archive is passed.
export function publicChoice(board, side, possible=i=>board[i].type?[board[i].type]:mobile) {
  const our=[],their=[];
  let ours=-1,enemy=-1;
  board.forEach((p,i)=>{
    if (!p) return;
    if (p.type==='flag') {if(p.side===side)ours=i;else enemy=i;}
    else if (p.side===side) {
      if(p.type!=='mine'&&!isHQ(i))our.push(i);
    } else if (p.moved || p.type==='engineer') their.push(i);
  });
  const suggestion=(title,why,from,to,weight)=>({title,why,from,to,weight});
  our.sort((a,b)=>rankPiece(board,a,b));
  if(enemy>=0) {
    const at=our.find(i=>legalMoves(board,i).includes(enemy));
    if(at!==undefined) return suggestion('一步夺旗','军旗已亮，这一步能直接夺旗。',at,enemy,120);
  }
  if (ours<0) return null;
  const gates=their.filter(i=>canContact(board,i,ours));
  if (gates.length) {
    if (gates.length===1) {
      const at=gates[0],ranks=possible(at);
      const guard=our.find(i=>legalMoves(board,i).includes(at) &&
        ranks.length && ranks.every(rank=>combat(board[i].type,rank)!=='lose'));
      if(guard!==undefined) return suggestion('拦住旗前来子','吃掉或兑掉这枚棋，化解夺旗威胁。',guard,at,115);
    }
    return suggestion('军旗告急','对手下一步就能碰到军旗。',null,null,95);
  }
  // Only a protected empty square is presented as a refuge. This is
  // a legal alternative, never a claim that it wins or is best overall.
  for (const from of [...our].reverse()) {
    const piece=board[from];
    if (grade(piece)<7 || isCamp(from)) continue;
    const to=legalMoves(board,from).find(i=>isCamp(i)&&!board[i]);
    if(to===undefined)continue;
    const danger=their.find(i=>canContact(board,i,from) &&
      possible(i).some(type=>combat(type,piece.type)!=='lose'));
    if(danger!==undefined) return {...suggestion(name(piece)+'受威胁','退入行营，可以避开下一击。',from,to,grade(piece)+60),danger};
  }
  const engineers=our.filter(i=>board[i].type==='engineer');
  if(engineers.length===1) {
    const from=engineers[0];
    if (!isMountain(from) && !isCamp(from) && their.some(i=>canContact(board,i,from))) {
      const to=legalMoves(board,from).find(i=>(isMountain(i)||isCamp(i))&&!board[i]);
      if(to!==undefined) return suggestion('保护最后的工兵',
        isMountain(to)?'进山后工兵明置，不能被攻击。':'工兵进入行营后，对方不能攻入。',from,to,62);
    }
  }
  return null;
}

function factAt(frames,index,game) {
  const board=frames[index].board,e=frames[index+1].event;
  const mover=board[e.from],target=board[e.to],next=frames[index+2]?.event;
  if (e.capturedFlagSide) return ['夺取军旗',119];
  if (e.flagRevealed?.length) return [e.flagRevealed.length===2?'双方亮旗':'司令阵亡',109];
  if (e.result==='win' && mover.type==='engineer' && target?.type==='mine') return ['工兵排雷',96];
  if (index+1===game.ply && game.result.reason==='no-moves') return ['封住最后一步',105];
  if (index+1===game.ply && game.result.reason==='repetition') return ['三次重复',84];
  if (next?.defenderId===mover.id && ['win','both'].includes(next.result) &&
      grade(mover)>=7 && e.result==='move') return [name(mover)+'遇袭',90];
  const prev=frames[index].event;
  if (target && prev?.defenderId && prev.result==='win' && target.id===prev.attackerId &&
      (e.result==='win'||e.result==='both')) return ['接应反击',86];
  if (target && (e.result==='both') && [mover,target].some(p=>p.type==='bomb') &&
      Math.max(grade(target),grade(mover))>=6) return ['炸弹换大子',88];
  if (target && e.result==='win' && grade(target)>=6) return ['吃掉'+name(target),82];
  if (e.engineerTurn && e.defenderId) return ['工兵转弯出击',74];
  if (e.mountainMove && isMountain(e.to)) return ['工兵入山',51];
  return null;
}

function shortlist(items,limit) {
  const keep=[];
  for(const p of items.sort((a,b)=>b.weight-a.weight || a.index-b.index)) {
    if(keep.some(q=>q.side===p.side && q.title===p.title && Math.abs(q.index-p.index)<8)) continue;
    keep.push(p);
    if(keep.length===limit) break;
  }
  return keep.sort((a,b)=>a.index-b.index);
}

export function reviewTurns(game,frames,known=replayKnowledge(frames)) {
  if (!game?.result || !frames.length || frames.length!==game.history.length+1)
    throw new Error('请在对局结束后查看完整棋谱。');
  const all=[],human=[],ai=[];
  for(let i=0;i+1<frames.length;i++){
    const e=frames[i+1].event,side=e.side;
    let view,domains;
    const possible=at=>{
      view??=evidenceAt(game,frames,i,side);
      domains??=inferDomains(view);
      return domains[view.board[at].id]||[];
    };
    const choice=publicChoice(boardAt(frames[i],side,known),side,possible);
    const point={index:i,side,choice};
    if (choice) (side==='human'?human:ai).push({...point,title:choice.title,weight:choice.weight});
    const fact=factAt(frames,i,game);
    if(!fact&&!choice) continue;
    const missed=choice?.title==='一步夺旗'&&!e.capturedFlagSide&&i+1<game.ply;
    const title=missed?'可直接夺旗':fact?.[0]||choice.title;
    all.push({...point,title,weight:Math.max(fact?.[1]||0,choice?.weight||0)});
  }
  return {all:shortlist(all,14),human:shortlist(human,10),ai:shortlist(ai,10)};
}
