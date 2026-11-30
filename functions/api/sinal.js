/**
 * Cloudflare Pages Function — POST /api/sinal
 *
 * Coletor de navegação próprio do site (substitui o antigo /api/analytics, que
 * nunca chegou a rodar: o arquivo estava em /api, pasta que o Cloudflare Pages
 * não publica). Recebe do navegador (public/sinal.js) página, origem da visita
 * (referrer, UTMs, gclid) e identificadores anônimos; acrescenta o que só o
 * servidor sabe — cidade/UF/país e provedor pelo Cloudflare, aparelho pelo
 * User-Agent — e grava pela função `registrar_sinal` do Supabase.
 *
 * Privacidade: o IP não é guardado em lugar nenhum; robôs são descartados.
 * Variáveis opcionais: VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY (sem elas,
 * usa o projeto e a chave publicável que o próprio site já usa).
 */

const SUPABASE_URL_PADRAO = 'https://wrvxuzlqxquwbwdgdhxp.supabase.co';
// Chave publicável (a mesma embutida no site em src/lib/supabaseClient.js).
const SUPABASE_CHAVE_PADRAO = 'sb_publishable_AA2BO6JhjmcgWVTARQPyDA_pMdiWiwM';

const MAX_CORPO = 8192;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ORIGENS_OK = /^https:\/\/((www\.)?andrebarbosaimoveis\.com|([a-z0-9-]+\.)?[a-z0-9-]+\.pages\.dev)$|^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;

export const ROBO =
    /\bbot\b|bot\/|bot;|crawl|spider|slurp|facebookexternalhit|facebot|whatsapp\/|telegrambot|embedly|preview|headless|lighthouse|pagespeed|pingdom|uptime|statuscake|monitor|curl\/|wget|python-|httpx|aiohttp|axios|node-fetch|undici|go-http|java\/|okhttp|scrapy|ahrefs|semrush|mj12|dotbot|petalbot|bytespider|gptbot|chatgpt-user|oai-searchbot|claudebot|claude-web|perplexitybot|ccbot|amazonbot|applebot|yandex|baiduspider|duckduckbot|bingpreview|google-inspectiontool|googleother|adsbot|mediapartners/i;

/** Aparelho, navegador e sistema a partir do User-Agent (sem bibliotecas). */
export function lerAparelho(ua) {
    const s = String(ua || '');
    let device = 'desktop';
    if (/iPad|Tablet|PlayBook|Silk|Kindle|(Android(?!.*Mobile))/i.test(s)) device = 'tablet';
    else if (/Mobi|iPhone|iPod|Android.*Mobile|Windows Phone|IEMobile|Opera Mini/i.test(s)) device = 'mobile';

    let os = 'Outro';
    if (/Windows NT/i.test(s)) os = 'Windows';
    else if (/iPhone|iPad|iPod/i.test(s)) os = 'iOS';
    else if (/Android/i.test(s)) os = 'Android';
    else if (/CrOS/i.test(s)) os = 'ChromeOS';
    else if (/Mac OS X|Macintosh/i.test(s)) os = 'macOS';
    else if (/Linux/i.test(s)) os = 'Linux';

    let browser = 'Outro';
    if (/Instagram/i.test(s)) browser = 'Instagram (app)';
    else if (/FBAN|FBAV|FB_IAB/i.test(s)) browser = 'Facebook (app)';
    else if (/TikTok|musical_ly|BytedanceWebview/i.test(s)) browser = 'TikTok (app)';
    else if (/LinkedInApp/i.test(s)) browser = 'LinkedIn (app)';
    else if (/SamsungBrowser/i.test(s)) browser = 'Samsung Internet';
    else if (/Edg(e|A|iOS)?\//i.test(s)) browser = 'Edge';
    else if (/OPR\/|Opera/i.test(s)) browser = 'Opera';
    else if (/Firefox\/|FxiOS/i.test(s)) browser = 'Firefox';
    else if (/CriOS|Chrome\//i.test(s)) browser = 'Chrome';
    else if (/Safari\//i.test(s) && /Version\//i.test(s)) browser = 'Safari';
    return { device, browser, os };
}

/** Recorta o texto e tira caracteres de controle. */
function texto(v, max) {
    if (v === undefined || v === null) return undefined;
    const t = String(v).replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max);
    return t || undefined;
}

/**
 * Monta o que vai para o banco a partir do corpo enviado pelo navegador e do
 * contexto do Cloudflare. Devolve null quando o sinal deve ser ignorado.
 */
export function montarSinal(corpo, { ua = '', cf = {}, paisCabecalho = '' } = {}) {
    if (!corpo || typeof corpo !== 'object') return null;
    if (!['pv', 'ev', 'hb'].includes(corpo.t)) return null;
    if (!UUID.test(String(corpo.s || ''))) return null;
    if (!ua || ROBO.test(ua) || cf.verifiedBotCategory || cf.botManagement?.verifiedBot) return null;

    const q = {};
    if (corpo.q && typeof corpo.q === 'object') {
        for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid']) {
            const v = texto(corpo.q[k], k.endsWith('clid') || k.endsWith('braid') ? 300 : 150);
            if (v) q[k] = v;
        }
    }

    const sinal = {
        t: corpo.t,
        s: String(corpo.s),
        v: UUID.test(String(corpo.v || '')) ? String(corpo.v) : undefined,
        c: texto(corpo.c, 8),
        path: texto(corpo.path, 300),
        title: texto(corpo.title, 200),
        ref: texto(corpo.ref, 500),
        q,
        lang: texto(corpo.lang, 10),
        scr: texto(corpo.scr, 20),
        int: corpo.int === true,
        geo: {
            country: texto(cf.country || paisCabecalho, 2),
            region: texto(cf.region, 80),
            region_code: texto(cf.regionCode, 10),
            city: texto(cf.city, 80),
            timezone: texto(cf.timezone, 60),
            isp: texto(cf.asOrganization, 120),
        },
        ua: lerAparelho(ua),
    };
    if (corpo.t === 'ev' && corpo.ev && typeof corpo.ev === 'object') {
        sinal.ev = {
            type: texto(corpo.ev.type, 30),
            label: texto(corpo.ev.label, 150),
            property_id: /^\d{1,12}$/.test(String(corpo.ev.property_id ?? '')) ? String(corpo.ev.property_id) : undefined,
        };
    }
    return sinal;
}

function semConteudo() {
    return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
}

export async function onRequestPost(context) {
    const { request, env } = context;

    const origem = request.headers.get('Origin');
    if (origem && !ORIGENS_OK.test(origem)) return new Response(null, { status: 403 });

    let corpo;
    try {
        const bruto = await request.text();
        if (bruto.length > MAX_CORPO) return semConteudo();
        corpo = JSON.parse(bruto);
    } catch {
        return semConteudo();
    }

    const sinal = montarSinal(corpo, {
        ua: request.headers.get('User-Agent') || '',
        cf: request.cf || {},
        paisCabecalho: request.headers.get('CF-IPCountry') || '',
    });
    if (!sinal) return semConteudo();

    const url = String(env.VITE_SUPABASE_URL || '').trim().startsWith('https://')
        ? String(env.VITE_SUPABASE_URL).trim().replace(/\/+$/, '')
        : SUPABASE_URL_PADRAO;
    const chave = String(env.VITE_SUPABASE_ANON_KEY || '').trim().length > 20
        ? String(env.VITE_SUPABASE_ANON_KEY).trim()
        : SUPABASE_CHAVE_PADRAO;

    const gravar = fetch(`${url}/rest/v1/rpc/registrar_sinal`, {
        method: 'POST',
        headers: {
            apikey: chave,
            Authorization: `Bearer ${chave}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({ p: sinal }),
    })
        .then(async (r) => {
            if (!r.ok) console.error('[sinal] Supabase', r.status, (await r.text()).slice(0, 300));
        })
        .catch((e) => console.error('[sinal] falha de rede', e?.message));

    // Responde na hora; a gravação termina em segundo plano.
    if (typeof context.waitUntil === 'function') context.waitUntil(gravar);
    else await gravar;
    return semConteudo();
}

export function onRequest() {
    return new Response('Método não permitido', { status: 405, headers: { Allow: 'POST' } });
}
