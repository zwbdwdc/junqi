import { TYPES, applyMove, legalMoves } from './engine.js';
import { EXERCISES } from './exercises.js';
import { variationAt, extendVariation, seekVariation, makeExercise, exercisePlan, readProgress, saveProgress } from './study.js';
import { clearBattleEffect, captureBattlePieces, playBattleEffect } from './battle-effects.js';

const $ = id => document.getElementById(id);
const sideName = side => side === 'human' ? '红方' : '蓝方';
const hitName = { win: '吃掉', lose: '不敌', both: '兑掉' };
function ending(result) {
  if (!result.winner) return result.reason === 'quiet' ? '连续 100 步未吃子，和棋。' : '同一局面出现三次，和棋。';
  return sideName(result.winner) + (result.reason === 'flag' ? '夺得军旗。' : '获胜，对方已无棋可走。');
}

// Keep both analysis modes outside the real game. The only persistent write
// this controller can make is adding a completed exercise id to its own key.
export function createStudyPanel({ coord, refresh, notify, canOpen, onOpen, onClose, getReplay }) {
  let line = null, selection = null, hint = null, timer = null;
  const isPuzzle = () => line?.kind === 'exercise';
  const done = () => !!(line?.state.result || line?.missed);
  const waiting = () => timer !== null;
  const selectable = i => !!line && !done() && !waiting() && line.state.board[i]?.side === line.state.turn;
  function cancel() {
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
  function startVariation() {
    const replay = getReplay();
    if (!replay || line) return;
    try {
      const next = variationAt(replay.game, replay.index);
      onOpen();
      cancel();
      line = next;
      refresh();
      notify('由你轮流执两方。退出推演后回到原谱，不保存试走。');
    } catch (error) { notify(error.message, true); }
  }
  function exit() {
    if (!line) return;
    cancel();
    line = null;
    $('study-log').replaceChildren();
    $('study-note').textContent = '';
    onClose();
    refresh();
  }
  function moveText(e, initial) {
    const name = id => TYPES[initial.find(p => p?.id === id)?.type]?.name || '棋子';
    const move = sideName(e.side) + name(e.attackerId) + ' ' + coord(e.from) + ' → ' + coord(e.to);
    return e.defenderId ? move + '，' + hitName[e.result] + name(e.defenderId) : move;
  }
  function jump(index) {
    if (!line || isPuzzle() || index < 0 || index > line.moves.length) return;
    cancel();
    line = seekVariation(line, index);
    refresh();
    notify(index ? '从当前局面改走，会替换后面的试走。' : '已回到推演起点。');
  }
  function back() {
    if (!line) return;
    if (!isPuzzle()) return jump(line.cursor - 1);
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
    notify(moveText(event, state.initial));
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
      line = extendVariation(line, from, to);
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
    if (!line || waiting() || done()) return;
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
    const items = puzzle ? state.history : [null, ...line.moves];
    const current = puzzle ? items.length - 1 : line.cursor;
    const refocus = log.contains(document.activeElement);
    log.replaceChildren();
    for (const [index,e] of items.entries()) {
      const li = document.createElement('li');
      const button = document.createElement(puzzle ? 'span' : 'button');
      button.className = 'replay-event';
      button.textContent = e ? e.ply + '　' + moveText(e, state.initial) : '推演起点';
      if (!puzzle) button.onclick = () => jump(index);
      if (index === current) {
        button.classList.add('current');
        button.setAttribute('aria-current', 'step');
      }
      li.append(button);
      log.append(li);
    }
    const row = log.querySelector('.current');
    if (row) {
      if (refocus) row.focus({preventScroll:true});
      log.scrollTop = row.offsetTop - (log.clientHeight - row.offsetHeight) / 2;
    }
  }
  function render() {
    if (!line) return;
    const p = isPuzzle(), s = line.state, last = s.result;
    const won = last?.winner === 'human';
    $('enemy-name').textContent = '蓝方';
    $('human-name').textContent = '红方';
    $('enemy-sub').textContent = $('human-sub').textContent = p ? '残局练习' : '局后推演';
    $('turn-number').textContent = p ? '第 ' + (line.index + 1) + ' 关' : '从第 ' + line.base.ply + ' 步开始';
    $('phase-label').textContent = p ? '残局挑战' : '自由推演';
    $('difficulty-caption').textContent = p ? line.level.limit + ' 手内取胜' : '双方明置';
    $('study-label').textContent = p ? line.level.name : '推演记录';
    $('study-step').textContent = p ? '已用 ' + line.past.length + ' / ' + line.level.limit + ' 手' : '试走 ' + line.cursor + ' 步';
    $('status-title').textContent = p ? won ? '挑战成功' : done() ? '未能过关' : waiting() ? '蓝方应手' : '红方行棋'
      : last ? last.winner ? sideName(last.winner) + '获胜' : '双方和棋' : sideName(s.turn) + '行棋';
    $('status-help').textContent = last ? ending(last) : line.missed ?
      (line.past.length === line.level.limit ? '手数已用完，试试别的走法。' : '剩余手数内无法取胜，退一步换个走法。') :
      p ? '你执红方。夺旗或让蓝方无棋可走。' : '你可以轮流替双方行棋。';
    const original = !p && getReplay().frames[s.ply + 1]?.event;
    $('study-note').textContent = p ? (won ? line.level.lesson : line.level.theme + '。需要帮助时，可以用提示查看下一手。') :
      original ? '原谱第 ' + original.ply + ' 步　' + moveText(original, s.initial) : '原谱到此结束，可以继续试走。';
    $('study-back').disabled = p ? !line.past.length : !line.cursor;
    $('study-forward').classList.toggle('hidden', p);
    $('study-forward').disabled = p || line.cursor === line.moves.length;
    $('study-hint').classList.toggle('hidden', !p);
    $('study-hint').disabled = done() || waiting();
    $('study-reset').disabled = p ? !line.past.length : line.cursor === 0;
    $('study-next').classList.toggle('hidden', !p || !won || line.index === EXERCISES.length - 1);
    $('study-chooser').classList.toggle('hidden', !p);
    $('study-exit').textContent = p ? '返回棋局' : '返回原谱';
    $('study-exit').className = p ? 'secondary' : 'primary';
    renderLog();
  }
  $('exercises-btn').onclick = listLevels;
  $('study-chooser').onclick = listLevels;
  $('variation-start').onclick = startVariation;
  $('study-reset').onclick = () => isPuzzle() ? startPuzzle(line.index) : jump(0);
  $('study-back').onclick = back;
  $('study-forward').onclick = () => jump(line.cursor + 1);
  $('study-hint').onclick = help;
  $('study-next').onclick = () => { if (isPuzzle() && line.state.result?.winner === 'human' && line.index + 1 < EXERCISES.length) startPuzzle(line.index + 1); };
  $('study-exit').onclick = exit;
  return {
    get active() { return !!line; }, get state() { return line?.state; },
    get selection() { return selection; }, get hint() { return hint; },
    selectable, click, render,
    select(i) { selection = i; hint = null; },
    key(event) {
      if (event.key === 'Escape') { selection = hint = null; refresh(); }
      else if (event.key === 'ArrowLeft' || event.ctrlKey && event.key.toLowerCase() === 'z') back();
      else if (!isPuzzle() && (event.key === 'ArrowRight' || event.ctrlKey && event.key.toLowerCase() === 'y')) jump(line.cursor + 1);
      else return;
      event.preventDefault();
    }
  };
}
