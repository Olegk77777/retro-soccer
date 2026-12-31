// Сборка публичного пака из реального.
//
// Читает пак с реальной атрибутикой (data/packs/wc98-real), накладывает карту
// псевдонимов (data/packs/retro-legends/aliases.json) и пишет готовый публичный
// пак. Реальные составы остаются единственным источником истины: правим их —
// перезапускаем скрипт, публичный пак обновляется сам. Клубы из data/clubs98.json используют
// те же карточки и псевдонимы.
//
// Запуск:  node tools/build-anon-pack.mjs
//
// Скрипт НАМЕРЕННО падает, если у игрока нет псевдонима: молчаливая утечка
// реальной фамилии в публичный билд — ровно то, ради чего всё это затевалось.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clubPack } from './club-pack.mjs';
import { cupPack } from './cup-pack.mjs';
import { menPack, menText } from './men-pack.mjs';
import { auditTeam, researchBrief } from './scout.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACKS = resolve(ROOT, 'data/packs');
const TARGET = 'retro-legends';

const readJSON = (p) => JSON.parse(readFileSync(p, 'utf8'));
const writeJSON = (p, o) => writeFileSync(p, `${JSON.stringify(o, null, 2)}\n`);

const aliases = readJSON(resolve(PACKS, TARGET, 'aliases.json'));
const srcDir = resolve(PACKS, aliases.source);
const srcPack = readJSON(resolve(srcDir, 'pack.json'));

const missing = [];
const incomplete = [];

function anonTeam(side) {
  const team = readJSON(resolve(srcDir, srcPack.teams[side]));
  const problems=auditTeam(team);
  if (problems.length) incomplete.push(team.name, ...problems, ...researchBrief(team));
  const swap = aliases.teams[side];
  const {study, _состав, ...publicData}=team;

  return {
    ...publicData,
    name: swap.name,
    short: swap.short,
    kits: swap.kits,
    _комментарий: `Публичная версия: цвета и силуэт эпохи без эмблем, спонсоров и знаков производителя. Собрано автоматически из ${aliases.source} — руками не править, правь исходный пак и aliases.json.`,
    squad: team.squad.map((p) => {
      const alias = aliases.players[p.name];
      if (!alias) missing.push(`${swap.name}: ${p.name}`);
      const {study, ...publicPlayer}=p;
      return { ...publicPlayer, name: alias || p.name };
    }),
  };
}

const teams = { home: anonTeam('home'), away: anonTeam('away') };

// Проверяем обе стороны до первой записи. Черновик не заменяет живой состав.
if (incomplete.length) {
  console.error('Не закончено исследование команды. Сборка остановлена.\n'+incomplete.join('\n'));
  process.exit(1);
}
if (missing.length) {
  console.error('ОШИБКА: нет псевдонима для игроков — реальные фамилии попали бы в публичный пак:');
  missing.forEach((m) => console.error(`  • ${m}`));
  console.error('\nДобавь их в data/packs/retro-legends/aliases.json → players и запусти снова.');
  process.exit(1);
}

const {squads,cup}=cupPack(teams);
const reserves=readJSON(resolve(PACKS,TARGET,'reserves.json'));
const clubs=clubPack(cup,{...teams,...squads},reserves);
mkdirSync(resolve(PACKS,TARGET,'clubs'),{recursive:true});
for(const [id,team] of Object.entries(clubs.squads))writeJSON(resolve(PACKS,TARGET,'clubs/'+id+'.json'),team);
mkdirSync(resolve(PACKS, TARGET, 'teams'), { recursive: true });
writeJSON(resolve(PACKS, TARGET, 'teams/home.json'), teams.home);
writeJSON(resolve(PACKS, TARGET, 'teams/away.json'), teams.away);

for(const [id,squad] of Object.entries(squads))writeJSON(resolve(PACKS,TARGET,'teams/'+id+'.json'),squad);
const rosters=Object.fromEntries(cup.teams.map(t=>{
  const team=teams[t.file] || squads[t.id];
  return [t.id,{...team,bench:team.bench || reserves[t.file]}];
}));
writeFileSync(resolve(PACKS,TARGET,'men.json'),menText(menPack([...cup.teams,...clubs.catalog],{...rosters,...clubs.squads})));
writeJSON(resolve(PACKS, TARGET, 'pack.json'), {
  cup,
  clubs: clubs.catalog,
  id: aliases.id,
  title: aliases.title,
  licensing: 'clean',
  _licensing: 'clean = ни реальных фамилий, ни эмблем, ни марок спонсоров. Этот пак идёт в публичный релиз и в ролики на YouTube.',
  _собрано: `Автоматически из пака ${aliases.source} скриптом tools/build-anon-pack.mjs. Руками не править.`,
  venue: aliases.venue,
  teams: { home: 'teams/home.json', away: 'teams/away.json' },
  reserves: 'reserves.json',
  textures: {
    studio: aliases.textures.studio,
    boards: aliases.textures.boards,
    panels: aliases.textures.panels,
    ball: aliases.textures.ball,
    channelLogo: aliases.textures.channelLogo,
  },
});

console.log(`Готово: пак ${TARGET} собран из ${aliases.source}.`);
console.log('  сборных в Кубке мира',cup.teams.length);
console.log('  псевдонимов в дополнительных заявках',Object.values(squads).reduce((n,t)=>n+t.squad.length+t.bench.length,0));
console.log('  клубов в Лиге корон',clubs.catalog.length);
