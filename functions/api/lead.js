/**
 * Cloudflare Pages Function — POST /api/lead
 *
 * Recebe o formulário das landing pages (ex.: /apto-parque-parahyba-1/), grava o
 * lead pela função `registrar_lead` do Supabase (valida, evita duplicidade e liga
 * o lead à origem da visita: Google Ads, orgânico, cidade...) e manda uma cópia
 * por e-mail via Resend, se configurado. O aviso no Telegram sai do próprio banco.
 *
 * Responde 200 se o lead foi guardado em pelo menos um destino
 * (Supabase ou e-mail) — a landing page só registra a conversão após 200.
 *
 * Variáveis de ambiente (Cloudflare Pages > Settings > Environment variables;
 * localmente em .dev.vars — nunca versionar). Todas opcionais:
 *   VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY  (padrão: o projeto do site)
 *   RESEND_API_KEY              (marcar como "Secret")
 *   LEAD_EMAIL_TO               e-mail que recebe os leads
 *   LEAD_EMAIL_FROM             opcional; padrão "Leads <onboarding@resend.dev>"
 */

import { lerAparelho } from './sinal.js';

const SUPABASE_URL_PADRAO = 'https://wrvxuzlqxquwbwdgdhxp.supabase.co';
const SUPABASE_CHAVE_PADRAO = 'sb_publishable_AA2BO6JhjmcgWVTARQPyDA_pMdiWiwM';
const MAX_LEN = { nome: 80, prazo: 40, pagina: 120, gclid: 200 };

// Landing page → imóvel do painel (id em `properties`)
const IMOVEIS = [
    { trecho: 'parque-parahyba-1', id: 4, nome: 'Apto Parque Parahyba 1 (R$ 1.200.000)' },
];

function json(body, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
    });
}

function limpar(valor, max) {
    return String(valor || '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, max);
}

function escapeHtml(v) {
    return String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function imovelDaPagina(pagina) {
    return IMOVEIS.find((i) => pagina.includes(i.trecho)) || { id: null, nome: pagina || 'Landing page' };
}

/** Só o que o banco aceita, com tamanho limitado. */
function limparRastreio(r) {
    if (!r || typeof r !== 'object') return null;
    const q = {};
    if (r.q && typeof r.q === 'object') {
        for (const k of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid']) {
            if (r.q[k]) q[k] = limpar(r.q[k], 300);
        }
    }
    return {
        v: limpar(r.v, 40) || undefined,
        s: limpar(r.s, 40) || undefined,
        c: limpar(r.c, 8) || undefined,
        q,
        ref: limpar(r.ref, 500) || undefined,
        landing: limpar(r.landing, 300) || undefined,
    };
}

function supabaseConfig(env) {
    const url = String(env.VITE_SUPABASE_URL || '').trim().startsWith('https://')
        ? String(env.VITE_SUPABASE_URL).trim().replace(/\/+$/, '')
        : SUPABASE_URL_PADRAO;
    const chave = String(env.VITE_SUPABASE_ANON_KEY || '').trim().length > 20
        ? String(env.VITE_SUPABASE_ANON_KEY).trim()
        : SUPABASE_CHAVE_PADRAO;
    return { url, chave };
}

async function gravarNoSupabase(env, lead) {
    const { url, chave } = supabaseConfig(env);
    const headers = { apikey: chave, Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json' };

    const res = await fetch(`${url}/rest/v1/rpc/registrar_lead`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
            p: {
                nome: lead.nome,
                telefone: lead.telefone,
                prazo: lead.prazo,
                pagina: lead.pagina,
                interesse: lead.imovel,
                property_id: lead.imovelId != null ? String(lead.imovelId) : null,
                origem: 'formulario_lp',
                rastreio: {
                    ...(lead.rastreio || {}),
                    q: { ...((lead.rastreio && lead.rastreio.q) || {}), ...(lead.gclid ? { gclid: lead.gclid } : {}) },
                },
                geo: lead.geo,
            },
        }),
    });
    if (res.ok) {
        const out = await res.json().catch(() => ({}));
        if (out && out.ok === false) throw new Error(`registrar_lead: ${out.error}`);
        return;
    }

    // Banco sem a função nova (migração ainda não aplicada): grava do jeito antigo.
    const corpo = await res.text();
    if (res.status === 404 || /PGRST202/.test(corpo)) {
        const legado = await fetch(`${url}/rest/v1/leads`, {
            method: 'POST',
            headers: { ...headers, Prefer: 'return=minimal' },
            body: JSON.stringify([{
                name: lead.nome,
                phone: lead.telefone,
                interest: [lead.imovel, 'Prazo: ' + lead.prazo, lead.gclid ? 'Origem: Google Ads' : 'Origem: site',
                    lead.gclid ? 'gclid: ' + lead.gclid : null].filter(Boolean).join(' | '),
                status: lead.prazo === 'Imediatamente' || lead.prazo === 'Em até 3 meses' ? 'Quente' : 'Morno',
            }]),
        });
        if (!legado.ok) throw new Error(`Supabase ${legado.status}: ${await legado.text()}`);
        return;
    }
    throw new Error(`Supabase ${res.status}: ${corpo}`);
}

async function enviarEmail(env, lead) {
    if (!env.RESEND_API_KEY || !env.LEAD_EMAIL_TO) throw new Error('E-mail não configurado');

    const origem = lead.gclid ? 'Google Ads' : (lead.rastreio?.q?.utm_source || 'Site');
    const linhas = [
        ['Imóvel', lead.imovel],
        ['Nome', lead.nome],
        ['Telefone', lead.telefone],
        ['Prazo de compra', lead.prazo],
        ['Origem', origem + (lead.rastreio?.q?.utm_campaign ? ` · campanha ${lead.rastreio.q.utm_campaign}` : '')],
        ['Local', [lead.geo.city, lead.geo.region_code, lead.geo.country].filter(Boolean).join(' / ') || '—'],
        ['gclid', lead.gclid || '—'],
        ['Recebido em', lead.recebidoEm],
    ];
    const wa = `https://wa.me/${lead.telefone.length <= 11 ? '55' + lead.telefone : lead.telefone}`;
    const html =
        `<h2>Novo lead — ${escapeHtml(lead.imovel)}</h2><table cellpadding="6">` +
        linhas.map(([k, v]) => `<tr><td><b>${k}</b></td><td>${escapeHtml(v)}</td></tr>`).join('') +
        `</table><p><a href="${wa}">Responder no WhatsApp</a> · <a href="https://andrebarbosaimoveis.com/leads">Abrir painel</a></p>`;

    const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
            from: env.LEAD_EMAIL_FROM || 'Leads <onboarding@resend.dev>',
            to: [env.LEAD_EMAIL_TO],
            subject: `Novo lead: ${lead.nome} — ${lead.imovel}`,
            html,
        }),
    });
    if (!res.ok) throw new Error(`Resend ${res.status}: ${await res.text()}`);
}

/** Data numérica entre aspas, como em todo o site: "DD/MM/AAAA" HH:MM */
function agoraFormatado() {
    const d = new Date();
    const data = d.toLocaleDateString('pt-BR', { timeZone: 'America/Fortaleza', day: '2-digit', month: '2-digit', year: 'numeric' });
    const hora = d.toLocaleTimeString('pt-BR', { timeZone: 'America/Fortaleza', hour: '2-digit', minute: '2-digit' });
    return `"${data}" ${hora}`;
}

export async function onRequestPost({ request, env }) {
    let body;
    try {
        body = await request.json();
    } catch {
        return json({ ok: false, erro: 'JSON inválido' }, 400);
    }

    // Robô preencheu o campo isca: finge sucesso, não grava nada.
    if (body.website) return json({ ok: true });

    const nome = limpar(body.nome, MAX_LEN.nome);
    const telefone = String(body.telefone || '').replace(/\D/g, '');
    const prazo = limpar(body.prazo, MAX_LEN.prazo);
    const pagina = limpar(body.pagina, MAX_LEN.pagina);
    const gclid = limpar(body.gclid, MAX_LEN.gclid).replace(/[^\w-]/g, '');

    if (nome.length < 2 || telefone.length < 10 || telefone.length > 13 || !prazo) {
        return json({ ok: false, erro: 'Dados incompletos' }, 422);
    }

    const cf = request.cf || {};
    const imovel = imovelDaPagina(pagina);
    const lead = {
        nome,
        telefone,
        prazo,
        pagina,
        gclid,
        imovel: imovel.nome,
        imovelId: imovel.id,
        rastreio: limparRastreio(body.rastreio),
        geo: {
            country: cf.country || request.headers.get('CF-IPCountry') || undefined,
            region: cf.region,
            region_code: cf.regionCode,
            city: cf.city,
            device: lerAparelho(request.headers.get('User-Agent')).device,
        },
        recebidoEm: agoraFormatado(),
    };

    const [supa, email] = await Promise.allSettled([gravarNoSupabase(env, lead), enviarEmail(env, lead)]);
    if (supa.status === 'rejected') console.error('[lead] Supabase:', supa.reason?.message);
    if (email.status === 'rejected') console.error('[lead] E-mail:', email.reason?.message);

    if (supa.status === 'rejected' && email.status === 'rejected') {
        return json({ ok: false, erro: 'Falha ao registrar o lead' }, 502);
    }
    return json({ ok: true, supabase: supa.status === 'fulfilled', email: email.status === 'fulfilled' });
}

export function onRequest() {
    return json({ ok: false, erro: 'Método não permitido' }, 405);
}
