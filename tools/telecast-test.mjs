// Проверяем телеграфику отдельно от отрисовки игрового кадра.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { caption, clockText, goalMinute, featuredPlayer } from '../src/telecast.js';

test('фамилия в эфире сохраняет инициалы, пробел и дефис', () => {
  assert.equal(caption('Ж. БАЛЬЯНО'), 'Ж. Бальяно');
  assert.equal(caption('ВАН ДЕР САР'), 'Ван Дер Сар');
  assert.equal(caption('ЖАН-ПЬЕР'), 'Жан-Пьер');
});
test('страны в эфире сохраняют сокращения и читаются с заглавных букв', () => {
  assert.equal(caption('США'), 'США');
  assert.equal(caption('ЮАР'), 'ЮАР');
  assert.equal(caption('ЮЖНАЯ КОРЕЯ'), 'Южная Корея');
});
test('табло показывает игровые секунды, титр гола — идущую минуту', () => {
  assert.equal(clockText(0), '00:00');
  assert.equal(clockText(61.4), '01:01');
  assert.equal(clockText(89*60+59.9), '89:59');
  assert.equal(clockText(90*60), '90:00');
  assert.equal(clockText(91*60+12), '90+2′');
  assert.equal(goalMinute(0), '1′');
  assert.equal(goalMinute(59.8), '1′');
  assert.equal(goalMinute(60.5), '2′');
  assert.equal(goalMinute(90*60+1), '90+1′');
});
test('фигуры на обложке принадлежат выбранному паку, в обеих заявках по 11 человек', () => {
  for (const id of ['retro-legends', 'wc98-real']) {
    const read = file => JSON.parse(readFileSync(new URL('../data/packs/'+id+'/'+file, import.meta.url)));
    for (const path of Object.values(read('pack.json').teams)) {
      const team = read(path);
      assert.equal(team.squad.length,11);
      assert.equal(new Set(team.squad.map(p=>p.number)).size,11);
      assert.equal(featuredPlayer(team).number,team.cover);
      assert.ok(team.flag);
    }
  }
});
