import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lerAparelho, montarSinal, ROBO, onRequestPost } from '../functions/api/sinal.js';

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const WIN_EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0';
const INSTAGRAM = 'Mozilla/5.0 (Linux; Android 13; moto g54) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/125.0 Mobile Safari/537.36 Instagram 334.0.0.42.95 Android';
const CUBOT = 'Mozilla/5.0 (Linux; Android 10; CUBOT X30) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36';
const SESSAO = 'bbbbbbbb-0000-4000-8000-000000000001';

test('aparelho, sistema e navegador', () => {
    assert.deepEqual(lerAparelho(IPHONE), { device: 'mobile', browser: 'Safari', os: 'iOS' });
    assert.deepEqual(lerAparelho(ANDROID_CHROME), { device: 'mobile', browser: 'Chrome', os: 'Android' });
    assert.deepEqual(lerAparelho(WIN_EDGE), { device: 'desktop', browser: 'Edge', os: 'Windows' });
    assert.equal(lerAparelho(INSTAGRAM).browser, 'Instagram (app)');
});

test('robôs descartados, celulares de verdade não', () => {
    for (const ua of ['Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
        'facebookexternalhit/1.1', 'WhatsApp/2.23.20.0', 'Mozilla/5.0 (compatible; AhrefsBot/7.0)',
        'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; GPTBot/1.2)', 'curl/8.4.0']) {
        assert.ok(ROBO.test(ua), ua);
    }
    for (const ua of [IPHONE, ANDROID_CHROME, WIN_EDGE, INSTAGRAM, CUBOT]) assert.ok(!ROBO.test(ua), ua);
});

test('monta o sinal com geo do Cloudflare e limpa o que vem do navegador', () => {
    const s = montarSinal(
        { t: 'pv', s: SESSAO, v: 'lixo', c: 'K7M2Q', path: '/imoveis<script>', q: { gclid: 'abc', utm_source: 'google', evil: 'x' }, int: 'true' },
        { ua: ANDROID_CHROME, cf: { country: 'BR', region: 'Paraíba', regionCode: 'PB', city: 'João Pessoa', asOrganization: 'Claro NXT' } }
    );
    assert.equal(s.v, undefined); // visitante inválido não passa
    assert.equal(s.path, '/imoveisscript');
    assert.deepEqual(s.q, { gclid: 'abc', utm_source: 'google' });
    assert.equal(s.int, false); // só true booleano marca tráfego interno
    assert.deepEqual(s.geo, { country: 'BR', region: 'Paraíba', region_code: 'PB', city: 'João Pessoa', timezone: undefined, isp: 'Claro NXT' });
    assert.equal(s.ua.device, 'mobile');
});

test('recusa sinal sem sessão válida, tipo desconhecido ou robô', () => {
    assert.equal(montarSinal({ t: 'pv', s: 'x' }, { ua: IPHONE }), null);
    assert.equal(montarSinal({ t: 'zz', s: SESSAO }, { ua: IPHONE }), null);
    assert.equal(montarSinal({ t: 'pv', s: SESSAO }, { ua: 'Googlebot/2.1' }), null);
    assert.equal(montarSinal({ t: 'pv', s: SESSAO }, { ua: '' }), null);
    assert.equal(montarSinal({ t: 'pv', s: SESSAO }, { ua: IPHONE, cf: { verifiedBotCategory: 'Search Engine Crawler' } }), null);
});

test('função responde 204 na hora e grava no Supabase em segundo plano', async () => {
    const chamadas = [];
    const fetchOriginal = globalThis.fetch;
    globalThis.fetch = async (url, init) => {
        chamadas.push({ url, init });
        return new Response('{"ok":true}', { status: 200 });
    };
    try {
        const esperas = [];
        const request = new Request('https://andrebarbosaimoveis.com/api/sinal', {
            method: 'POST',
            headers: { 'User-Agent': IPHONE, Origin: 'https://andrebarbosaimoveis.com', 'Content-Type': 'text/plain' },
            body: JSON.stringify({ t: 'ev', s: SESSAO, ev: { type: 'whatsapp_click', property_id: 5 } }),
        });
        Object.defineProperty(request, 'cf', { value: { country: 'BR', city: 'Natal', regionCode: 'RN' } });
        const res = await onRequestPost({ request, env: {}, waitUntil: (p) => esperas.push(p) });
        assert.equal(res.status, 204);
        await Promise.all(esperas);
        assert.equal(chamadas.length, 1);
        assert.match(chamadas[0].url, /\/rest\/v1\/rpc\/registrar_sinal$/);
        const corpo = JSON.parse(chamadas[0].init.body);
        assert.equal(corpo.p.ev.type, 'whatsapp_click');
        assert.equal(corpo.p.ev.property_id, '5');
        assert.equal(corpo.p.geo.city, 'Natal');

        const deFora = new Request('https://andrebarbosaimoveis.com/api/sinal', {
            method: 'POST', headers: { 'User-Agent': IPHONE, Origin: 'https://site-malicioso.com' }, body: '{}',
        });
        assert.equal((await onRequestPost({ request: deFora, env: {} })).status, 403);
    } finally {
        globalThis.fetch = fetchOriginal;
    }
});
