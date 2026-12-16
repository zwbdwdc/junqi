import { legalMoves, makeObservation } from './engine.js';
import { createAIContext } from './ai-context.js';
import { variationAt, seekVariation } from './study.js';

// A position is numbered by the number of completed plies. A resignation
// itself consumes no ply and its board can still be played.
export function rematchPoints(game) {
  if (!game?.result) throw new Error('请先完成这局棋。');
  const limit = game.history.length - Number(game.result.reason !== 'resign');
  if (limit < 0) throw new Error('没有可用的局面。');
  const fights = [];
  let choice = null;
  for (const [index, event] of game.history.entries()) {
    if (!event.defenderId) continue;
    // A defensive retry should start while the player can still intervene.
    const point = Math.max(0, index - Number(event.side === 'ai'));
    if (fights.at(-1) !== point) fights.push(point);
    if (!event.capturedFlagSide) choice = point;
  }
  if (choice === null) {
    const last = game.history.findLastIndex(e => e.side === 'human');
    choice = last < 0 ? limit : last;
  }
  return {limit, fights, choice};
}

export function rematchAt(game, index, difficulty) {
  const branch = variationAt(game,index);
  return { ...branch, kind: 'rematch', difficulty: difficulty === 'hell' ? 'hell' : 'professional' };
}

export function undoRound(line) {
  const cursor = line.moves.findLastIndex(e => e.side === 'human');
  if (cursor < 0) return line;
  const restored = seekVariation(line, cursor);
  return { ...restored, moves: restored.moves.slice(0,cursor) };
}

// Neither the original record, the learned profile (which may already include
// this result), nor player annotations may cross the Worker boundary.
export function rematchRequest(line, requestId, seed) {
  if (line.kind !== 'rematch' || line.state.turn !== 'ai' || line.state.result)
    throw new Error('现在不是电脑的回合。');
  return {requestId, observation:makeObservation(line.state,'ai'), difficulty:line.difficulty,
    context:createAIContext(seed), learningProfile:null};
}

export function validReply(state, move) {
  return !state.result && state.turn === 'ai' && Number.isInteger(move?.from) &&
    state.board[move.from]?.side === 'ai' && legalMoves(state.board,move.from).includes(move.to);
}

// A separate worker per turn makes undo/reset/exit synchronous cancellation
// points. A reply from a closed line cannot run against another position.
export function rematchOpponent({ onMove, onResign, onError,
  makeWorker = () => new Worker(new URL('./ai-worker.js',import.meta.url),{type:'module'}),
  schedule = setTimeout, unschedule = clearTimeout, now = () => performance.now() }) {
  let serial = 0, active = null;
  function cancel() {
    if (!active) return;
    unschedule(active.timeout);
    unschedule(active.delay);
    active.worker?.terminate();
    active = null;
  }
  function ask(line) {
    cancel();
    const task = active = { id: ++serial, started: now() };
    function fail() {
      if (active !== task) return;
      cancel();
      onError();
    }
    try {
      const request = rematchRequest(line,task.id,crypto.getRandomValues(new Uint32Array(1))[0]);
      const worker = task.worker = makeWorker();
      task.timeout = schedule(fail,25000);
      worker.onerror = worker.onmessageerror = fail;
      worker.onmessage = ({data}) => {
        if (active !== task || data?.requestId !== task.id || task.answered) return;
        if (data.error || (!data.resignation?.resign && !validReply(line.state,data.move))) return fail();
        task.answered = true;
        unschedule(task.timeout);
        task.delay = schedule(() => {
          if (active !== task) return;
          cancel();
          if (data.resignation?.resign === true) onResign();
          else if (validReply(line.state,data.move)) onMove(data.move.from,data.move.to);
          else onError();
        },Math.max(0,620 - (now() - task.started)));
      };
      worker.postMessage(request);
    } catch { fail(); }
  }
  return { cancel, ask, get pending(){return !!active;} };
}
