import test from 'node:test';
import assert from 'node:assert/strict';
import { randomLayout } from '../dist/engine.js';
import { LAYOUT_LIBRARY_KEY as KEY, LEGACY_LAYOUT_KEY as OLD, readLayoutLibrary, changeLayoutLibrary, copyLayout } from '../dist/layout-library.js';

function storage(entries=[]) {
  const values=new Map(entries);
  return {values,getItem:key=>values.get(key)??null,setItem:(key,value)=>values.set(key,value)};
}
test('legacy formation is readable, migrates alongside a new entry, and retains its original slot',()=>{
  const legacy=randomLayout('human'),raw=JSON.stringify(legacy),s=storage([[OLD,raw]]),initial=readLayoutLibrary(s);
  assert.equal(initial.items[0].name,'原有阵型');assert.deepEqual(initial.items[0].board,legacy);assert.equal(s.getItem(KEY),null);
  const next=changeLayoutLibrary(s,initial,{type:'add',name:' 前线 ',board:randomLayout('human')},()=> 'second');
  assert.equal(next.items.length,2);assert.equal(next.items[1].name,'前线');assert.equal(s.getItem(OLD),raw);
  assert.deepEqual(readLayoutLibrary(s),next);
});
test('failed migration leaves legacy and missing new slot intact and is retryable',()=>{
  const raw=JSON.stringify(randomLayout('human')),s=storage([[OLD,raw]]),state=readLayoutLibrary(s),set=s.setItem;
  s.setItem=()=>{throw Error('quota')};
  assert.throws(()=>changeLayoutLibrary(s,state,{type:'add',name:'备用',board:randomLayout('human')}),/保存失败/);
  assert.equal(s.getItem(OLD),raw);assert.equal(s.getItem(KEY),null);assert.equal(state.items.length,1);
  s.setItem=set;assert.equal(changeLayoutLibrary(s,state,{type:'add',name:'备用',board:randomLayout('human')}).items.length,2);
});
test('duplicate names cannot overwrite an entry; updating is explicit and preserves its identity',()=>{
  const s=storage();let state=changeLayoutLibrary(s,readLayoutLibrary(s),{type:'add',name:'Alpha',board:randomLayout('human')},()=> 'alpha');
  const raw=s.getItem(KEY);
  assert.throws(()=>changeLayoutLibrary(s,state,{type:'add',name:' alpha ',board:randomLayout('human')}),/同名/);assert.equal(s.getItem(KEY),raw);
  const updated=randomLayout('human');state=changeLayoutLibrary(s,state,{type:'update',id:'alpha',name:'改进阵型',board:updated});
  assert.equal(state.items.length,1);assert.equal(state.items[0].id,'alpha');assert.deepEqual(state.items[0].board,updated);
});
test('20 entry limit allows explicit updates and deletion, with no eviction',()=>{
  const s=storage(),board=randomLayout('human');let state=readLayoutLibrary(s);
  for(let i=0;i<20;i++)state=changeLayoutLibrary(s,state,{type:'add',name:`阵型${i}`,board},()=>String(i));
  const raw=s.getItem(KEY);assert.throws(()=>changeLayoutLibrary(s,state,{type:'add',name:'第21套',board}),/20 套/);assert.equal(s.getItem(KEY),raw);
  state=changeLayoutLibrary(s,state,{type:'update',id:'19',name:'已更新',board});assert.equal(state.items.length,20);
  state=changeLayoutLibrary(s,state,{type:'remove',id:'0'});assert.equal(state.items.length,19);
  state=changeLayoutLibrary(s,state,{type:'add',name:'新阵型',board},()=> 'new');assert.equal(state.items.length,20);
});
test('failed update and delete preserve both persisted and in-memory entries',()=>{
  const s=storage();const state=changeLayoutLibrary(s,readLayoutLibrary(s),{type:'add',name:'保留',board:randomLayout('human')},()=> 'a');
  const raw=s.getItem(KEY),before=structuredClone(state);s.setItem=()=>{throw Error('quota')};
  for(const change of [{type:'update',id:'a',name:'替换',board:randomLayout('human')},{type:'remove',id:'a'}]){
    assert.throws(()=>changeLayoutLibrary(s,state,change),/保存失败/);assert.equal(s.getItem(KEY),raw);assert.deepEqual(state,before);
  }
});
test('invalid or foreign-side boards, names and corrupt library are rejected without writing',()=>{
  for(const value of ['', ' '.repeat(3),'字'.repeat(25),'换\n行']){
    const s=storage();assert.throws(()=>changeLayoutLibrary(s,readLayoutLibrary(s),{type:'add',name:value,board:randomLayout('human')}),/名称/);assert.equal(s.getItem(KEY),null);
  }
  for(const board of [Array(60).fill(null),randomLayout('ai'),(()=>{const b=randomLayout('human');b[0]={id:'extra',type:'flag',side:'ai'};return b;})()])assert.throws(()=>copyLayout(board),/合法/);
  for(const raw of ['{bad',JSON.stringify({version:2,items:[]}),JSON.stringify({version:1,items:[{id:'a',name:'坏阵型',board:[]} ]})]){
    const s=storage([[KEY,raw],[OLD,JSON.stringify(randomLayout('human'))]]);assert.throws(()=>readLayoutLibrary(s),/原数据已保留/);assert.equal(s.getItem(KEY),raw);
  }
});
test('unreadable storage and malformed legacy slot fail closed',()=>{
  assert.throws(()=>readLayoutLibrary({getItem(){throw Error('denied')}}),/读取/);
  const s=storage([[OLD,'{broken']]);assert.throws(()=>readLayoutLibrary(s),/原数据已保留/);assert.equal(s.getItem(KEY),null);assert.equal(s.getItem(OLD),'{broken');
});
test('deleted migrated legacy entry does not reappear and legacy bytes are preserved',()=>{
  const raw=JSON.stringify(randomLayout('human')),s=storage([[OLD,raw]]);
  changeLayoutLibrary(s,readLayoutLibrary(s),{type:'remove',id:'legacy'});
  assert.equal(readLayoutLibrary(s).items.length,0);assert.equal(s.getItem(OLD),raw);
});
test('stale dialog cannot overwrite newer stored library or legacy change',()=>{
  const s=storage(),state=readLayoutLibrary(s),change={type:'add',name:'阵型',board:randomLayout('human')};
  changeLayoutLibrary(s,state,change);const raw=s.getItem(KEY);
  assert.throws(()=>changeLayoutLibrary(s,state,change),/其他窗口/);assert.equal(s.getItem(KEY),raw);
  const current=readLayoutLibrary(s);s.setItem(OLD,JSON.stringify(randomLayout('human')));
  assert.throws(()=>changeLayoutLibrary(s,current,{...change,name:'其他'}),/其他窗口/);assert.equal(s.getItem(KEY),raw);
});
test('saved layouts and read results do not alias the live board',()=>{
  const board=randomLayout('human'),s=storage();const state=changeLayoutLibrary(s,readLayoutLibrary(s),{type:'add',name:'独立',board});
  board[30].type='bomb';assert.notDeepEqual(state.items[0].board,board);
  state.items[0].board[30]=null;assert.equal(readLayoutLibrary(s).items[0].board.filter(Boolean).length,25);
});
