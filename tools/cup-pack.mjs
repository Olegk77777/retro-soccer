// Заявки расширения хранятся по номеру футболки. У открытого пака
// нет запасного варианта с исторической фамилией при пропуске псевдонима.
import {readFileSync} from 'node:fs';
import {auditTeam} from './scout.mjs';
import {rate} from '../src/skills.js';
import {formation} from '../src/lineup.js';

const read=name=>JSON.parse(readFileSync(new URL('../data/'+name,import.meta.url),'utf8'));
const file=id=>'./textures/kits/legends-'+id+'.png';
const color=spec=>spec.split(' ')[0];
const mean=values=>Math.round(values.reduce((a,b)=>a+b,0)/values.length);

export function cupPack(base) {
  const catalog=read('cup98.json'), styles=read('styles.json').styles;
  const keepers=Object.entries(catalog.keepers).map(([id,s])=>({color:color(s),path:file('gk-'+id)}));
  const squads={};
  const teams=catalog.teams.map(entry=>{
    const {id,country,change}=entry;
    let team=base[entry.file];
    if(!team) {
      const raw=read('packs/wc98-real/teams/'+id+'.json');
      const issues=auditTeam(raw);
      if(issues.length)throw Error(country+' · '+issues.join(', '));
      const used=new Set();
      function player({study,name,...data}) {
        const alias=entry.aliases[data.number];
        if(!alias || alias===name || used.has(alias))throw Error(country+' · проверь псевдоним №'+data.number);
        used.add(alias);
        return {name:alias,...data};
      }
      team=squads[id]={name:entry.name,short:entry.short,flag:'./textures/tv/cup-'+id+'.svg',
        cover:raw.cover,style:raw.style,colors:{primary:color(entry.shirt),gk:keepers[0].color},
        kits:{home:file(id),goalkeeper:keepers[0].path},squad:raw.squad.map(player),bench:raw.bench.map(player)};
    }
    const {name,flag,short,colors,squad}=team;
    const plan=styles.find(s=>s.id===team.style).tactics;
    const line=positions=>mean(squad.filter(p=>positions.includes(p.profile.position)).map(p=>rate(p.skills,p.profile.position)));
    const star=squad.find(p=>p.number===team.cover);
    return {id,country,name,flag,short,colors,file:entry.file||id,change:{path:file(id+'-away'),color:color(change)},
      scheme:formation(plan),title:plan.title,description:plan.inPossession,star:star.name,number:star.number,
      attack:line(['ST','AM']),middle:line(['CM','DM','AM']),defence:line(['CB','FB','GK']),
      keeper:line(['GK']),spot:mean(squad.slice(1).map(p=>mean([p.skills.composure,p.skills.setPiece,p.skills.finishing])).sort((a,b)=>b-a).slice(0,5))};
  });
  return {squads,cup:{teams,keepers}};
}
