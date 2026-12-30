// У меню свой вход, без зависимости от WebGL и модели игрока.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read=file=>readFileSync(new URL('../'+file,import.meta.url),'utf8');
const html=read('index.html');
const imports=file=>JSON.parse(read(file).match(/<script type="importmap">([^<]+)<\/script>/)[1]).imports;

test('Стартовый экран отвечает до загрузки движка и данных матча',()=>{
  assert.match(html,/const entry='\.\/src\/lobby\.js\?v=/);
  const files=new Set();
  function visit(file) {
    if(files.has(file))return;
    files.add(file);
    const source=read('src/'+file);
    assert.doesNotMatch(source,/from ['"]three|^\s*import .*['"].*\/(config|pack|player|difficulty|main|match)\.js['"]/m,file);
    for(const [,dep] of source.matchAll(/^import .*?from ['"]\.\/(.*?)['"]/gm)) visit(dep);
  }
  visit('lobby.js');
  assert.match(read('src/lobby.js'),/import\(['"]\.\/main\.js['"]\)/);
  for(const file of files) assert.ok(imports('index.html')['./src/'+file],file);
});
test('При открытом выборе сборных подготовка матча ждёт выхода к паре',async()=>{
  const {afterPicker}=await import('../src/warmup.js');
  const panel=new EventTarget();
  panel.hidden=false;
  let starts=0;
  const ready=afterPicker(panel).then(()=>starts++);
  panel.dispatchEvent(new Event('click'));
  await Promise.resolve();
  assert.equal(starts,0);
  panel.hidden=true;
  panel.dispatchEvent(new Event('close'));
  panel.dispatchEvent(new Event('close'));
  await ready;
  assert.equal(starts,1);
  assert.equal(afterPicker(panel),undefined);
});
test('При смене версии меню предзагрузка использует тот же адрес модели, что и матч',()=>{
  const [,model]=read('src/player.js').match(/loadAsync\('([^']+player\.glb\?v=[\w-]+)'\)/);
  assert.ok(read('src/lobby.js').includes("model.href='"+model+"'"));
  assert.ok(readFileSync(new URL('../'+model,import.meta.url)).length>0);
});
test('Старт, звук, выбор стороны и длительность имеют один источник значения',()=>{
  const ids=[...html.matchAll(/\sid="([^"]+)"/g)].map(m=>m[1]);
  assert.equal(new Set(ids).size,ids.length);
  for(const id of ['sg-yes','sg-sound','sg-penalties','sg-settings','set-duration','side-modes','settings-close','key-full'])
    assert.ok(ids.includes(id),id);
  for(const id of html.matchAll(/\s(?:aria-controls|for)="([^"]+)"/g))assert.ok(ids.includes(id[1]),id[1]);
});
test('Настройки и управление разделены, все регуляторы остались доступны',()=>{
  const settings=html.slice(html.indexOf('id="settings"'),html.indexOf('id="hint"'));
  const panels=[...settings.matchAll(/data-panel="([a-z-]+)"/g)].map(m=>m[1]);
  assert.deepEqual([...settings.matchAll(/data-page="([a-z-]+)"/g)].map(m=>m[1]),panels);
  assert.equal(new Set(panels).size,panels.length);
  assert.ok(panels.includes('guide')&&panels.includes('sound')&&panels.includes('stadium'));
  for(const id of 'difficulty duration tempo assist pass-assist radar auto-moves stick-moves kit weather light conditions roof sky shade wear pitch-pattern pyro angle far voice crowd field ref channel sharp fps exposure contrast color gain'.split(' '))
    assert.ok(settings.includes('id="set-'+id+'"'),id);
});
test('Новый переключатель и новый приём добавляются одной строкой данных',async()=>{
  globalThis.document??={getElementById:()=>null};
  const {flags}=await import('../src/settings.js');
  const {moves}=await import('../src/guide.js');
  const used=new Set([...html.matchAll(/\sid="set-([^"]+)"/g)].map(m=>m[1]));
  for(const [page,id,name,about] of flags){
    assert.ok(html.includes('id="options-'+page+'"'),page);
    assert.ok(!used.has(id) && name && about,id);
    used.add(id);
  }
  for(const [topic,rows] of Object.entries(moves)){
    assert.equal(new Set(rows.map(r=>r[0])).size,rows.length,topic);
    for(const row of rows){
      assert.equal(row.length,4,row[0]);
      assert.ok(row.slice(1).some(Boolean),row[0]);
    }
  }
});
test('Телевизор остаётся выбором по умолчанию, экран переключается на обложке и в паузе',()=>{
  assert.match(html,/id="screen-mode"[^>]*>\s*<button[^>]*value="tv"/);
  assert.match(read('src/display.js'),/read\('cabinet'\) \|\| \(read\('fullscreen'\)==='1'\?'0':'1'\)/);
  for(const id of ['screen-cover','screen-settings','screen-pause'])assert.ok(html.includes('id="'+id+'"'),id);
});
test('У 3D-стенда и матча одинаковые версии модулей',()=>{
  assert.deepEqual(imports('index.html'),imports('tools/model-preview.html'));
});
