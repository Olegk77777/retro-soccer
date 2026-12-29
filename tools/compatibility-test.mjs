// Поддерживаем только синтаксис текущей игры. Проверяем и новые стили,
// чтобы следующая правка не ломала старый WebKit незаметно.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fitCSS} from '../src/compatibility.js';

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
    assert.doesNotMatch(old,/@container|\bcq[wh]\b|\dcq[wh]|@media [^{]*(?:[<>]| or )|\.\.\/textures\//);
    assert.equal((old.match(/@media /g)||[]).length,(css.match(/@(?:media|container) /g)||[]).length);
  }
  assert.ok(lists.some(c=>fitCSS(c).includes('url(./textures/tv/cover.svg)')));
  assert.ok(lists.some(c=>fitCSS(c).includes('url(./textures/type/match98-air-bold.woff2)')));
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
