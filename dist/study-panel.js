import { TYPES, applyMove, legalMoves } from './engine.js';
import { EXERCISES } from './exercises.js';
import { rematchAt, rematchPoints, rematchOpponent, undoRound } from './rematch.js';
import { extendVariation, makeExercise, exercisePlan, readProgress, saveProgress } from './study.js';
import { clearBattleEffect, captureBattlePieces, playBattleEffect } from './battle-effects.js';
import { buildReplay } from './replay.js';
import { reviewTurns } from './replay-review.js';
import { closestPoint, pointsList } from './replay-points.js';

const $ = id => document.getElementById(id);
const sideName = side => side === 'human' ? '红方' : '蓝方';
const hitName = { win: '吃掉', lose: '不敌', both: '兑掉' };
function ending(result) {
  if (!result.winner) return result.reason === 'quiet' ? '连续 100 步未吃子，和棋。' : '同一局面出现三次，和棋。';
  return sideName(result.winner) + (result.reason === 'flag' ? '夺得军旗。' : '获胜，对方已无棋可走。');
}

// Keep both analysis modes outside the real game. The only persistent write
// this controller can make is adding a completed exercise id to its own key.
export function createStudyPanel({ coord, refresh, notify, canOpen, onOpen, onClose, getReplay, eventText, closeMarkMenu }) {
  let line = null, selection = null, hint = null, timer = null;
  let source = null, picking = false, failed = false, logState = null;
  let point=null, showHint=false;
  let marks = Object.create(null);
  const isRetry = () => line?.kind === 'rematch';
  const opponent = rematchOpponent({
    onMove: (from,to) => move(from,to),
    onResign() {
      line.state = { ...line.state, result:{ winner:'human', reason:'resign' } };
      closeMarkMenu();
      refresh();
      notify('电脑认输，你赢了。');
    },
    onError() {
      failed = true;
      refresh();
      notify('电脑应手中断，可以重试或退一步。', true);
    }
  });
  const isPuzzle = () => line?.kind === 'exercise';
  const done = () => !!(line?.state.result || line?.missed);
  const waiting = () => timer !== null || opponent.pending;
  const selectable = i => !!line && !picking && !done() && !waiting() && line.state.turn === 'human' && line.state.board[i]?.side === 'human';
  function cancel() {
    point=null;showHint=false;
    $('retry-points').replaceChildren();
    opponent.cancel();
    failed = false;
    closeMarkMenu();
    clearTimeout(timer);
    timer = null;
    selection = hint = null;
    clearBattleEffect($('board'));
  }
  function listLevels() {
    if (!canOpen() || (line && !isPuzzle())) return;
    const list = $('exercise-list');
    list.replaceChildren();
    let progress = new Set();
    try {
      progress = readProgress(localStorage, EXERCISES);
      $('exercise-progress').textContent = '已通过 ' + progress.size + ' / ' + EXERCISES.length + ' 关';
    } catch {
      $('exercise-progress').textContent = '暂时无法读取通关记录';
    }
    EXERCISES.forEach((level, index) => {
      const button = document.createElement('button');
      button.className = 'exercise-entry';
      button.dataset.exercise = level.id;
      const cleared = progress.has(level.id);
      button.classList.toggle('cleared', cleared);
      button.innerHTML = `<span>第 ${index + 1} 关${cleared ? '　已通过' : ''}</span><strong>${level.name}</strong><small>${level.theme} · ${level.limit} 手</small>`;
      button.onclick = () => {
        if (!canOpen()) return;
        $('exercises-dialog').close();
        startPuzzle(index);
      };
      list.append(button);
    });
    $('exercises-dialog').showModal();
  }
  function startPuzzle(index) {
    if (!line) onOpen();
    cancel();
    const level = EXERCISES[index];
    line = { kind: 'exercise', level, index, state: makeExercise(level), past: [], missed: false };
    refresh();
    notify('你执红方。夺取军旗或让蓝方无棋可走即可过关。');
  }
  function beginTurn() {
    point=null;showHint=false;
    $('retry-points').replaceChildren();
    picking = failed = false;
    if (line.state.turn === 'ai' && !line.state.result) opponent.ask(line);
    refresh();
    if (!failed) notify('原棋谱不变。右键可标记暗子。');
  }
  function preview(index,key=null) {
    if (!source) return;
    try {
      const next = rematchAt(source.game,index,source.difficulty);
      cancel();
      line = next;
      marks = Object.create(null);
      point=key;
      picking = true;
      refresh();
      notify('只显示当时已知的棋子身份。');
    } catch (error) { notify(error.message, true); }
  }
  function startRematch(game, difficulty, index = null, origin = 'finished') {
    if (line || !game?.result) return;
    try {
      const points = rematchPoints(game);
      const next = rematchAt(game, index ?? points.choice, difficulty);
      onOpen();
      cancel();
      source = { game, difficulty, origin, ...points, choices:null };
      line = next;
      marks = Object.create(null);
      picking = index === null;
      if (picking) {
        refresh();
        notify('可直接再战，或拖动进度条另选一步。');
      } else beginTurn();
    } catch (error) { notify(error.message, true); }
  }
  function adjacentFight(direction) {
    const at = line.base.ply;
    return direction < 0 ? source.fights.findLast(p => p < at) : source.fights.find(p => p > at);
  }
  function selectPoint(key){
    preview(key.index,key);
    $('retry-points').querySelector('.current .point-link')?.focus({preventScroll:true});
  }
  function switchPoints(){
    if(!picking || !source)return;
    if(point){point=null;showHint=false;logState=null;refresh();return;}
    try {
      source.choices??=reviewTurns(source.game,buildReplay(source.game)).human;
      if(!source.choices.length){notify('这局没有识别出我方的关键选择，可以用进度条选步。');return;}
      selectPoint(closestPoint(source.choices,line.base.ply));
    } catch(error){notify('无法读取关键手，请用进度条选步。',true);}
  }
  function resetLine() {
    if (!isRetry()) return;
    cancel();
    line = { ...line, state:line.base, moves:[], cursor:0 };
    marks = Object.create(null);
    beginTurn();
  }
  function exit() {
    if (!line) return;
    cancel();
    const origin = source?.origin;
    line = source = logState = null;
    marks = Object.create(null);
    picking = false;
    $('study-log').replaceChildren();
    $('study-note').textContent = '';
    onClose(origin);
    refresh();
  }
  function moveText(e, initial) {
    const name = id => TYPES[initial.find(p => p?.id === id)?.type]?.name || '棋子';
    const move = sideName(e.side) + name(e.attackerId) + ' ' + coord(e.from) + ' → ' + coord(e.to);
    return e.defenderId ? move + '，' + hitName[e.result] + name(e.defenderId) : move;
  }
  function back() {
    if (!line || picking) return;
    if (isRetry()) {
      const previous = undoRound(line);
      if (previous === line) return;
      cancel();
      line = previous;
      refresh();
      notify('已退回你上次行棋前。');
      return;
    }
    if (!line.past.length) return;
    cancel();
    line.state = line.past.pop();
    line.missed = false;
    refresh();
    notify('已退回你上次行棋前。');
  }
  function help() {
    if (!isPuzzle() || waiting() || done()) return;
    const plan = exercisePlan(line.state, line.level.limit - line.past.length);
    if (!plan) return notify('当前局面已无法按时取胜，请退一步。', true);
    selection = plan.from;
    hint = plan.to;
    refresh();
    notify('可以试试' + TYPES[line.state.board[selection].type].name + '从 ' + coord(selection) + ' 走到 ' + coord(hint) + '。');
  }
  function updateAfterMove(pieces) {
    const state = line.state, event = state.history.at(-1);
    refresh();
    playBattleEffect($('board'), event, pieces);
    if (isPuzzle() && state.result?.winner === 'human') {
      try {
        saveProgress(localStorage, line.level.id);
      } catch {
        notify('已过关，但通关记录未能保存。', true);
        return;
      }
    }
    if (!failed) notify(isPuzzle() ? moveText(event, state.initial) : eventText(event, undefined, state));
  }
  function answer(puzzle) {
    if (line !== puzzle) return;
    timer = null;
    const left = line.level.limit - line.past.length;
    const reply = exercisePlan(line.state, left);
    if (!reply) {
      line.missed = true;
      refresh();
      notify('本关手数已用完。');
      return;
    }
    const pieces = captureBattlePieces($('board'), reply.from, reply.to);
    line.state = applyMove(line.state, reply.from, reply.to);
    line.missed = !reply.forced && !line.state.result;
    updateAfterMove(pieces);
  }
  function move(from, to) {
    const pieces = captureBattlePieces($('board'), from, to);
    selection = hint = null;
    if (!isPuzzle()) {
      closeMarkMenu();
      line = extendVariation(line, from, to);
      if (line.state.turn === 'ai' && !line.state.result) opponent.ask(line);
    } else {
      const before = line.state;
      line.state = applyMove(before, from, to);
      line.past.push(before);
      if (!line.state.result) {
        if (line.past.length >= line.level.limit) line.missed = true;
        else timer = setTimeout(answer, 580, line);
      }
    }
    updateAfterMove(pieces);
  }
  function click(i) {
    if (!line || picking || waiting() || done() || line.state.turn !== 'human') return;
    if (selectable(i)) {
      selection = selection === i ? null : i;
      hint = null;
      refresh();
      if (selection !== null && !legalMoves(line.state.board, selection).length) notify('这枚棋子无法移动。', true);
      else notify(selection === null ? '已取消选择。' : '点选高亮位置行棋。');
    } else if (selection !== null && legalMoves(line.state.board, selection).includes(i)) {
      move(selection, i);
    } else notify(selection === null ? '请先选一枚' + sideName(line.state.turn) + '棋子。' : '这一步不能走，请选择高亮位置。', true);
  }
  function renderLog() {
    const log = $('study-log'), puzzle = isPuzzle(), state = line.state;
    if (logState === state) return;
    logState = state;
    log.replaceChildren();
    const known = new Set();
    const marker = () => {
      const item = document.createElement('li');
      item.className = 'rematch-divider';
      item.textContent = '从这里再战';
      log.append(item);
    };
    for (const e of state.history) {
      if (!puzzle && e.ply === line.base.ply + 1) marker();
      if (e.mountainMove || e.engineerTurn) known.add(e.attackerId);
      const li = document.createElement('li');
      const row = document.createElement('span');
      row.className = 'replay-event';
      if (e.ply === state.ply) row.classList.add('current');
      row.textContent = e.ply + '　' + (puzzle ? moveText(e, state.initial) : eventText(e, known, state));
      li.append(row);
      log.append(li);
    }
    log.scrollTop = log.scrollHeight;
  }
  function renderRetry() {
    const s = line.state, first = line.base.ply, last = s.result;
    const title = picking ? '选择再战起点' : last ? !last.winner ? '双方和棋' :
      last.winner === 'human' ? '你赢了' : '电脑获胜' : failed ? '等待重试' :
      s.turn === 'ai' ? '电脑思考中' : '轮到你行棋';
    $('status-title').textContent = title;
    $('status-title').classList.toggle('thinking',opponent.pending);
    $('status-help').textContent = picking ? (s.turn === 'ai' ? '从这里开始，电脑先走。' : '从这里开始，轮到你走。') :
      last ? ({flag:'军旗被夺',resign:'电脑认输',quiet:'连续 100 步未吃子',repetition:'同一局面出现三次'}[last.reason] || '一方无棋可走') + '。' :
      '从第 ' + (first + 1) + ' 步起，电脑按新局面应手。';
    $('enemy-name').textContent = '电脑';
    $('human-name').textContent = '我方';
    $('enemy-sub').textContent = s.revealedFlags.ai ? '军旗已公开' : '暗子作战';
    $('human-sub').textContent = s.revealedFlags.human ? '军旗已公开' : '红方';
    $('phase-label').textContent = '暗棋再战';
    $('difficulty-caption').textContent = line.difficulty === 'hell' ? '地狱难度' : '职业难度';
    $('turn-number').textContent = s.ply + ' 步';
    $('study-label').textContent = '战场记录';
    $('study-step').textContent = picking ? (first ? '第 ' + first + ' 步后' : '初始布阵') :
      '已再战 ' + line.cursor + ' 步';
    $('study-note').classList.add('hidden');
    $('retry-picker').classList.toggle('hidden',!picking);
    $('retry-keys').setAttribute('aria-pressed',String(!!point));
    $('retry-keys').textContent=point?'回到记录':'关键手';
    $('retry-points').classList.toggle('hidden',!point);
    $('study-log').classList.toggle('hidden',!!point);
    $('study-actions').classList.toggle('hidden',picking);
    $('retry-begin').classList.toggle('hidden',!picking);
    $('retry-ai').classList.toggle('hidden',!failed);
    $('study-next').classList.add('hidden');
    $('study-chooser').classList.add('hidden');
    $('study-hint').classList.add('hidden');
    $('study-forward').classList.remove('hidden');
    $('study-forward').disabled = false;
    $('study-back').disabled = !line.moves.some(e => e.side === 'human');
    $('study-reset').disabled = !line.cursor && !last && !failed;
    $('study-exit').textContent = source.origin === 'history' ? '返回棋谱' :
      source.origin === 'replay' ? '返回原谱' : '返回终局';
    $('study-exit').className = 'secondary';
    if (picking) {
      $('retry-range').max = source.limit;
      $('retry-range').value = first;
      $('retry-range').setAttribute('aria-valuetext',first ? '第 ' + first + ' 步后' : '初始布阵');
      $('retry-prev').disabled = first === 0;
      $('retry-next').disabled = first === source.limit;
      $('retry-prev-fight').disabled = adjacentFight(-1) === undefined;
      $('retry-next-fight').disabled = adjacentFight(1) === undefined;
    }
    if(point) {
      $('study-label').textContent='我方关键手';
      $('study-step').textContent='第 '+(first+1)+' 步前';
      $('status-help').textContent=showHint||point.choice?.from==null?point.choice.why:'轮到你走。可以直接再战，也可以先看提示。';
      $('study-log').replaceChildren();logState=null;
      pointsList($('retry-points'),source.choices,{index:first,board:s.board,coord,showHint,
        choose:selectPoint,toggle:()=>{showHint=!showHint;refresh();$('retry-points').querySelector('.point-toggle')?.focus({preventScroll:true});}});
    } else renderLog();
  }
  function render() {
    if (!line) return;
    if (isRetry()) return renderRetry();
    $('study-log').classList.remove('hidden');
    $('retry-points').classList.add('hidden');
    const last = line.state.result, won = last?.winner === 'human';
    $('status-title').classList.remove('thinking');
    for (const name of ['retry-picker','retry-begin','retry-ai','study-forward']) $(name).classList.add('hidden');
    for (const name of ['study-note','study-hint','study-actions','study-chooser']) $(name).classList.remove('hidden');
    $('enemy-name').textContent = '蓝方';
    $('human-name').textContent = '红方';
    $('enemy-sub').textContent = $('human-sub').textContent = '残局练习';
    $('turn-number').textContent = '第 ' + (line.index + 1) + ' 关';
    $('phase-label').textContent = '残局挑战';
    $('difficulty-caption').textContent = line.level.limit + ' 手内取胜';
    $('study-label').textContent = line.level.name;
    $('study-step').textContent = '已用 ' + line.past.length + ' / ' + line.level.limit + ' 手';
    $('status-title').textContent = won ? '挑战成功' : done() ? '未能过关' : waiting() ? '蓝方应手' : '红方行棋';
    $('status-help').textContent = last ? ending(last) : line.missed ?
      (line.past.length === line.level.limit ? '手数已用完，试试别的走法。' : '剩余手数内无法取胜，退一步换个走法。') :
      '你执红方。夺旗或让蓝方无棋可走。';
    $('study-note').textContent = won ? line.level.lesson : line.level.theme + '。需要帮助时，可以用提示查看下一手。';
    $('study-back').disabled = $('study-reset').disabled = !line.past.length;
    $('study-hint').disabled = done() || waiting();
    $('study-next').classList.toggle('hidden', !won || line.index === EXERCISES.length - 1);
    $('study-exit').textContent = '返回棋局';
    $('study-exit').className = 'secondary';
    renderLog();
  }
  $('exercises-btn').onclick = listLevels;
  $('study-chooser').onclick = listLevels;
  $('variation-start').onclick = () => {
    const replay = getReplay();
    if (replay) startRematch(replay.game, replay.difficulty, replay.index, 'replay');
  };
  $('study-reset').onclick = () => isPuzzle() ? startPuzzle(line.index) : resetLine();
  $('study-back').onclick = back;
  $('study-forward').onclick = () => { if (isRetry()) preview(line.base.ply); };
  $('retry-range').oninput = event => { if (picking) preview(Number(event.target.value)); };
  for (const [id,dir] of [['prev',-1],['next',1]]) {
    $('retry-'+id).onclick = () => { if (picking) preview(line.base.ply + dir); };
    $('retry-'+id+'-fight').onclick = () => { if (picking) preview(adjacentFight(dir)); };
  }
  $('retry-begin').onclick = () => { if (picking) beginTurn(); };
  $('retry-keys').onclick = switchPoints;
  $('retry-ai').onclick = () => { if (failed && isRetry()) beginTurn(); };
  $('study-hint').onclick = help;
  $('study-next').onclick = () => { if (isPuzzle() && line.state.result?.winner === 'human' && line.index + 1 < EXERCISES.length) startPuzzle(line.index + 1); };
  $('study-exit').onclick = exit;
  return {
    get active() { return !!line; }, get state() { return line?.state; },
    get selection() { return selection; }, get hint() { return hint; },
    get reviewGuide() { return picking && showHint ? point?.choice : null; },
    selectable, click, render, startRematch,
    get rematch() { return isRetry(); },
    get interactive() { return isRetry() && !picking && !done(); },
    get marks() { return marks; },
    select(i) { selection = i; hint = null; },
    key(event) {
      if (picking) {
        if (event.target === $('retry-range') || !['ArrowLeft','ArrowRight'].includes(event.key)) return;
        const at = line.base.ply + (event.key === 'ArrowLeft' ? -1 : 1);
        if (at >= 0 && at <= source.limit) preview(at);
      } else if (event.key === 'Escape') { selection = hint = null; refresh(); }
      else if (event.key === 'ArrowLeft' || event.ctrlKey && event.key.toLowerCase() === 'z') back();
      else return;
      event.preventDefault();
    }
  };
}
