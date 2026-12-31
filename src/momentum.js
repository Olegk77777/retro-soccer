// Настрой команды. После гола, сейва, штанги и отбора она пару минут играет
// смелее и аккуратнее, трибуна отвечает громче. Действует только на игроков
// компьютера: управлению, скорости и ударам человека он не помогает и не мешает.
import { CONFIG } from './config.js';

const M = CONFIG.match.momentum;
const add = (team, k) => { team.mood = Math.max(-1, Math.min(1, (team.mood || 0) + k)); };

export function stir(team, kind) {
  if (!M.enabled || !team) return;
  add(team, M[kind]);
  if (kind === 'goal') add(team.match.otherTeam(team), M.conceded);
}

// Досада проходит быстрее подъёма, иначе один пропущенный гол тянул бы второй.
export function settle(team, dt) {
  const minutes = dt*CONFIG.match.gameMinutes/(60*CONFIG.match.realMinutes);
  team.mood = (team.mood || 0)*Math.pow(.5, minutes/(team.mood < 0 ? M.halfLow : M.half));
}

export const moodOf = p => p.team?.match?.controlled === p ? 0 : p.team?.mood || 0;

// Громкость трибун: свои заводятся, когда атакует команда на подъёме.
export const roar = team => 1 + (team?.mood || 0)*M.roar;
