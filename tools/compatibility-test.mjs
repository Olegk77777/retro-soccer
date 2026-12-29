// Поддерживаем только синтаксис текущей игры. Проверяем и новые стили,
// чтобы следующая правка не ломала старый WebKit незаметно.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fitCSS,menuCSS} from '../src/compatibility.js';

const read=path=>readFileSync(new URL('../'+path,import.meta.url),'utf8');
const html=read('index.html');
test('Старый Safari при повороте видит те же границы поля и ориентации',()=>{
  const sizes=fitCSS('@container (aspect-ratio < 5/4) or ((width < 890px) and (aspect-ratio < 3/2)) or (width < 560px) { .a { top:-2.2cqw; height:min(90cqh, 12px) } }');
  assert.match(sizes,/@media \(max-aspect-ratio: 5\/4\), \(max-width: 890px\) and \(max-aspect-ratio: 3\/2\), \(max-width: 560px\)/);
  assert.match(sizes,/calc\(-2.2 \* var\(--glass-w\)\)/);
  assert.match(sizes,/calc\(90 \* var\(--glass-h\)\)/);
  assert.match(fitCSS('@container (aspect-ratio >= 1/1) { a{margin:.5cqw} }'),/min-aspect-ratio: 1\/1/);
});

test('Запасная разметка охватывает всю игру и сохраняет адреса карт и шрифтов',()=>{
  const lists=[html.match(/<style>([\s\S]*?)<\/style>/)[1], ...[...html.matchAll(/<link rel="stylesheet" href="([^"?]+)/g)].map(m=>read(m[1]))];
  assert.ok(lists.length>=9);
  for(const css of lists) {
    const old=fitCSS(css);
    assert.doesNotMatch(menuCSS(old),/:has\(|:focus-visible/);
    assert.doesNotMatch(old,/@container|\bcq[wh]\b|\dcq[wh]|@media [^{]*(?:[<>]| or )|\.\.\/textures\//);
    assert.equal((old.match(/@media /g)||[]).length,(css.match(/@(?:media|container) /g)||[]).length);
  }
  assert.ok(lists.some(c=>fitCSS(c).includes('url(./textures/tv/arena.webp)')));
  assert.ok(lists.some(c=>fitCSS(c).includes('url(./textures/type/match98-air-bold.woff2)')));
});
test('В старом меню пауза и кнопки скрыты и при открытии нескольких панелей',()=>{
  const rule=menuCSS('#tv-screen:has(#settings.show,#sound-gate:not(.hide)) :is(#touch-pause,#touch-pad)');
  assert.equal(rule,'#tv-screen:is(.has-settings,.has-cover) :is(#touch-pause,#touch-pad)');
  assert.equal(menuCSS('#sound-gate:has(#screen-cover #key-full:not([hidden]))'),'#sound-gate:is(.has-key)');
});

test('В карте для игры и стенда нет синтаксиса, на котором останавливается старый WebKit',()=>{
  for(const page of [html,read('tools/model-preview.html')]) {
    const {imports}=JSON.parse(page.match(/<script type="importmap">([^<]+)<\/script>/)[1]);
    const core=imports['./vendor/three.core.js'];
    assert.match(core ?? '',/^\.\/vendor\/three\.core\.js\?v=/);
    for(const file of [...new Set([...Object.values(imports),'src/compatibility.js','tools/model-preview.js','vendor/es-module-shims.js'])]) {
      if(file.endsWith('/'))continue;
      const src=read(file.split('?')[0]);
      assert.doesNotMatch(src,/^\s*static\s*\{|Object\.hasOwn\(|\.at\(-1\)/m,file);
    }
  }
});

test('Все шесть флагов Three.js остались на прототипах и не попадают в данные экземпляра',async()=>{
  const core=await import('../vendor/three.core.js');
  for(const kind of ['Vector','Matrix'])for(const n of [2,3,4]){
    const name=kind+n,flag='is'+name;
    const value=new core[name]();
    assert.equal(value[flag],true);
    assert.equal(Object.prototype.hasOwnProperty.call(value,flag),false);
    assert.equal(Object.getPrototypeOf(value)[flag],true);
  }
});

test('Запасной загрузчик и его лицензия лежат рядом с движком',()=>{
  for(const page of [html,read('tools/model-preview.html')]) {
    assert.match(page,/HTMLScriptElement\.supports/);
    assert.match(page,/compatibility\.js\?v=/);
    assert.match(page,/"three": "\.\/vendor\/three\.module\.js"/);
  }
  assert.match(read('vendor/es-module-shims.js'),/ES Module Shims @version 2\.8\.4/);
  assert.match(read('vendor/es-module-shims.LICENSE.txt'),/Guy Bedford/);
});
