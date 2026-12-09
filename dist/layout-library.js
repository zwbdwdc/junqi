import { TYPES, validateLayout } from './engine.js';

export const LAYOUT_LIBRARY_KEY = 'junqi-layout-library-v1';
export const LEGACY_LAYOUT_KEY = 'junqi-layout-v1';
export const MAX_LAYOUTS = 20;
export const MAX_LAYOUT_NAME = 24;
const nameKey = name => name.toLocaleLowerCase();

function checkedName(value) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name || [...name].length > MAX_LAYOUT_NAME || /[\u0000-\u001f\u007f]/u.test(name))
    throw new Error('请填写 1—24 个字的阵型名称。');
  return name;
}
export function copyLayout(board) {
  if (!Array.isArray(board) || board.length !== 60 || Array.from(board).some(piece => piece !== null &&
    (!piece || typeof piece !== 'object' || piece.side !== 'human' || !Object.hasOwn(TYPES,piece.type))) || validateLayout(board, 'human').length)
    throw new Error('阵型需要完整、合法的 25 枚我方棋子。');
  return board.map((piece, index) => piece ? {
    id: piece.id, side: 'human', type: piece.type, origin: index, moved: false,
  } : null);
}
function checkedItems(items) {
  if (!Array.isArray(items) || items.length > MAX_LAYOUTS) throw new Error('阵型库格式无效。');
  const ids = new Set(), names = new Set();
  return items.map(item => {
    if (!item || typeof item.id !== 'string' || !item.id || item.id.length > 100 || ids.has(item.id))
      throw new Error('阵型编号无效。');
    const name = checkedName(item.name), key = nameKey(name);
    if (names.has(key)) throw new Error('已有同名阵型，请换个名称，或选择该阵型后更新。');
    ids.add(item.id); names.add(key);
    return { id: item.id, name, board: copyLayout(item.board) };
  });
}

export function readLayoutLibrary(storage) {
  let revision, legacyRevision;
  try { revision = storage.getItem(LAYOUT_LIBRARY_KEY); legacyRevision = storage.getItem(LEGACY_LAYOUT_KEY); }
  catch { throw new Error('暂时无法读取阵型，请关闭后重试。'); }
  try {
    if (revision !== null) {
      const data = JSON.parse(revision);
      if (data?.version !== 1) throw new Error();
      return { items: checkedItems(data.items), revision, legacyRevision };
    }
    // Read old saves without deleting or rewriting the legacy slot. The first
    // successful library mutation commits this entry together with the change.
    const items = legacyRevision === null ? [] : [{ id: 'legacy', name: '原有阵型', board: copyLayout(JSON.parse(legacyRevision)) }];
    return { items, revision, legacyRevision };
  } catch { throw new Error('阵型文件无法读取，原数据已保留；请勿清除应用数据。'); }
}

export function changeLayoutLibrary(storage, snapshot, change, makeId = () => crypto.randomUUID()) {
  const items = checkedItems(snapshot.items);
  if (change.type === 'add') {
    if (items.length >= MAX_LAYOUTS) throw new Error('已保存 20 套阵型，请先删除一套，或更新已有阵型。');
    items.push({ id: makeId(), name: checkedName(change.name), board: copyLayout(change.board) });
  } else {
    const index = items.findIndex(item => item.id === change.id);
    if (index < 0) throw new Error('请先选择一套阵型。');
    if (change.type === 'update') items[index] = { id: change.id, name: checkedName(change.name), board: copyLayout(change.board) };
    else if (change.type === 'remove') items.splice(index, 1);
    else throw new Error('无法识别阵型操作。');
  }
  const verified = checkedItems(items), next = JSON.stringify({ version: 1, items: verified });
  try {
    if (storage.getItem(LAYOUT_LIBRARY_KEY) !== snapshot.revision || storage.getItem(LEGACY_LAYOUT_KEY) !== snapshot.legacyRevision)
      throw new Error('changed');
  } catch (error) {
    if (error.message === 'changed') throw new Error('阵型库已在其他窗口更改，请关闭后重新打开。');
    throw new Error('暂时无法读取阵型，未保存此次修改。');
  }
  try { storage.setItem(LAYOUT_LIBRARY_KEY, next); }
  catch { throw new Error('保存失败，已有阵型未改动。请检查本机存储后重试。'); }
  return { items: verified, revision: next, legacyRevision: snapshot.legacyRevision };
}
