import { validateLayout } from './engine.js';

// Human-side examples only. Opponent formations are drawn independently.
const pieces = { F:'flag', M:'mine', X:'bomb', S:'commander', G:'general', D:'division',
  L:'brigade', R:'regiment', B:'battalion', C:'company', P:'platoon', E:'engineer' };
export const OPENINGS = [
  { name: '固守', note: '三雷护旗，司令坐镇后排。', rows: ['LCERD','X.P.E','GB.CX','D.S.L','RMECB','MFMPP'] },
  { name: '双翼', note: '司令、军长分守两翼，炸弹随后接应。', rows: ['SPECG','X.R.X','DB.EL','L.D.R','BEMMC','CPMFP'] },
  { name: '中锋', note: '司令居中，两侧由师长、旅长接应。', rows: ['RDSLE','C.X.D','ER.GB','P.B.X','LMEMC','CPMFP'] }
];
export function openingLayout(opening) {
  const board = Array(60).fill(null);
  [...opening.rows.join('')].forEach((token,index) => {
    if (token !== '.') board[30 + index] = { type:pieces[token], id:crypto.randomUUID(), side:'human', origin:30 + index, moved:false };
  });
  if (validateLayout(board, 'human').length) throw new Error('阵型无法载入。');
  return board;
}
export function mirrorLayout(board) {
  return board.map((_,i) => {
    const piece = board[i + 4 - 2 * (i % 5)];
    return piece ? { ...piece, origin:i } : null;
  });
}
