// Post-game analysis and hand-built, fully visible exercises. No session, AI or
// archive code is imported here. The referee remains the only way to play a move.
import { TYPES, createGame, legalMoves, applyMove, combat, isHQ, railEdges, roadEdges } from './engine.js';

// Draw a legal route, not a straight line through other pieces when the
// engineer turns. A mountain move is always a single neighbouring step.
export function guideRoute(board, from, to) {
  if (!legalMoves(board, from).includes(to)) return [];
  if (board[from].type !== 'engineer' || from >= 60 || to >= 60 ||
      roadEdges.some(([a,b])=>a===Math.min(from,to)&&b===Math.max(from,to))) return [from,to];
  const seen = new Set([from]), queue = [[from]];
  for (const path of queue) {
    const end = path.at(-1);
    for (const [a,b] of railEdges) {
      if (a !== end && b !== end) continue;
      const next = a === end ? b : a;
      if (next === to) return [...path, to];
      if (!seen.has(next) && !board[next]) {
        seen.add(next);
        queue.push([...path, next]);
      }
    }
  }
  return [];
}

export function variationAt(game, index) {
  if (!game?.result) throw new Error('对局结束后才能推演。');
  if (!Number.isInteger(index) || index < 0 || index > game.history.length) throw new Error('这一步不在棋谱中。');
  const layout = side => game.initial.slice(0, 60).map(p => p?.side === side ? p : null);
  let state = createGame(layout('human'), layout('ai'), { ...game.rules, firstTurn: game.firstTurn });
  // Rebuild, including quiet and repetition counters. A resignation is not
  // a board move, so its position can be explored without the resignation.
  for (const e of game.history.slice(0, index)) {
    if (state.turn !== e.side || state.board[e.from]?.id !== e.attackerId) throw new Error('棋谱顺序不一致。');
    state = applyMove(state, e.from, e.to);
    const actual = state.history.at(-1);
    if (actual.result !== e.result || actual.defenderId !== e.defenderId) throw new Error('棋谱交战记录不一致。');
  }
  if (state.result) throw new Error('已到终局，请先回退一步。');
  return { kind: 'variation', base: state, state, moves: [], cursor: 0 };
}

export function extendVariation(line, from, to) {
  const state = applyMove(line.state, from, to);
  const moves = [...line.moves.slice(0, line.cursor), state.history.at(-1)];
  return { ...line, state, moves, cursor: moves.length };
}

export function seekVariation(line, cursor) {
  if (!Number.isInteger(cursor) || cursor < 0 || cursor > line.moves.length) throw new Error('这一步不在推演中。');
  let state = line.base;
  for (const e of line.moves.slice(0, cursor)) state = applyMove(state, e.from, e.to);
  return { ...line, state, cursor };
}

export function makeExercise(level) {
  const board = Array(62).fill(null);
  for (const side of ['human', 'ai']) {
    for (const [at, type] of level[side]) {
      if (!Number.isInteger(at) || at < 0 || at >= board.length || board[at] || !Object.hasOwn(TYPES, type))
        throw new Error('残局位置有误。');
      board[at] = { type, side, id: side + at, origin: at, moved: false };
    }
  }
  // This is a composed position with no hidden information, never an observation
  // of a live match. Both flags and all remaining ranks are visible to the player.
  const key = 'human|' + board.map(p => p ? p.side[0] + ':' + p.type : '-').join(',');
  return { board, initial: board.map(p => p && { ...p }), firstTurn: 'human', turn: 'human',
    ply: 0, quiet: 0, result: null, history: [], rules: { engineerMountains: true },
    revealedFlags: { human: true, ai: true }, repetitions: { [key]: 1 } };
}

// Local, finite puzzle search, independent from the hidden-information opponent.
// Red needs ONE winning move. It must survive EVERY legal blue reply.
// A repetition or a quiet draw takes at least eight plies from a fresh exercise.
// The exercises end after at most seven plies; the cache is per invocation.
function options(state) {
  const board = state.board, moves = [];
  const flag = board.findIndex(p => p?.type === 'flag' && p.side !== state.turn);
  const distance = i => i >= 60 ? 8 : Math.abs(i % 5 - flag % 5) + Math.abs(Math.floor(i / 5) - Math.floor(flag / 5));
  board.forEach((p, from) => {
    if (p?.side !== state.turn) return;
    for (const to of legalMoves(board, from)) {
      const target = board[to];
      const result = target ? combat(p.type, target.type) : 'move';
      const value = target?.type === 'flag' ? 10000 : result === 'win' ? 100 + (TYPES[target.type].rank || 0) :
        result === 'both' ? 16 : result === 'lose' ? -100 : isHQ(to) ? -80 : 0;
      moves.push({ from, to, priority: value - distance(to) });
    }
  });
  return moves.sort((a,b) => b.priority - a.priority || a.from - b.from || a.to - b.to);
}

export function exercisePlan(state, redMoves) {
  if (!Number.isInteger(redMoves) || redMoves < 0 || redMoves > 4) throw new Error('残局手数有误。');
  const memo = new Map();
  function forced(s, left) {
    if (s.result) return s.result.winner === 'human';
    if (left <= 0) return false;
    const red = s.turn === 'human';
    const key = left + s.turn + s.board.map((p,i) => p ? i + p.side[0] + p.type : '').join('');
    if (memo.has(key)) return memo.get(key);
    for (const m of options(s)) {
      const next = applyMove(s, m.from, m.to);
      if (forced(next, left - Number(red)) === red) {
        memo.set(key, red);
        return red;
      }
    }
    memo.set(key, !red);
    return !red;
  }
  if (state.result || !redMoves) return null;
  const red = state.turn === 'human';
  const candidates = options(state);
  // For a hint find the quickest forced win; for the defence prefer an
  // immediate win, then a refutation, otherwise make red take the longest line.
  if (red) {
    for (let depth = 1; depth <= redMoves; depth++) {
      for (const {from, to} of candidates)
        if (forced(applyMove(state, from, to), depth - 1)) return { from, to, forced: true, depth };
    }
    return null;
  }
  const replies = candidates.map(({from, to}) => ({ from, to, after: applyMove(state, from, to) }));
  const win = replies.find(r => r.after.result?.winner === 'ai');
  if (win) return { from: win.from, to: win.to, forced: false };
  for (let depth = redMoves; depth > 0; depth--) {
    const block = replies.find(r => !forced(r.after, depth));
    if (block) return { from: block.from, to: block.to, forced: depth < redMoves };
  }
  return replies.length ? { from: replies[0].from, to: replies[0].to, forced: true } : null;
}

export const PROGRESS_KEY = 'junqi-exercises-v1';
export function readProgress(storage, levels) {
  const raw = storage.getItem(PROGRESS_KEY);
  if (raw === null) return new Set();
  const ids = JSON.parse(raw);
  if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string')) throw new Error('无法读取通关记录。');
  return new Set(ids.filter(id => levels.some(level => level.id === id)));
}
export function saveProgress(storage, id) {
  const ids = JSON.parse(storage.getItem(PROGRESS_KEY) ?? '[]');
  if (!Array.isArray(ids) || !ids.every(i => typeof i === 'string')) throw new Error('无法读取通关记录。');
  if (!ids.includes(id)) storage.setItem(PROGRESS_KEY, JSON.stringify([...ids, id]));
}
