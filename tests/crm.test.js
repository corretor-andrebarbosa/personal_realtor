import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    formatDate, formatDateTime, formatDayMonth, formatSchedule, formatDuration, formatPhone, waDigits,
    computeLeadKpis, filterLeads, sortLeads, slaState, leadsToCsv, buildTrackedLink, channelLabel, channelGroup,
} from '../src/lib/crm.js';

const agora = new Date('2026-11-30T16:00:00Z'); // 13:00 em João Pessoa

test('datas numéricas e entre aspas, sem nome de mês ou dia', () => {
    assert.equal(formatDate('2026-11-26T22:01:10Z'), '"26/11/2026"');
    assert.equal(formatDateTime('2026-11-26T22:01:10Z'), '"26/11/2026" 19:01');
    assert.equal(formatDayMonth('2026-12-05'), '"05/12"');
    assert.equal(formatDate(null), '');
    for (const s of [formatDate(agora), formatDateTime(agora)]) {
        assert.doesNotMatch(s, /[a-zA-Z]/, s);
    }
});

test('agendamentos usam só hoje / amanhã / depois de amanhã', () => {
    assert.equal(formatSchedule('2026-11-30T20:00:00Z', agora), 'hoje 17:00');
    assert.equal(formatSchedule('2026-12-01T12:30:00Z', agora), 'amanhã 09:30');
    assert.equal(formatSchedule('2026-12-02T12:30:00Z', agora), 'depois de amanhã 09:30');
    assert.equal(formatSchedule('2026-12-10T12:30:00Z', agora), '"10/12/2026" 09:30');
    assert.equal(formatSchedule('2026-11-28T12:30:00Z', agora), '"28/11/2026" 09:30');
});

test('durações e telefones', () => {
    assert.equal(formatDuration(0.2), 'menos de 1 min');
    assert.equal(formatDuration(12), '12 min');
    assert.equal(formatDuration(65), '1h05');
    assert.equal(formatDuration(1500), '1d 1h');
    assert.equal(formatDuration(2880), '2d');
    assert.equal(formatPhone('5584981322435'), '+55 (84) 98132-2435');
    assert.equal(formatPhone('83996828008'), '(83) 99682-8008');
    assert.equal(waDigits('83996828008'), '5583996828008');
    assert.equal(waDigits('4915112345678'), '4915112345678');
});

const lead = (o) => ({
    id: Math.random(), created_at: '2026-11-30T15:00:00Z', stage: 'novo', archived: false, status: 'Quente', ...o,
});

test('KPIs: período, resposta, SLA, funil e canais', () => {
    const leads = [
        lead({ name: 'A', channel: 'google_ads', created_at: '2026-11-30T15:50:00Z' }), // aguardando 10 min
        lead({ name: 'B', channel: 'organico', created_at: '2026-11-29T10:00:00Z', stage: 'contato',
            first_contact_at: '2026-11-29T10:05:00Z', first_response_minutes: 5 }),
        lead({ name: 'C', channel: 'google_ads', created_at: '2026-11-20T10:00:00Z', stage: 'visita',
            first_contact_at: '2026-11-20T12:00:00Z', first_response_minutes: 120 }),
        lead({ name: 'D', channel: null, created_at: '2026-10-25T10:00:00Z', stage: 'ganho',
            closed_at: '2026-11-25T10:00:00Z', commission_value: 30000, first_contact_at: '2026-10-25T10:10:00Z' }),
        lead({ name: 'E', created_at: '2026-11-28T10:00:00Z', archived: true }),
        lead({ name: 'F', created_at: '2026-11-27T10:00:00Z', stage: 'proposta', first_contact_at: '2026-11-27T11:00:00Z',
            first_response_minutes: 60, next_action_at: '2026-11-30T12:00:00Z' }),
    ];
    const k = computeLeadKpis(leads, { days: 30, now: agora });
    assert.equal(k.total, 5); // D é de outubro
    assert.equal(k.pagos, 2);
    assert.equal(k.organicos, 1);
    assert.equal(k.aguardando, 1);
    assert.equal(Math.round(k.aguardandoMaisAntigoMin), 10);
    assert.equal(Math.round(k.respostaMediaMin), Math.round((5 + 120 + 60) / 3));
    assert.equal(k.slaPct, 1 / 3);
    assert.equal(k.followupsVencidos, 1);
    assert.equal(k.emNegociacao, 2);
    assert.equal(k.ganhos, 1);
    assert.equal(k.valorGanho, 30000);
    assert.equal(k.funil.find((s) => s.key === 'novo').count, 1); // arquivado não conta
    assert.deepEqual(k.porCanal[0], { key: 'google_ads', count: 2 });
});

test('SLA visual: atenção após 15 min, crítico após 1 h', () => {
    assert.equal(slaState(lead({ created_at: '2026-11-30T15:50:00Z' }), { now: agora }), 'ok');
    assert.equal(slaState(lead({ created_at: '2026-11-30T15:40:00Z' }), { now: agora }), 'atencao');
    assert.equal(slaState(lead({ created_at: '2026-11-30T14:00:00Z' }), { now: agora }), 'critico');
    assert.equal(slaState(lead({ created_at: '2026-11-30T14:00:00Z', first_contact_at: '2026-11-30T14:01:00Z' }), { now: agora }), 'ok');
});

test('filtro, busca sem acento e ordem por urgência', () => {
    const leads = [
        lead({ name: 'José Roberto', phone: '5584981322435', created_at: '2026-11-20T10:00:00Z', stage: 'contato', first_contact_at: '2026-11-20T10:01:00Z' }),
        lead({ name: 'Ana', created_at: '2026-11-30T15:00:00Z' }),
        lead({ name: 'Bia', archived: true }),
    ];
    assert.deepEqual(filterLeads(leads, { search: 'jose' }).map((l) => l.name), ['José Roberto']);
    assert.deepEqual(filterLeads(leads, { search: '98132' }).map((l) => l.name), ['José Roberto']);
    assert.deepEqual(filterLeads(leads, { tab: 'archived' }).map((l) => l.name), ['Bia']);
    assert.deepEqual(filterLeads(leads, { onlyPending: true }, agora).map((l) => l.name), ['Ana']);
    assert.deepEqual(sortLeads(filterLeads(leads, {}), agora).map((l) => l.name), ['Ana', 'José Roberto']);
});

test('CSV com ; e datas numéricas', () => {
    const csv = leadsToCsv([lead({ name: 'Maria; "M"', channel: 'google_ads', utm_campaign: 'pipa' })]);
    assert.ok(csv.startsWith('﻿Recebido em;Nome;'));
    assert.match(csv, /"Maria; ""M"""/);
    assert.match(csv, /30\/11\/2026 12:00/);
    assert.match(csv, /Google Ads \(pago\)/);
});

test('link rastreável e rótulos de canal', () => {
    assert.equal(
        buildTrackedLink('https://andrebarbosaimoveis.com/imoveis', { source: 'Instagram', medium: 'social', campaign: 'Pipa Golf Dezembro' }),
        'https://andrebarbosaimoveis.com/imoveis?utm_source=instagram&utm_medium=social&utm_campaign=pipa-golf-dezembro'
    );
    assert.equal(channelLabel('google_ads'), 'Google Ads');
    assert.equal(channelLabel(null), 'Não identificada');
    assert.equal(channelGroup('organico'), 'organico');
    assert.equal(channelGroup('pago_social'), 'pago');
    assert.equal(channelGroup('direto'), 'outros');
});
