// Cadastro de lead feito pelo VISITANTE (formulários do site público).
// Usa a função `registrar_lead` do banco, que valida os dados, evita duplicidade
// e liga o lead ao histórico de navegação (origem, campanha, cidade).
// Não use o LeadContext aqui: ele é do painel e grava como admin.

import { supabase } from './supabaseClient';
import { getTracking } from './analytics';

/**
 * @param {{ name: string, phone: string, email?: string, interest?: string,
 *           propertyId?: number|string, timeline?: string, lang?: string, origin?: string }} dados
 * @returns {Promise<{ ok: true, id?: number } | { ok: false, error: string }>}
 */
export async function registrarLeadSite(dados) {
    try {
        const { data, error } = await supabase.rpc('registrar_lead', {
            p: {
                nome: dados.name,
                telefone: dados.phone,
                email: dados.email || null,
                interesse: dados.interest || null,
                property_id: dados.propertyId != null ? String(dados.propertyId) : null,
                prazo: dados.timeline || null,
                lang: dados.lang || 'pt',
                origem: dados.origin || 'formulario_site',
                pagina: typeof window !== 'undefined' ? window.location.pathname : null,
                rastreio: getTracking(),
            },
        });
        if (error) {
            console.warn('[lead] erro ao registrar:', error.message);
            return { ok: false, error: 'network' };
        }
        if (data && data.ok) return { ok: true, id: data.id };
        return { ok: false, error: (data && data.error) || 'network' };
    } catch (e) {
        console.warn('[lead] falha de rede:', e?.message);
        return { ok: false, error: 'network' };
    }
}
