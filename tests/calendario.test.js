// Calendário escritural: meses pela lua cheia real (regra do meio-dia, horário de Brasília).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import SunCalc from 'suncalc';
import { checkDay, getScripturalDate, getRestPeriodEnd, getTodayStatus } from '../src/lib/scripturalCalendar.js';
import { checkDay as checkDayMonitor } from '../workers/whatsapp-monitor/lib/calendar.mjs';
import { dataEscritural, isoParaDiaNum, diaNumParaIso, instanteLuaCheia } from '../src/lib/luaCheia.js';

const raiz = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const data = (iso) => {
    const d = getScripturalDate(iso);
    return `${d.year}/${d.month}/${d.day}`;
};

test('datas confirmadas: inícios de ano e mês 8 de 6001', () => {
    assert.equal(data('2025-04-13'), '6000/1/1');
    assert.equal(data('2026-05-01'), '6000/13/30');
    assert.equal(data('2026-05-02'), '6001/1/1');
    assert.equal(data('2026-11-24'), '6001/8/1');
    assert.equal(data('2026-11-30'), '6001/8/7'); // "hoje é o 7º dia do 8º mês"
});

test('próximos meses seguem a lua cheia (antes do meio-dia = o próprio dia)', () => {
    assert.equal(data('2026-12-23'), '6001/8/30');
    assert.equal(data('2026-12-24'), '6001/9/1'); // cheia "23/12" 22:28 → dia seguinte
    assert.equal(data('2027-01-22'), '6001/10/1'); // cheia "22/01" 09:17 → mesmo dia
    assert.equal(data('2027-02-21'), '6001/11/1'); // cheia "20/02" 20:24 → dia seguinte
    assert.equal(data('2027-03-07'), '6001/11/15'); // prova da PCPE: Shabbat
    assert.equal(data('2027-03-22'), '6001/12/1'); // cheia "22/03" 07:44 → mesmo dia
    assert.equal(data('2027-04-21'), '6002/1/1');
});

test('a lua cheia de "24/11/2026" foi antes do meio-dia (Brasília)', () => {
    const k = 312.5 + 20; // 13 meses de 6000 + 7 meses de 6001
    const brasilia = new Date(instanteLuaCheia(k) - 3 * 3600000).toISOString();
    assert.match(brasilia, /^2026-11-24T11:5\d/);
});

test('dias de descanso ao redor de hoje', () => {
    assert.equal(checkDay('2026-11-24').name, 'Lua Nova (Rosh Chodesh)');
    assert.equal(checkDay('2026-11-30').isRestDay, false);
    assert.deepEqual(checkDay('2026-12-01'), { isRestDay: true, name: 'Shabbat' });
    assert.equal(checkDay('2026-12-02').isRestDay, false);
    for (const iso of ['2026-12-08', '2026-12-15', '2026-12-22', '2027-03-07']) {
        assert.equal(checkDay(iso).name, 'Shabbat', iso);
    }
    assert.equal(checkDay('2026-12-24').name, 'Lua Nova (Rosh Chodesh)');
});

test('o descanso de "01/12/2026" vai até a alvorada de "02/12/2026"', () => {
    const fim = getRestPeriodEnd('2026-12-01');
    const alvorada = SunCalc.getTimes(new Date(Date.UTC(2026, 11, 2, 12)), -7.12, -34.86).sunrise;
    assert.equal(fim.getTime(), alvorada.getTime());
});

test('status do site (modo manutenção) ao longo de hoje e amanhã', async (t) => {
    const em = async (isoUtc) => {
        t.mock.timers.enable({ apis: ['Date'], now: new Date(isoUtc) });
        try { return await getTodayStatus(); } finally { t.mock.timers.reset(); }
    };
    assert.equal((await em('2026-11-30T20:57:00Z')).isRestDay, false); // hoje 17:57
    assert.equal((await em('2026-12-01T07:00:00Z')).isRestDay, false); // 04:00, antes da alvorada
    const sabado = await em('2026-12-01T12:00:00Z');
    assert.equal(sabado.isRestDay, true);
    assert.equal(sabado.name, 'Shabbat');
    assert.equal((await em('2026-12-02T12:00:00Z')).isRestDay, false);
});

test('meses de 29 ou 30 dias, sem buracos, de 2025 a 2040', () => {
    let anterior = null;
    for (let n = isoParaDiaNum('2025-04-13'); n <= isoParaDiaNum('2040-12-31'); n++) {
        const r = dataEscritural(n);
        assert.ok(r.tamanho === 29 || r.tamanho === 30, diaNumParaIso(n));
        if (anterior) {
            const continua = r.dia === anterior.dia + 1 && r.mes === anterior.mes && r.ano === anterior.ano;
            const viraMes = r.dia === 1 && anterior.dia === anterior.tamanho;
            assert.ok(continua || viraMes, `salto em ${diaNumParaIso(n)}`);
        }
        anterior = r;
    }
});

test('site e monitor do WhatsApp usam o mesmo motor e marcam os mesmos dias', () => {
    const site = readFileSync(path.join(raiz, 'src/lib/luaCheia.js'), 'utf8');
    const monitor = readFileSync(path.join(raiz, 'workers/whatsapp-monitor/lib/luaCheia.mjs'), 'utf8');
    assert.equal(monitor, site, 'workers/whatsapp-monitor/lib/luaCheia.mjs deve ser cópia de src/lib/luaCheia.js');
    for (let n = isoParaDiaNum('2025-04-13'); n <= isoParaDiaNum('2030-12-31'); n++) {
        const iso = diaNumParaIso(n);
        assert.equal(checkDayMonitor(iso).isRestDay, checkDay(iso).isRestDay, iso);
    }
});
