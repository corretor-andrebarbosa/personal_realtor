import { systemConfig } from './system-config';
import { trackEvent, withWhatsAppCode } from './lib/analytics';

/**
 * Helper centralizado para abrir WhatsApp.
 * Registra o clique (origem da visita) e acrescenta o código do visitante no fim
 * da mensagem — assim a conversa que chega no WhatsApp fica ligada ao histórico
 * dele no site (painel > Leads > Novo lead > código).
 *
 * @param {string} [message] - Mensagem a ser enviada (será URL-encoded)
 * @param {string} [numberOverride] - Número alternativo (formato E.164 sem +)
 * @param {{ label?: string, property_id?: number|string }} [tracking] - contexto do clique
 */
export function openWhatsApp(message, numberOverride, tracking) {
    // Prioridade: localStorage (configuração dinâmica) > system-config (estático)
    const number = numberOverride
        || localStorage.getItem('ab-whatsapp')
        || systemConfig.whatsappNumber;

    if (!number) {
        alert('Número de WhatsApp não configurado. Vá em Configurações para definir.');
        return;
    }

    const text = message || systemConfig.whatsappDefaultMessage;
    const url = withWhatsAppCode(`https://wa.me/${number}?text=${encodeURIComponent(text)}`);
    trackEvent('whatsapp_click', tracking);
    window.open(url, '_blank', 'noopener,noreferrer');
}

/**
 * Retorna a URL do WhatsApp sem abrir (para uso em href).
 * 
 * @param {string} [message]
 * @param {string} [numberOverride]
 * @returns {string}
 */
export function getWhatsAppUrl(message, numberOverride) {
    const number = numberOverride
        || localStorage.getItem('ab-whatsapp')
        || systemConfig.whatsappNumber;

    if (!number) return '#contato';

    const text = message || systemConfig.whatsappDefaultMessage;
    return `https://wa.me/${number}?text=${encodeURIComponent(text)}`;
}
