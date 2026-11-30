/*!
 * Rastreamento próprio — André Barbosa Imóveis (andrebarbosaimoveis.com)
 * Mede páginas vistas, origem da visita (Google Ads, orgânico, redes...) e cliques
 * de contato. Primeira parte: sem cookies de terceiros e sem guardar IP.
 * Envia para /api/sinal (functions/api/sinal.js). Respeita "Do Not Track" e GPC:
 * nesses navegadores não há identificador persistente.
 *
 * Uso:
 *   Páginas estáticas: <script src="/sinal.js" data-auto defer></script>
 *   App React: window.abSinal.pageview(path) a cada troca de rota (src/lib/analytics.js)
 *   window.abSinal.evento('form_submit', { label, property_id })
 *   window.abSinal.rastreio()            → dados para anexar a formulários de lead
 *   window.abSinal.prepararWhatsApp(url) → acrescenta o código do visitante à mensagem
 *   ?interno=1 na URL marca este aparelho como seu (não entra nas estatísticas); ?interno=0 desfaz.
 */
(function (w, d) {
    'use strict';
    if (w.abSinal && w.abSinal.__ok) return;

    var ENDPOINT = '/api/sinal';
    var SESSAO_MS = 30 * 60 * 1000;
    var CHAVES = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'gclid', 'gbraid', 'wbraid', 'fbclid', 'msclkid'];
    var ALFABETO = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
    var script = d.currentScript;
    var DEV = /^(localhost|127\.|192\.168\.|10\.)/.test(location.hostname);
    var DEBUG = /[?&]debug_sinal=1/.test(location.search);

    function log() {
        if ((DEV || DEBUG) && w.console) console.debug.apply(console, ['[sinal]'].concat([].slice.call(arguments)));
    }

    // ---------- armazenamento local (com reserva em memória) ----------
    var memoria = {};
    var local = (function () {
        try {
            var k = '__ab_teste';
            w.localStorage.setItem(k, '1');
            w.localStorage.removeItem(k);
            return w.localStorage;
        } catch (e) {
            return null;
        }
    })();
    function ler(k) {
        try {
            var v = local ? local.getItem(k) : memoria[k];
            return v ? JSON.parse(v) : null;
        } catch (e) {
            return null;
        }
    }
    function gravar(k, v) {
        var s = JSON.stringify(v);
        try {
            if (local) local.setItem(k, s);
            else memoria[k] = s;
        } catch (e) {
            memoria[k] = s;
        }
    }

    // ---------- identificadores ----------
    function aleatorios(n) {
        var a = new Uint8Array(n);
        if (w.crypto && w.crypto.getRandomValues) w.crypto.getRandomValues(a);
        else for (var i = 0; i < n; i++) a[i] = Math.floor(Math.random() * 256);
        return a;
    }
    function uuid() {
        if (w.crypto && typeof w.crypto.randomUUID === 'function') return w.crypto.randomUUID();
        var b = aleatorios(16);
        b[6] = (b[6] & 0x0f) | 0x40;
        b[8] = (b[8] & 0x3f) | 0x80;
        var h = [];
        for (var i = 0; i < 16; i++) h.push((b[i] + 0x100).toString(16).slice(1));
        return h.slice(0, 4).join('') + '-' + h.slice(4, 6).join('') + '-' + h.slice(6, 8).join('') + '-' + h.slice(8, 10).join('') + '-' + h.slice(10).join('');
    }
    function novoCodigo() {
        var b = aleatorios(5), c = '';
        for (var i = 0; i < 5; i++) c += ALFABETO.charAt(b[i] % ALFABETO.length);
        return c;
    }

    var privacidade = navigator.globalPrivacyControl === true || navigator.doNotTrack === '1' || w.doNotTrack === '1';

    var visitante = privacidade ? null : ler('ab_v');
    if (!visitante || !visitante.id || !visitante.c) {
        visitante = { id: privacidade ? null : uuid(), c: novoCodigo(), t: Date.now() };
        if (!privacidade) gravar('ab_v', visitante);
    }

    // ?interno=1 / ?interno=0
    (function () {
        var m = location.search.match(/[?&]interno=([01])/);
        if (!m || !local) return;
        try {
            if (m[1] === '1') local.setItem('ab_interno', '1');
            else local.removeItem('ab_interno');
        } catch (e) { /* sem armazenamento */ }
    })();
    function interno() {
        try {
            return !!(local && (local.getItem('ab_interno') === '1' || local.getItem('ab-auth-session')));
        } catch (e) {
            return false;
        }
    }

    // ---------- origem da visita ----------
    function parametros() {
        var q = {}, temAlgum = false;
        try {
            var u = new URLSearchParams(location.search);
            for (var i = 0; i < CHAVES.length; i++) {
                var v = u.get(CHAVES[i]);
                if (v) { q[CHAVES[i]] = String(v).slice(0, 300); temAlgum = true; }
            }
        } catch (e) { /* navegador antigo */ }
        return temAlgum ? q : null;
    }
    function referrerExterno() {
        var r = d.referrer || '';
        if (!r) return '';
        try {
            var h = new URL(r).hostname.replace(/^www\./, '');
            var meu = location.hostname.replace(/^www\./, '');
            return h === meu ? '' : r;
        } catch (e) {
            return '';
        }
    }

    var primeiraDaPagina = true;
    var sessaoAtual = null;

    function sessao() {
        var agora = Date.now();
        var s = sessaoAtual || ler('ab_s');
        var q = primeiraDaPagina ? parametros() : null;
        var ref = primeiraDaPagina ? referrerExterno() : '';
        var campanhaNova = !!(q && JSON.stringify(q) !== JSON.stringify((s && s.q) || null));
        var expirou = !s || !s.id || agora - (s.u || 0) > SESSAO_MS;
        if (expirou || campanhaNova) {
            s = { id: uuid(), i: agora, u: agora, q: q, ref: ref, land: location.pathname, nova: true };
            var ft = ler('ab_ft');
            if (!ft && !privacidade) gravar('ab_ft', { q: q, ref: ref, land: location.pathname, t: agora });
        } else {
            s.u = agora;
            s.nova = false;
        }
        sessaoAtual = s;
        if (!privacidade) gravar('ab_s', { id: s.id, i: s.i, u: s.u, q: s.q, ref: s.ref, land: s.land });
        return s;
    }

    // ---------- envio ----------
    function enviar(dados) {
        if (DEV && !DEBUG) { log('(não enviado em desenvolvimento)', dados); return; }
        var corpo = JSON.stringify(dados);
        log('enviando', dados);
        try {
            if (navigator.sendBeacon && navigator.sendBeacon(ENDPOINT, new Blob([corpo], { type: 'text/plain;charset=UTF-8' }))) return;
        } catch (e) { /* tenta fetch */ }
        try {
            fetch(ENDPOINT, { method: 'POST', body: corpo, keepalive: true, credentials: 'omit', headers: { 'Content-Type': 'text/plain;charset=UTF-8' } });
        } catch (e) { /* medição nunca quebra a página */ }
    }

    function base(s, tipo) {
        var dados = { t: tipo, v: visitante.id || s.id, s: s.id, c: visitante.c, path: location.pathname, int: interno() };
        if (s.nova) {
            if (s.ref) dados.ref = s.ref;
            if (s.q) dados.q = s.q;
            dados.lang = (navigator.language || '').slice(0, 10);
            try { dados.scr = screen.width + 'x' + screen.height; } catch (e) { /* sem tela */ }
        }
        return dados;
    }

    var ultimaPagina = null;
    function pageview(caminho, titulo) {
        try {
            var s = sessao();
            var p = String(caminho || location.pathname).slice(0, 300);
            if (p === ultimaPagina && !s.nova) return;
            ultimaPagina = p;
            var dados = base(s, 'pv');
            dados.path = p;
            dados.title = String(titulo || d.title || '').slice(0, 200);
            enviar(dados);
            s.nova = false;
            primeiraDaPagina = false;
        } catch (e) { log('erro no pageview', e); }
    }

    function evento(tipo, extra) {
        try {
            var s = sessao();
            var dados = base(s, 'ev');
            extra = extra || {};
            dados.ev = { type: tipo, label: extra.label ? String(extra.label).slice(0, 150) : undefined, property_id: extra.property_id };
            enviar(dados);
            s.nova = false;
            primeiraDaPagina = false;
        } catch (e) { log('erro no evento', e); }
    }

    function rastreio() {
        var s = sessaoAtual || ler('ab_s') || {};
        var ft = ler('ab_ft') || {};
        return {
            v: visitante.id || s.id || null,
            s: s.id || null,
            c: visitante.c,
            q: s.q || ft.q || null,
            ref: s.ref || ft.ref || null,
            landing: s.land || ft.land || null,
        };
    }

    // ---------- WhatsApp com código do visitante ----------
    var MARCA = 'cód. ';
    function comCodigo(texto) {
        texto = String(texto || '');
        if (texto.indexOf(MARCA + visitante.c) !== -1) return texto;
        return (texto ? texto + '\n\n' : '') + '(' + MARCA + visitante.c + ')';
    }
    function prepararWhatsApp(url) {
        try {
            var u = new URL(url, location.href);
            if (!/(^|\.)(wa\.me|api\.whatsapp\.com|web\.whatsapp\.com)$/i.test(u.hostname)) return url;
            var params = new URLSearchParams(u.search);
            var texto = comCodigo(params.get('text') || 'Olá! Vim pelo site andrebarbosaimoveis.com');
            params.delete('text');
            var resto = params.toString();
            // encodeURIComponent: espaço vira %20 (o "+" do URLSearchParams pode aparecer literal no WhatsApp)
            u.search = (resto ? resto + '&' : '') + 'text=' + encodeURIComponent(texto);
            return u.toString();
        } catch (e) {
            return url;
        }
    }

    // Cliques em links de contato (páginas estáticas e links <a> do app)
    d.addEventListener('click', function (e) {
        var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
        if (!a) return;
        var href = a.getAttribute('href') || '';
        var rotulo = a.getAttribute('data-sinal') || undefined;
        if (/^(https?:)?\/\/(wa\.me|api\.whatsapp\.com|web\.whatsapp\.com)\//i.test(href) || /^whatsapp:/i.test(href)) {
            if (!/^whatsapp:/i.test(href)) a.setAttribute('href', prepararWhatsApp(href));
            evento('whatsapp_click', { label: rotulo });
        } else if (/^tel:/i.test(href)) {
            evento('phone_click', { label: rotulo });
        } else if (/^(https?:)?\/\/(t\.me|telegram\.me)\//i.test(href)) {
            evento('telegram_click', { label: rotulo });
        } else if (/^mailto:/i.test(href)) {
            evento('email_click', { label: rotulo });
        }
    }, true);

    // Tempo de permanência: avisa quando a aba sai de vista
    d.addEventListener('visibilitychange', function () {
        if (d.visibilityState !== 'hidden') return;
        var s = sessaoAtual;
        if (s && s.id) enviar({ t: 'hb', s: s.id });
    });

    w.abSinal = {
        __ok: true,
        pageview: pageview,
        evento: evento,
        rastreio: rastreio,
        codigo: function () { return visitante.c; },
        prepararWhatsApp: prepararWhatsApp,
    };

    // Chamadas feitas antes de o script carregar (src/lib/analytics.js)
    var fila = w.abSinalQ;
    w.abSinalQ = { push: function (item) { try { w.abSinal[item[0]].apply(null, item[1] || []); } catch (e) { /* ignora */ } } };
    if (fila && fila.length) for (var i = 0; i < fila.length; i++) w.abSinalQ.push(fila[i]);

    if (script && script.hasAttribute('data-auto')) pageview();
})(window, document);
