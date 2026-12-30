import { TYPES } from './engine.js';

// No future rows or true rank are held by this view. Every jump rebuilds
// the evidence from the destination's prefix before rendering the list.
export function traceList(list,trace,{describe,coord,jump}){
  list.replaceChildren();
  const info=document.createElement('li'),heading=document.createElement('h4');
  info.className='trace-head';
  heading.textContent=trace.shown?'已经明置':'可能的身份';
  info.append(heading);
  const ranks=document.createElement('div');
  ranks.className='possible-ranks';
  for(const type of trace.options) {
    const item=document.createElement('span');
    item.textContent=TYPES[type].name;
    ranks.append(item);
  }
  if(!trace.options.length) ranks.textContent='现有记录不足，暂时无法判断。';
  info.append(ranks);list.append(info);
  function row(index,text){
    const li=document.createElement('li'),button=document.createElement('button');
    button.type='button';button.className='replay-event';button.dataset.ply=index;
    button.textContent=text;
    button.onclick=()=>jump(index);li.append(button);list.append(li);
  }
  row(0,'初始位置　'+coord(trace.origin));
  for(const e of trace.events)row(e.ply,e.ply+'　'+describe(e.ply));
  list.scrollTop=0;
}

export function closestPoint(points,index) {
  return points.reduce((best,p)=>!best||Math.abs(p.index-index)<Math.abs(best.index-index)?p:best,null);
}

export function routeText(board,move,coord) {
  return TYPES[board[move.from].type].name+' '+coord(move.from)+' → '+coord(move.to);
}

// The caller supplies the historical move only in an open replay. A blind
// retry must never receive a future event or recommend the recorded answer.
export function pointsList(list,points,{index,board,coord,original,showHint,choose,toggle}) {
  list.replaceChildren();
  let current;
  for(const p of points) {
    const active=index===p.index;
    const li=document.createElement('li'),button=document.createElement('button');
    li.className='key-event';li.dataset.side=p.side;
    button.className='point-link';button.type='button';button.dataset.point=p.index;
    const turn=document.createElement('span'),title=document.createElement('strong');
    turn.textContent='第 '+(p.index+1)+' 步';
    title.textContent=original||active ? p.title : (p.side==='human'?'我方':'电脑')+'行棋前';
    const side=document.createElement('small');
    side.textContent=p.side==='human'?'我方':'电脑';
    button.append(turn,title);
    if(original||active)button.append(side);
    button.onclick=()=>choose(p);
    li.append(button);
    if(active) {
      current=li;
      li.classList.add('current');button.setAttribute('aria-current','step');
      const choice=p.choice;
      const hasHint=choice?.from!=null;
      const same=original && hasHint && original.from===choice.from && original.to===choice.to;
      const row=document.createElement('div');
      row.className='point-detail';
      const line=document.createElement('span');
      if (showHint && hasHint) line.textContent=(original?'试走 ':'提示 ')+routeText(board,choice,coord);
      else if(original) line.textContent='原走 '+routeText(board,original,coord);
      else line.textContent='轮到'+side.textContent+'行棋';
      row.append(line);
      if (hasHint && !same) {
        const action=document.createElement('button');
        action.className='quiet point-toggle';action.type='button';
        action.textContent=showHint?(original?'看原招':'收起提示'):(original?'换一招':'看提示');
        action.setAttribute('aria-pressed',String(!!showHint));
        action.onclick=toggle;
        row.append(action);
      }
      li.append(row);
    }
    list.append(li);
  }
  if(current){
    const top=current.offsetTop,height=current.offsetHeight;
    if(top<list.scrollTop||top+height>list.scrollTop+list.clientHeight)
      list.scrollTop=Math.max(0,top-(list.clientHeight-height)/2);
  }
}
