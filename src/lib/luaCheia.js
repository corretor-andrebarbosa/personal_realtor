/**
 * Calendário Celestial — motor astronômico (meses pela lua cheia real).
 *
 * Regra do dia 1 (confirmada por André em "30/11/2026"):
 *   a lua fica cheia ANTES de 12:00 no horário de Brasília (UTC−3)
 *     → esse mesmo dia é o dia 1 do mês;
 *   a lua fica cheia a partir de 12:00
 *     → o dia seguinte é o dia 1.
 *   Bate com as datas já confirmadas: ano 6000 = "13/04/2025", ano 6001 = "02/05/2026"
 *   e mês 8 de 6001 = "24/11/2026" (lua cheia às 11:54).
 *
 * Anos de 13 meses (mesma regra do site de referência): 6000 e, a partir dele,
 * a cada 3 anos (6003, 6006 …; para trás 5997, 5994 …). Os demais têm 12 meses.
 * O tamanho de cada mês (29 ou 30 dias) sai da distância entre duas luas cheias.
 *
 * Lua cheia: Jean Meeus, "Astronomical Algorithms", cap. 49 (erro típico de segundos;
 * conferido contra efemérides de alta precisão). Sem dependências: roda no navegador,
 * no Node e em Workers.
 *
 * "Número do dia" (diaNum) = dias desde "01/01/1970" contados pela data do calendário
 * civil (o mesmo que Math.floor(Date.UTC(a, m - 1, d) / 86400000)).
 */

const DIA_MS = 86400000;
const HORA_MS = 3600000;
const RAD = Math.PI / 180;

/** Diferença do horário de Brasília para o UTC (fixa: o Brasil não tem horário de verão). */
export const FUSO_BRASILIA_MS = -3 * HORA_MS;
/** Hora (no horário de Brasília) que divide a regra: antes dela, o próprio dia é o dia 1. */
export const HORA_CORTE = 12;

/** k de Meeus da lua cheia que abre o ano 6000 ("12/04/2025" 21:22 → dia 1 = "13/04/2025"). */
const K_6000 = 312.5;
const ANO_BASE = 6000;

// ΔT (TT − UT) em segundos — polinômios de Espenak & Meeus (NASA, 2006).
function deltaT(ano) {
    const y = ano;
    let t;
    if (y < -500 || y >= 2150) {
        const u = (y - 1820) / 100;
        return -20 + 32 * u * u;
    }
    if (y < 500) {
        const u = y / 100;
        return 10583.6 - 1014.41 * u + 33.78311 * u ** 2 - 5.952053 * u ** 3
            - 0.1798452 * u ** 4 + 0.022174192 * u ** 5 + 0.0090316521 * u ** 6;
    }
    if (y < 1600) {
        const u = (y - 1000) / 100;
        return 1574.2 - 556.01 * u + 71.23472 * u ** 2 + 0.319781 * u ** 3
            - 0.8503463 * u ** 4 - 0.005050998 * u ** 5 + 0.0083572073 * u ** 6;
    }
    if (y < 1700) { t = y - 1600; return 120 - 0.9808 * t - 0.01532 * t ** 2 + t ** 3 / 7129; }
    if (y < 1800) {
        t = y - 1700;
        return 8.83 + 0.1603 * t - 0.0059285 * t ** 2 + 0.00013336 * t ** 3 - t ** 4 / 1174000;
    }
    if (y < 1860) {
        t = y - 1800;
        return 13.72 - 0.332447 * t + 0.0068612 * t ** 2 + 0.0041116 * t ** 3 - 0.00037436 * t ** 4
            + 0.0000121272 * t ** 5 - 0.0000001699 * t ** 6 + 0.000000000875 * t ** 7;
    }
    if (y < 1900) {
        t = y - 1860;
        return 7.62 + 0.5737 * t - 0.251754 * t ** 2 + 0.01680668 * t ** 3
            - 0.0004473624 * t ** 4 + t ** 5 / 233174;
    }
    if (y < 1920) {
        t = y - 1900;
        return -2.79 + 1.494119 * t - 0.0598939 * t ** 2 + 0.0061966 * t ** 3 - 0.000197 * t ** 4;
    }
    if (y < 1941) { t = y - 1920; return 21.2 + 0.84493 * t - 0.0761 * t ** 2 + 0.0020936 * t ** 3; }
    if (y < 1961) { t = y - 1950; return 29.07 + 0.407 * t - t ** 2 / 233 + t ** 3 / 2547; }
    if (y < 1986) { t = y - 1975; return 45.45 + 1.067 * t - t ** 2 / 260 - t ** 3 / 718; }
    if (y < 2005) {
        t = y - 2000;
        return 63.86 + 0.3345 * t - 0.060374 * t ** 2 + 0.0017275 * t ** 3
            + 0.000651814 * t ** 4 + 0.00002373599 * t ** 5;
    }
    if (y < 2050) { t = y - 2000; return 62.92 + 0.32217 * t + 0.005589 * t ** 2; }
    const u = (y - 1820) / 100;
    return -20 + 32 * u * u - 0.5628 * (2150 - y);
}

const CORRECOES_PLANETARIAS = [
    // [constante, coef. de k, coeficiente da correção] (A1 tem termo em T², tratado à parte)
    [251.88, 0.016321, 0.000165], [251.83, 26.651886, 0.000164], [349.42, 36.412478, 0.000126],
    [84.66, 18.206239, 0.00011], [141.74, 53.303771, 0.000062], [207.14, 2.453732, 0.00006],
    [154.84, 7.30686, 0.000056], [34.52, 27.261239, 0.000047], [207.19, 0.121824, 0.000042],
    [291.34, 1.844379, 0.00004], [161.72, 24.198154, 0.000037], [239.56, 25.513099, 0.000035],
    [331.55, 3.592518, 0.000023],
];

/** Instante (ms UTC) da lua cheia de índice k (k = n + 0,5; Meeus). */
export function instanteLuaCheia(k) {
    const T = k / 1236.85;
    const T2 = T * T, T3 = T2 * T, T4 = T3 * T;
    let jde = 2451550.09766 + 29.530588861 * k + 0.00015437 * T2 - 0.00000015 * T3 + 0.00000000073 * T4;
    const E = 1 - 0.002516 * T - 0.0000074 * T2;
    const M = (2.5534 + 29.1053567 * k - 0.0000014 * T2 - 0.00000011 * T3) * RAD;
    const Mp = (201.5643 + 385.81693528 * k + 0.0107582 * T2 + 0.00001238 * T3 - 0.000000058 * T4) * RAD;
    const F = (160.7108 + 390.67050284 * k - 0.0016118 * T2 - 0.00000227 * T3 + 0.000000011 * T4) * RAD;
    const Om = (124.7746 - 1.56375588 * k + 0.0020672 * T2 + 0.00000215 * T3) * RAD;
    const s = Math.sin;
    jde += -0.40614 * s(Mp) + 0.17302 * E * s(M) + 0.01614 * s(2 * Mp) + 0.01043 * s(2 * F)
        + 0.00734 * E * s(Mp - M) - 0.00515 * E * s(Mp + M) + 0.00209 * E * E * s(2 * M)
        - 0.00111 * s(Mp - 2 * F) - 0.00057 * s(Mp + 2 * F) + 0.00056 * E * s(2 * Mp + M)
        - 0.00042 * s(3 * Mp) + 0.00042 * E * s(M + 2 * F) + 0.00038 * E * s(M - 2 * F)
        - 0.00024 * E * s(2 * Mp - M) - 0.00017 * s(Om) - 0.00007 * s(Mp + 2 * M)
        + 0.00004 * s(2 * Mp - 2 * F) + 0.00004 * s(3 * M) + 0.00003 * s(Mp + M - 2 * F)
        + 0.00003 * s(2 * Mp + 2 * F) - 0.00003 * s(Mp + M + 2 * F) + 0.00003 * s(Mp - M + 2 * F)
        - 0.00002 * s(Mp - M - 2 * F) - 0.00002 * s(3 * Mp + M) + 0.00002 * s(4 * Mp);
    jde += 0.000325 * s((299.77 + 0.107408 * k - 0.009173 * T2) * RAD);
    for (const [a, b, c] of CORRECOES_PLANETARIAS) jde += c * s((a + b * k) * RAD);
    const ms = (jde - 2440587.5) * DIA_MS;
    return ms - deltaT(2000 + k / 12.3685) * 1000;
}

/** diaNum do dia 1 do mês aberto pela lua cheia k (regra do meio-dia, horário de Brasília). */
export function diaUmDaLua(k) {
    return Math.floor((instanteLuaCheia(k) + FUSO_BRASILIA_MS + (24 - HORA_CORTE) * HORA_MS) / DIA_MS);
}

/** Ano de 13 meses? 6000, 6003, 6006 … (e 5997, 5994 … para trás). */
export function anoTem13Meses(ano) {
    return (((ano - ANO_BASE) % 3) + 3) % 3 === 0;
}

export function mesesNoAno(ano) {
    return anoTem13Meses(ano) ? 13 : 12;
}

/** Quantos meses existem do início do ano 6000 até o início de `ano` (negativo antes de 6000). */
function mesesAteOAno(ano) {
    return 12 * (ano - ANO_BASE) + Math.floor((ano - ANO_BASE - 1) / 3) + 1;
}

function kDoMes(ano, mes) {
    return K_6000 + mesesAteOAno(ano) + (mes - 1);
}

/** Início (diaNum), tamanho e lua cheia de um mês escritural. */
export function mesEscritural(ano, mes) {
    const k = kDoMes(ano, mes);
    const inicio = diaUmDaLua(k);
    return { ano, mes, inicio, tamanho: diaUmDaLua(k + 1) - inicio, luaCheia: instanteLuaCheia(k) };
}

/** diaNum do dia 1 do mês 1 do ano. */
export function inicioDoAno(ano) {
    return diaUmDaLua(kDoMes(ano, 1));
}

const SINODICO = 29.530588861;
const DIA1_6000 = diaUmDaLua(K_6000);

/** Converte um diaNum na data escritural { ano, mes, dia, tamanho, inicio }. */
export function dataEscritural(diaNum) {
    let k = K_6000 + Math.floor((diaNum - DIA1_6000) / SINODICO);
    while (diaUmDaLua(k) > diaNum) k -= 1;
    while (diaUmDaLua(k + 1) <= diaNum) k += 1;
    const n = k - K_6000;
    let ano = ANO_BASE + Math.floor((n * 3) / 37);
    while (mesesAteOAno(ano) > n) ano -= 1;
    while (mesesAteOAno(ano + 1) <= n) ano += 1;
    const inicio = diaUmDaLua(k);
    return {
        ano,
        mes: n - mesesAteOAno(ano) + 1,
        dia: diaNum - inicio + 1,
        tamanho: diaUmDaLua(k + 1) - inicio,
        inicio,
    };
}

/** diaNum de uma data escritural (o dia é limitado ao tamanho do mês). */
export function diaNumDe(ano, mes, dia) {
    const m = mesEscritural(ano, mes);
    return m.inicio + Math.min(Math.max(dia, 1), m.tamanho) - 1;
}

// Utilidades de data (datas civis, sem fuso).
export function isoParaDiaNum(iso) {
    const [a, m, d] = String(iso).slice(0, 10).split('-').map(Number);
    return Math.floor(Date.UTC(a, m - 1, d) / DIA_MS);
}

export function diaNumParaIso(n) {
    return new Date(n * DIA_MS).toISOString().slice(0, 10);
}
