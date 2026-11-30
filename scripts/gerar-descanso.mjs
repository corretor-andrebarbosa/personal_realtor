#!/usr/bin/env node
/**
 * Gera as janelas de descanso do calendário escritural (mesma regra do site:
 * src/lib/scripturalCalendar.js) e escreve a migração SQL que as grava em
 * `privado.descanso`. As automações do banco (avisos no Telegram, lembretes,
 * resumo diário) consultam essa tabela para não disparar nada nesses períodos.
 *
 * Uso:   npm run gerar:descanso            (cobre de hoje até o fim do calendário)
 *        npm run gerar:descanso -- --anos 3 (limita a cobertura)
 *
 * Regras (idênticas a getTodayStatus):
 *   - o dia escritural começa na alvorada; um dia de descanso vai da alvorada
 *     até a alvorada seguinte;
 *   - Pesach (14/1) começa no pôr do sol do próprio dia;
 *   - Yom Kippur (10/7) vai do pôr do sol do dia 9 ao pôr do sol do dia 10;
 *   - dias de descanso encostados viram uma janela só.
 * Horários de alvorada/pôr do sol calculados para João Pessoa (SunCalc).
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import SunCalc from 'suncalc';
import { checkDay } from '../src/lib/scripturalCalendar.js';

const LAT = -7.12;
const LON = -34.86;
const DIA_MS = 86400000;

const raiz = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

function isoDoDia(n) {
    return new Date(n * DIA_MS).toISOString().slice(0, 10);
}

function solDoDia(n) {
    // meio-dia UTC evita ambiguidade de data (mesmo critério do site)
    return SunCalc.getTimes(new Date(n * DIA_MS + 12 * 3600000), LAT, LON);
}

/** Lista de janelas { inicio: Date, fim: Date, nome } entre dois dias (números de dia UTC). */
export function gerarJanelas(diaInicial, diaFinal) {
    const brutas = [];
    for (let n = diaInicial; n <= diaFinal; n++) {
        const st = checkDay(isoDoDia(n));
        if (!st.isRestDay) continue;
        let inicio;
        if (st.startsAtSunset) inicio = solDoDia(n).sunset;
        else if (st.startsAtPrevDaySunset) inicio = solDoDia(n - 1).sunset;
        else inicio = solDoDia(n).sunrise;
        const fim = st.endsAtSunset ? solDoDia(n).sunset : solDoDia(n + 1).sunrise;
        brutas.push({ inicio, fim, nome: st.name });
    }
    // junta janelas que se tocam ou se sobrepõem
    const unidas = [];
    for (const j of brutas.sort((a, b) => a.inicio - b.inicio)) {
        const ultima = unidas[unidas.length - 1];
        if (ultima && j.inicio.getTime() <= ultima.fim.getTime() + 60000) {
            if (j.fim > ultima.fim) ultima.fim = j.fim;
            if (!ultima.nome.includes(j.nome)) ultima.nome += ' + ' + j.nome;
        } else {
            unidas.push({ ...j });
        }
    }
    return unidas;
}

/** Último dia coberto pelo calendário (checkDay devolve sempre false depois dele). */
function ultimoDiaCoberto(apartirDe) {
    let ultimo = apartirDe;
    for (let n = apartirDe; n < apartirDe + 365 * 12; n++) {
        if (checkDay(isoDoDia(n)).isRestDay) ultimo = n;
    }
    return ultimo;
}

function sqlTexto(v) {
    return "'" + String(v).replace(/'/g, "''") + "'";
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
    const idx = process.argv.indexOf('--anos');
    const anos = idx > -1 ? Number(process.argv[idx + 1]) : null;
    const hoje = Math.floor(Date.now() / DIA_MS) - 2;
    const limite = anos ? hoje + Math.round(anos * 365) : ultimoDiaCoberto(hoje);
    const janelas = gerarJanelas(hoje, limite);
    if (!janelas.length) {
        console.error('Nenhuma janela gerada — o calendário não cobre o período pedido.');
        process.exit(1);
    }
    const valores = janelas
        .map((j) => `  (${sqlTexto(j.inicio.toISOString())}, ${sqlTexto(j.fim.toISOString())}, ${sqlTexto(j.nome)})`)
        .join(',\n');
    const sql = `-- GERADO por scripts/gerar-descanso.mjs — não editar à mão.
-- Janelas de descanso do calendário escritural (src/lib/scripturalCalendar.js),
-- horários de João Pessoa. Rode de novo o script para estender a cobertura.
-- Idempotente: apaga as janelas futuras e grava a lista nova.

delete from privado.descanso where fim > now();
insert into privado.descanso (inicio, fim, nome) values
${valores}
on conflict (inicio) do update set fim = excluded.fim, nome = excluded.nome;
`;
    const arquivo = path.join(raiz, 'supabase', 'migrations', '20261130180100_descanso_calendario.sql');
    writeFileSync(arquivo, sql);
    console.log(`${janelas.length} janelas gravadas em ${path.relative(raiz, arquivo)}`);
    console.log(`Cobertura até ${janelas[janelas.length - 1].fim.toISOString()}`);
}
