import SunCalc from 'suncalc';
import { dataEscritural, isoParaDiaNum, diaNumParaIso } from './luaCheia.mjs';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const LAT = -7.12;
const LON = -34.86;

// Meses pela lua cheia real (./luaCheia.mjs — cópia idêntica de src/lib/luaCheia.js do site):
//   lua cheia antes de 12:00 (horário de Brasília) → esse dia é o dia 1; a partir de 12:00 → o seguinte.
//   Anos de 13 meses: 6000 e a cada 3 anos. Mesma regra de src/lib/scripturalCalendar.js.
const isoToDayNum = isoParaDiaNum;
const dayNumToISO = diaNumParaIso;

export function checkDay(iso) {
  const { mes, dia: d } = dataEscritural(isoToDayNum(iso));

  if (d === 1) return { isRestDay: true, name: 'Lua Nova' };
  if ([8, 15, 22, 29].includes(d)) return { isRestDay: true, name: 'Shabbat' };

  if (mes === 1) {
    if (d === 14) return { isRestDay: true, name: 'Pesach', startsAtSunset: true };
    if (d === 21) return { isRestDay: true, name: 'Chag HaMatzot (último dia)' };
  }
  if (mes === 7) {
    if (d === 1)  return { isRestDay: true, name: 'Yom Teruah' };
    if (d === 10) return { isRestDay: true, name: 'Yom Kippur' };
    // Sukkot (15-21) é festa, mas com trabalho permitido: não pausa o monitor
  }
  return { isRestDay: false };
}

function scriptDayISO(now) {
  const utcNoon = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12, 0, 0));
  const sunrise = SunCalc.getTimes(utcNoon, LAT, LON).sunrise;
  const day = now < sunrise ? new Date(now.getTime() - MS_PER_DAY) : now;
  return {
    iso: `${day.getUTCFullYear()}-${String(day.getUTCMonth() + 1).padStart(2, '0')}-${String(day.getUTCDate()).padStart(2, '0')}`,
    day,
  };
}

export function isWorkingNow() {
  const now = new Date();
  const { iso, day } = scriptDayISO(now);
  const { isRestDay, startsAtSunset } = checkDay(iso);
  if (!isRestDay) return true;
  if (startsAtSunset) {
    const noon = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 12, 0, 0));
    return now < SunCalc.getTimes(noon, LAT, LON).sunset;
  }
  return false;
}

// Ms até a próxima mudança de estado (trabalho ↔ descanso)
export function msUntilNextTransition() {
  const now = new Date();
  const { iso, day } = scriptDayISO(now);
  const { isRestDay, startsAtSunset } = checkDay(iso);
  const noon = new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), 12, 0, 0));

  if (!isRestDay) {
    // Trabalho → fim do dia escritural = alvorada de amanhã
    const tomorrowNoon = new Date(noon.getTime() + MS_PER_DAY);
    const tomorrowSunrise = SunCalc.getTimes(tomorrowNoon, LAT, LON).sunrise;
    return Math.max(tomorrowSunrise.getTime() - now.getTime(), 60000);
  }

  if (startsAtSunset) {
    const sunset = SunCalc.getTimes(noon, LAT, LON).sunset;
    if (now < sunset) return sunset.getTime() - now.getTime(); // ainda trabalhando, muda no pôr do sol
  }

  // Descanso → encontra o primeiro dia útil futuro
  let dayNum = isoToDayNum(iso);
  while (checkDay(dayNumToISO(++dayNum)).isRestDay) { /* avança */ }
  const resumeNoon = new Date(dayNum * MS_PER_DAY + 12 * 3600000);
  const resumeSunrise = SunCalc.getTimes(resumeNoon, LAT, LON).sunrise;
  return Math.max(resumeSunrise.getTime() - now.getTime(), 60000);
}
