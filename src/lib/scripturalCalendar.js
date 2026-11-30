/**
 * Calendário Escritural Celestial — dias de descanso do site (modo manutenção).
 * Referência: https://github.com/yashraal/celestial-calendar-clock-converter-c4
 *
 * Meses pela lua cheia REAL (src/lib/luaCheia.js), regra confirmada por André em "30/11/2026":
 *   lua cheia antes de 12:00 (horário de Brasília) → esse mesmo dia é o dia 1;
 *   lua cheia a partir de 12:00                     → o dia seguinte é o dia 1.
 *   Cada mês tem 29 ou 30 dias, conforme a distância entre duas luas cheias.
 *   (Antes era uma conta fixa — mês ímpar 30 dias, par 29 — que já tinha
 *   atrasado um dia: marcava "25/11/2026" como dia 1 do mês 8, e não "24/11/2026".)
 *
 * Anos de 13 meses: 6000 e, a partir dele, a cada 3 anos (6003, 6006 …), como no site de referência.
 * Datas conferidas: ano 6000 = "13/04/2025", ano 6001 = "02/05/2026", mês 8 de 6001 = "24/11/2026".
 *
 * Dias que ativam o descanso:
 *   Lua Nova : dia 1 de cada mês
 *   Shabbat  : dias 8, 15, 22 e 29 de cada mês
 *   Festas   : Pesach (14/1), Chag HaMatzot último dia (21/1),
 *              Yom Teruah (1/7), Yom Kippur (10/7)
 *   Sukkot (15-21/7) é uma festa, mas não fecha a plataforma durante toda a semana.
 */

import SunCalc from 'suncalc';
import { dataEscritural, isoParaDiaNum, diaNumParaIso } from './luaCheia.js';

const MS_PER_DAY = 24 * 60 * 60 * 1000;

// Coordenadas de João Pessoa, PB
const LAT = -7.12;
const LON = -34.86;

const isoToDayNum = isoParaDiaNum;
const dayNumToISO = diaNumParaIso;

// ─── API pública ───────────────────────────────────────────────────────────

/**
 * Data escritural de uma data civil ISO ("AAAA-MM-DD").
 * @returns {{ year: number, month: number, day: number, monthLength: number }}
 */
export function getScripturalDate(iso) {
    const r = dataEscritural(isoToDayNum(iso));
    return { year: r.ano, month: r.mes, day: r.dia, monthLength: r.tamanho };
}

/**
 * Verifica se uma data ISO (UTC) é dia de descanso escritural.
 */
export function checkDay(iso) {
    const { month, day: dayInMonth } = getScripturalDate(iso);

    // Lua Nova (Dia 1)
    if (dayInMonth === 1) {
        return { isRestDay: true, name: 'Lua Nova (Rosh Chodesh)' };
    }

    // Shabbat semanal
    if ([8, 15, 22, 29].includes(dayInMonth)) {
        return { isRestDay: true, name: 'Shabbat' };
    }

    // Festas do Mês 1 (Abib)
    if (month === 1) {
        if (dayInMonth === 14) return { isRestDay: true, name: 'Pesach', startsAtSunset: true };
        if (dayInMonth === 21) return { isRestDay: true, name: 'Chag HaMatzot (último dia)' };
    }

    // Festas do Mês 7
    if (month === 7) {
        if (dayInMonth === 1)  return { isRestDay: true, name: 'Yom Teruah' };
        // Yom Kippur: começa no pôr do sol do Dia 9 e termina no pôr do sol do Dia 10
        if (dayInMonth === 10) return { isRestDay: true, name: 'Yom Kippur', startsAtPrevDaySunset: true, endsAtSunset: true };
    }

    return { isRestDay: false };
}

/**
 * Retorna a data/hora em que o período de descanso termina.
 * - endsAtSunset (ex.: Yom Kippur Dia 10): termina no PÔR DO SOL do próprio dia.
 * - startsAtSunset (ex.: Pesach Dia 14): termina na ALVORADA do dia seguinte.
 * - Demais dias: termina na ALVORADA do dia seguinte ao último dia de descanso.
 */
export function getRestPeriodEnd(iso, lat = LAT, lon = LON) {
    const startDay = checkDay(iso);
    let dayNum = isoToDayNum(iso);

    // Avança enquanto o próximo dia também for de descanso
    while (true) {
        const nextISO = dayNumToISO(dayNum + 1);
        if (!checkDay(nextISO).isRestDay) break;
        dayNum++;
    }

    // Dias que terminam no pôr do sol do próprio dia (ex.: Yom Kippur Dia 10)
    if (startDay.endsAtSunset) {
        const lastDayNoon = new Date(dayNum * MS_PER_DAY + 12 * 3600 * 1000);
        return SunCalc.getTimes(lastDayNoon, lat, lon).sunset;
    }

    // Alvorada do dia seguinte ao último dia de descanso
    const nextDayNoon = new Date((dayNum + 1) * MS_PER_DAY + 12 * 3600 * 1000);
    return SunCalc.getTimes(nextDayNoon, lat, lon).sunrise;
}

/**
 * Status escritural atual (assíncrono).
 * O dia escritural começa na alvorada; antes dela ainda é o dia anterior.
 */
export async function getTodayStatus() {
    const now = new Date();

    // Tenta obter coordenadas reais do visitante
    let lat = LAT, lon = LON;
    try {
        if (typeof navigator !== 'undefined' && navigator.geolocation) {
            const pos = await new Promise((resolve, reject) =>
                navigator.geolocation.getCurrentPosition(resolve, reject, {
                    timeout: 4000,
                    maximumAge: 3600000,
                    enableHighAccuracy: false,
                })
            );
            lat = pos.coords.latitude;
            lon = pos.coords.longitude;
        }
    } catch { /* usa coordenadas padrão */ }

    // Alvorada do dia UTC atual (calculada ao meio-dia UTC para evitar ambiguidade)
    const utcNoon = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 12, 0, 0));
    const todaySunrise = SunCalc.getTimes(utcNoon, lat, lon).sunrise;

    // Antes da alvorada → dia escritural ativo ainda é o anterior
    const scriptDay = now < todaySunrise
        ? new Date(now.getTime() - MS_PER_DAY)
        : now;

    const iso = [
        scriptDay.getUTCFullYear(),
        String(scriptDay.getUTCMonth() + 1).padStart(2, '0'),
        String(scriptDay.getUTCDate()).padStart(2, '0'),
    ].join('-');

    const { isRestDay, name, startsAtSunset, endsAtSunset } = checkDay(iso);

    const scriptDayNoon = new Date(Date.UTC(
        scriptDay.getUTCFullYear(),
        scriptDay.getUTCMonth(),
        scriptDay.getUTCDate(),
        12, 0, 0
    ));

    if (!isRestDay) {
        // Noite anterior a dias que começam no pôr do sol do dia anterior (ex.: Yom Kippur)
        // Estamos ainda no Dia 9 escritural mas após o pôr do sol → já é Kippur
        const nextISO = dayNumToISO(isoToDayNum(iso) + 1);
        const next = checkDay(nextISO);
        if (next.isRestDay && next.startsAtPrevDaySunset) {
            const todaySunset = SunCalc.getTimes(scriptDayNoon, lat, lon).sunset;
            if (now >= todaySunset) {
                // endsAt = pôr do sol do Dia 10 (próximo dia de descanso)
                const nextDayNum = isoToDayNum(nextISO);
                const nextNoon = new Date(nextDayNum * MS_PER_DAY + 12 * 3600 * 1000);
                return { isRestDay: true, name: next.name, endsAt: SunCalc.getTimes(nextNoon, lat, lon).sunset };
            }
        }
        return { isRestDay: false };
    }

    // Dias que terminam no pôr do sol do próprio dia (ex.: Yom Kippur Dia 10)
    // Após o pôr do sol do Dia 10 → plataforma volta
    if (endsAtSunset) {
        const todaySunset = SunCalc.getTimes(scriptDayNoon, lat, lon).sunset;
        if (now >= todaySunset) return { isRestDay: false };
    }

    // Dias que só entram em descanso a partir do pôr do sol do próprio dia (ex.: Pesach Dia 14)
    // Antes do pôr do sol do Dia 14 → plataforma disponível
    if (startsAtSunset) {
        const todaySunset = SunCalc.getTimes(scriptDayNoon, lat, lon).sunset;
        if (now < todaySunset) return { isRestDay: false };
    }

    return { isRestDay: true, name, endsAt: getRestPeriodEnd(iso, lat, lon) };
}
