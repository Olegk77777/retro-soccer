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
  for(const id of 'difficulty duration tempo assist pass-assist radar auto-moves stick-moves kit weather light conditions roof sky shade wear pitch-pattern pyro angle far voice crowd field ref channel sharp exposure contrast color gain'.split(' '))
    assert.ok(settings.includes('id="set-'+id+'"'),id);
});
test('У 3D-стенда и матча одинаковые версии модулей',()=>{
  assert.deepEqual(imports('index.html'),imports('tools/model-preview.html'));
});
