// Ponte do app React com o rastreador próprio (public/sinal.js, carregado no index.html).
// Se o script ainda não carregou, as chamadas ficam numa fila que ele esvazia ao iniciar.
// Nada aqui pode quebrar a página: toda falha é silenciosa.

function chamar(metodo, args) {
    if (typeof window === 'undefined') return undefined;
    const api = window.abSinal;
    if (api && api.__ok && typeof api[metodo] === 'function') {
        try {
            return api[metodo](...args);
        } catch {
            return undefined;
        }
    }
    window.abSinalQ = window.abSinalQ || [];
    window.abSinalQ.push([metodo, args]);
    return undefined;
}

/** Página vista (chamado a cada troca de rota pública). */
export const trackVisit = (path, title) => chamar('pageview', [path, title]);

/**
 * Evento de contato.
 * @param {'whatsapp_click'|'phone_click'|'telegram_click'|'email_click'|'form_submit'|'floor_plan'|'share'} type
 * @param {{ label?: string, property_id?: number|string }} [data]
 */
export const trackEvent = (type, data) => chamar('evento', [type, data || {}]);

/** Dados de rastreio para anexar a um formulário de lead (ou null). */
export function getTracking() {
    if (typeof window === 'undefined' || !window.abSinal?.__ok) return null;
    try {
        return window.abSinal.rastreio();
    } catch {
        return null;
    }
}

/** Acrescenta o código do visitante na mensagem do WhatsApp (liga a conversa à origem). */
export function withWhatsAppCode(url) {
    if (typeof window === 'undefined' || !window.abSinal?.__ok) return url;
    try {
        return window.abSinal.prepararWhatsApp(url);
    } catch {
        return url;
    }
}

/** Marca este aparelho como do corretor: as visitas dele não entram nas estatísticas. */
export function markInternalDevice() {
    try {
        window.localStorage.setItem('ab_interno', '1');
    } catch {
        /* sem armazenamento */
    }
}
