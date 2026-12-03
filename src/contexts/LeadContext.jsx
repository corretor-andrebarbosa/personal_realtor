import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { supabase } from '../lib/supabaseClient';
import { storageManager } from '../lib/storageManager';
import { cookieStorage } from '../lib/cookieStorage';

/**
 * Leads do painel (CRM). Só carrega quando o corretor está logado: o visitante do
 * site não consulta a tabela nem abre conexão em tempo real.
 *
 * - Fonte da verdade: Supabase (tabela `leads`, só o admin lê — ver migração
 *   20261130180000). Cópia local (IndexedDB) só para abrir o painel sem internet.
 * - Tempo real: lead novo aparece sozinho (publicação supabase_realtime).
 * - Contato pelo painel (WhatsApp/ligação) vira evento na linha do tempo; o banco
 *   preenche 1º contato, tempo de resposta e move o funil de "novo" para "contato".
 */

const LeadContext = createContext(null);

export const useLeads = () => useContext(LeadContext);

// Colunas que o painel pode gravar diretamente.
const EDITAVEIS = [
    'name', 'phone', 'email', 'interest', 'budget', 'status', 'stage', 'archived', 'property_id',
    'next_action', 'next_action_at', 'lost_reason', 'commission_value', 'purchase_timeline',
    'channel', 'source', 'ref_code', 'first_contact_at',
];

const soEditaveis = (obj) =>
    Object.fromEntries(Object.entries(obj || {}).filter(([k, v]) => EDITAVEIS.includes(k) && v !== undefined));

const mensagemErro = (error) => {
    const m = error?.message || String(error || '');
    if (/row-level security|permission denied|42501/i.test(m)) return 'sem permissão — entre de novo no painel';
    if (/Failed to fetch|NetworkError|network/i.test(m)) return 'sem conexão com a internet';
    return m || 'erro desconhecido';
};

export const LeadProvider = ({ children }) => {
    const [session, setSession] = useState(null);
    const [leads, setLeads] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [offline, setOffline] = useState(false);
    const leadsRef = useRef([]);
    leadsRef.current = leads;

    // Sessão do Supabase (o provedor envolve o app inteiro, inclusive o site público)
    useEffect(() => {
        let ativo = true;
        supabase.auth.getSession()
            .then(({ data }) => { if (ativo) setSession(data?.session || null); })
            .catch(() => { if (ativo) setSession(null); });
        const { data: { subscription } } = supabase.auth.onAuthStateChange((_evento, s) => setSession(s || null));
        // Versões antigas guardavam os leads (nomes e telefones!) num cookie que ia
        // para o servidor a cada página. Apaga de vez.
        cookieStorage.clear().catch(() => {});
        return () => {
            ativo = false;
            subscription.unsubscribe();
        };
    }, []);

    const logado = !!session;

    const refreshLeads = useCallback(async () => {
        if (!logado) return;
        const { data, error: err } = await supabase
            .from('leads')
            .select('*')
            .order('created_at', { ascending: false })
            .limit(2000);
        if (!err && data) {
            setLeads(data);
            setError('');
            setOffline(false);
            storageManager.saveLeads(data).catch(() => {});
            return;
        }
        setError(mensagemErro(err));
        const salvos = await storageManager.getLeads().catch(() => []);
        if (salvos && salvos.length) {
            setLeads(salvos);
            setOffline(true);
        }
    }, [logado]);

    // Carga inicial + tempo real (só logado)
    useEffect(() => {
        if (!logado) {
            setLeads([]);
            setLoading(false);
            return undefined;
        }
        let canal = null;
        setLoading(true);
        refreshLeads().finally(() => setLoading(false));
        try {
            canal = supabase
                .channel('crm-leads')
                .on('postgres_changes', { event: '*', schema: 'public', table: 'leads' }, (payload) => {
                    if (payload.eventType === 'INSERT') {
                        setLeads((prev) => (prev.some((l) => l.id === payload.new.id) ? prev : [payload.new, ...prev]));
                    } else if (payload.eventType === 'UPDATE') {
                        setLeads((prev) => prev.map((l) => (l.id === payload.new.id ? { ...l, ...payload.new } : l)));
                    } else if (payload.eventType === 'DELETE') {
                        setLeads((prev) => prev.filter((l) => l.id !== payload.old.id));
                    }
                })
                .subscribe();
        } catch {
            /* sem tempo real: o botão de atualizar continua funcionando */
        }
        // Ao voltar para a aba, sincroniza (o celular pode ter ficado dormindo)
        const aoVoltar = () => { if (document.visibilityState === 'visible') refreshLeads(); };
        document.addEventListener('visibilitychange', aoVoltar);
        return () => {
            document.removeEventListener('visibilitychange', aoVoltar);
            if (canal) supabase.removeChannel(canal);
        };
    }, [logado, refreshLeads]);

    /** Cadastro manual pelo painel. `ref_code` liga ao histórico do visitante no site. */
    const addLead = async (lead) => {
        const registro = soEditaveis({ source: 'manual', ...lead });
        const { data, error: err } = await supabase.from('leads').insert([registro]).select().single();
        if (err) return { ok: false, error: mensagemErro(err) };
        setLeads((prev) => (prev.some((l) => l.id === data.id) ? prev : [data, ...prev]));
        return { ok: true, lead: data };
    };

    /** Atualiza com otimismo e desfaz se o banco recusar. */
    const updateLead = async (id, changes) => {
        const antes = leadsRef.current.find((l) => l.id === id);
        const registro = soEditaveis(changes);
        if (!Object.keys(registro).length) return { ok: true };
        setLeads((prev) => prev.map((l) => (l.id === id ? { ...l, ...registro } : l)));
        const { data, error: err } = await supabase.from('leads').update(registro).eq('id', id).select().single();
        if (err) {
            if (antes) setLeads((prev) => prev.map((l) => (l.id === id ? antes : l)));
            return { ok: false, error: mensagemErro(err) };
        }
        setLeads((prev) => prev.map((l) => (l.id === id ? data : l)));
        return { ok: true, lead: data };
    };

    const deleteLead = async (id) => {
        const antes = leadsRef.current;
        setLeads((prev) => prev.filter((l) => l.id !== id));
        const { error: err } = await supabase.from('leads').delete().eq('id', id);
        if (err) {
            setLeads(antes);
            return { ok: false, error: mensagemErro(err) };
        }
        return { ok: true };
    };

    /**
     * Registra um contato feito pelo painel. O banco atualiza 1º contato, tempo de
     * resposta e etapa (novo → contato); aqui só antecipamos isso na tela.
     * @param {'whatsapp'|'ligacao'|'email'|'outro'} tipo
     */
    const logContact = async (lead, tipo = 'whatsapp', note = null) => {
        const agora = new Date().toISOString();
        setLeads((prev) => prev.map((l) => (l.id === lead.id ? {
            ...l,
            first_contact_at: l.first_contact_at || agora,
            last_contact_at: agora,
            stage: (l.stage || 'novo') === 'novo' ? 'contato' : l.stage,
        } : l)));
        const { error: err } = await supabase
            .from('lead_events')
            .insert([{ lead_id: lead.id, type: `contato_${tipo}`, note, actor: 'admin' }]);
        if (err) return { ok: false, error: mensagemErro(err) };
        const { data } = await supabase.from('leads').select('*').eq('id', lead.id).single();
        if (data) setLeads((prev) => prev.map((l) => (l.id === data.id ? data : l)));
        return { ok: true };
    };

    const addNote = async (leadId, note) => {
        const texto = String(note || '').trim();
        if (!texto) return { ok: false, error: 'nota vazia' };
        const { data, error: err } = await supabase
            .from('lead_events')
            .insert([{ lead_id: leadId, type: 'nota', note: texto.slice(0, 4000), actor: 'admin' }])
            .select()
            .single();
        return err ? { ok: false, error: mensagemErro(err) } : { ok: true, event: data };
    };

    const fetchTimeline = async (leadId) => {
        const { data, error: err } = await supabase
            .from('lead_events')
            .select('*')
            .eq('lead_id', leadId)
            .order('created_at', { ascending: false })
            .limit(200);
        return err ? { ok: false, error: mensagemErro(err), events: [] } : { ok: true, events: data || [] };
    };

    /** Jornada no site: visitas (sessões) e páginas vistas do visitante que virou lead. */
    const fetchJourney = async (lead) => {
        if (!lead?.visitor_id) return { ok: true, sessions: [], pages: [] };
        const [s, p] = await Promise.all([
            supabase.from('web_sessions').select('*').eq('visitor_id', lead.visitor_id)
                .order('started_at', { ascending: false }).limit(50),
            supabase.from('visits').select('page, title, created_at, session_id, property_id')
                .eq('visitor_id', lead.visitor_id).order('created_at', { ascending: true }).limit(300),
        ]);
        if (s.error || p.error) return { ok: false, error: mensagemErro(s.error || p.error), sessions: [], pages: [] };
        return { ok: true, sessions: s.data || [], pages: p.data || [] };
    };

    // ---- Automações ----
    const fetchCrmConfig = async () => {
        const { data, error: err } = await supabase.from('crm_config').select('*').eq('id', 1).maybeSingle();
        return err ? { ok: false, error: mensagemErro(err) } : { ok: true, config: data };
    };
    const saveCrmConfig = async (changes) => {
        const { data, error: err } = await supabase
            .from('crm_config')
            .update({ ...changes, updated_at: new Date().toISOString() })
            .eq('id', 1)
            .select()
            .single();
        return err ? { ok: false, error: mensagemErro(err) } : { ok: true, config: data };
    };
    const rpc = async (nome, args) => {
        const { data, error: err } = await supabase.rpc(nome, args || {});
        return err ? { ok: false, error: mensagemErro(err) } : { ok: true, data };
    };
    const fetchAutomationStatus = () => rpc('crm_automacoes_status');
    const testTelegram = () => rpc('crm_testar_telegram');
    const fetchAdsScriptInfo = () => rpc('crm_ads_script_info');

    return (
        <LeadContext.Provider value={{
            leads, loading, error, offline, logado,
            refreshLeads, addLead, updateLead, deleteLead,
            logContact, addNote, fetchTimeline, fetchJourney,
            fetchCrmConfig, saveCrmConfig, fetchAutomationStatus, testTelegram, fetchAdsScriptInfo,
        }}>
            {children}
        </LeadContext.Provider>
    );
};
