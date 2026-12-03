import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCircle2, AlertTriangle, Loader2, Send, Save, Copy, Moon, Megaphone, Clock } from 'lucide-react';
import { useLeads } from '../../contexts/LeadContext';
import { getKeys } from '../../lib/supabaseClient';
import { buildGoogleAdsScript, CONVERSOES_OFFLINE } from '../../lib/googleAdsScript';
import { formatDateTime, formatMoney } from '../../lib/crm';
import { Drawer, Field, inputClass } from './ui';

const ROTINAS = {
    'crm-avisos': 'Fila de avisos do Telegram (com nova tentativa)',
    'crm-leads': 'Alerta de lead sem resposta e lembretes de próxima ação',
    'crm-resumo-diario': 'Resumo diário às 07:30',
    'crm-manutencao': 'Limpeza e checagem do calendário de descanso',
};

const Item = ({ ok, children }) => (
    <li className="flex items-start gap-2 text-sm">
        {ok ? <CheckCircle2 size={16} className="text-emerald-600 shrink-0 mt-0.5" aria-label="ok" />
            : <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" aria-label="atenção" />}
        <span className="text-slate-700">{children}</span>
    </li>
);

const AutomationsPanel = ({ open, onClose, notify }) => {
    const { fetchCrmConfig, saveCrmConfig, fetchAutomationStatus, testTelegram, fetchAdsScriptInfo } = useLeads();
    const [status, setStatus] = useState(null);
    const [config, setConfig] = useState(null);
    const [ads, setAds] = useState(null);
    const [carregando, setCarregando] = useState(false);
    const [salvando, setSalvando] = useState(false);
    const [slaTexto, setSlaTexto] = useState('');

    const carregar = useCallback(async () => {
        setCarregando(true);
        const [s, c, a] = await Promise.all([fetchAutomationStatus(), fetchCrmConfig(), fetchAdsScriptInfo()]);
        if (s.ok) setStatus(s.data);
        if (c.ok && c.config) {
            setConfig(c.config);
            setSlaTexto((c.config.sla_minutos || []).join(', '));
        }
        if (a.ok) setAds(a.data);
        if (!s.ok && !c.ok) notify(`Automações indisponíveis: ${s.error || c.error}`, 'erro');
        setCarregando(false);
    }, [fetchAutomationStatus, fetchCrmConfig, fetchAdsScriptInfo, notify]);

    useEffect(() => { if (open) carregar(); }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

    const salvar = async () => {
        const niveis = slaTexto.split(/[,;\s]+/).map((n) => parseInt(n, 10)).filter((n) => n > 0 && n <= 10080);
        setSalvando(true);
        const r = await saveCrmConfig({
            pausar_no_descanso: config.pausar_no_descanso,
            avisar_cliques_whatsapp: config.avisar_cliques_whatsapp,
            resumo_diario: config.resumo_diario,
            sla_minutos: [...new Set(niveis)].sort((a, b) => a - b),
            silencio_inicio: config.silencio_inicio,
            silencio_fim: config.silencio_fim,
            valor_lead_qualificado: Number(config.valor_lead_qualificado) || 0,
        });
        setSalvando(false);
        if (r.ok) {
            setConfig(r.config);
            setSlaTexto((r.config.sla_minutos || []).join(', '));
        }
        notify(r.ok ? 'Automações salvas.' : `Não salvou: ${r.error}`, r.ok ? 'ok' : 'erro');
    };

    const teste = async () => {
        const r = await testTelegram();
        notify(r.ok ? 'Mensagem de teste enviada para o Telegram.' : `Falhou: ${r.error}`, r.ok ? 'ok' : 'erro');
        setTimeout(carregar, 4000);
    };

    const copiarScript = async () => {
        if (!ads?.chave) return;
        const { supabaseUrl, supabaseAnonKey } = getKeys();
        const script = buildGoogleAdsScript({ supabaseUrl, apiKey: supabaseAnonKey, chave: ads.chave });
        try {
            await navigator.clipboard.writeText(script);
            notify('Script copiado. Cole no Google Ads (passo 2).', 'ok');
        } catch {
            notify('Não foi possível copiar automaticamente.', 'erro');
        }
    };

    const set = (k) => (e) => setConfig((c) => ({ ...c, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
    const rotinas = status?.rotinas || [];

    return (
        <Drawer open={open} onClose={onClose} title={<p className="font-extrabold text-slate-900 flex items-center gap-2"><Bell size={18} /> Automações</p>}>
            {carregando && !status ? (
                <div className="flex justify-center py-16"><Loader2 className="animate-spin text-slate-400" /></div>
            ) : (
                <>
                    <section className="bg-white rounded-2xl border border-slate-100 p-4">
                        <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-3">Funcionando agora</h3>
                        <ul className="space-y-2">
                            <Item ok={status?.telegram_configurado}>
                                Avisos no Telegram (@abimoveis_leads_bot): lead novo, clique no WhatsApp, lead sem resposta, próxima ação e resumo diário.
                            </Item>
                            {Object.entries(ROTINAS).map(([nome, desc]) => {
                                const r = rotinas.find((x) => x.nome === nome);
                                return <Item key={nome} ok={!!r?.ativa}>{desc}{r ? '' : ' — não agendada'}</Item>;
                            })}
                            <Item ok={!status?.avisos_com_falha}>
                                Últimas 24 h: {status?.avisos_enviados_24h ?? 0} avisos entregues · {status?.avisos_na_fila ?? 0} na fila
                                {status?.avisos_com_falha ? ` · ${status.avisos_com_falha} falharam na semana` : ''}
                                {status?.ultimo_erro ? <span className="block text-[11px] text-slate-400">Último erro (já tratado com nova tentativa): {String(status.ultimo_erro).slice(0, 120)}</span> : null}
                            </Item>
                            <Item ok={!!status?.ultimo_resumo}>
                                Resumo diário: {status?.ultimo_resumo ? `último em ${formatDateTime(status.ultimo_resumo)}` : 'o primeiro sai amanhã às 07:30'}
                            </Item>
                        </ul>
                        <div className="mt-3 text-xs bg-slate-50 rounded-xl p-3 text-slate-600 flex gap-2">
                            <Moon size={14} className="shrink-0 mt-0.5" />
                            <span>
                                {status?.em_descanso ? 'Agora é dia de descanso: os avisos ficam guardados e saem quando ele terminar. ' : ''}
                                {status?.proximo_descanso
                                    ? `Próximo descanso (${status.proximo_descanso.nome}): ${formatDateTime(status.proximo_descanso.inicio)} até ${formatDateTime(status.proximo_descanso.fim)}.`
                                    : 'Calendário de descanso não carregado.'}
                                {status?.descanso_cobertura_ate ? ` Calendário carregado até ${formatDateTime(status.descanso_cobertura_ate)}.` : ''}
                            </span>
                        </div>
                        <button type="button" onClick={teste} className="mt-3 w-full py-2.5 rounded-xl border border-slate-200 text-sm font-bold text-slate-700 hover:bg-slate-50 flex items-center justify-center gap-2">
                            <Send size={15} /> Enviar mensagem de teste no Telegram
                        </button>
                    </section>

                    {config && (
                        <section className="bg-white rounded-2xl border border-slate-100 p-4 space-y-3">
                            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest">Ajustes</h3>
                            <label className="flex items-start gap-2 text-sm text-slate-700">
                                <input type="checkbox" className="w-4 h-4 mt-0.5" checked={!!config.pausar_no_descanso} onChange={set('pausar_no_descanso')} />
                                <span>Pausar avisos e lembretes nos dias de descanso (calendário escritural); entregar ao fim do período</span>
                            </label>
                            <label className="flex items-start gap-2 text-sm text-slate-700">
                                <input type="checkbox" className="w-4 h-4 mt-0.5" checked={!!config.avisar_cliques_whatsapp} onChange={set('avisar_cliques_whatsapp')} />
                                <span>Avisar cada clique no WhatsApp do site (com origem, cidade e código da conversa)</span>
                            </label>
                            <label className="flex items-start gap-2 text-sm text-slate-700">
                                <input type="checkbox" className="w-4 h-4 mt-0.5" checked={!!config.resumo_diario} onChange={set('resumo_diario')} />
                                <span>Resumo diário de tráfego e leads às 07:30</span>
                            </label>
                            <Field label="Alertar lead sem resposta após (minutos)" hint="Um alerta por nível. Ex.: 15, 60, 240, 1440. Dias de descanso não contam.">
                                <input className={inputClass} value={slaTexto} onChange={(e) => setSlaTexto(e.target.value)} />
                            </Field>
                            <div className="grid grid-cols-2 gap-3">
                                <Field label="Silêncio a partir de" hint="Lembretes esperam; lead novo chega na hora.">
                                    <input type="time" className={inputClass} value={String(config.silencio_inicio || '').slice(0, 5)} onChange={set('silencio_inicio')} />
                                </Field>
                                <Field label="Até">
                                    <input type="time" className={inputClass} value={String(config.silencio_fim || '').slice(0, 5)} onChange={set('silencio_fim')} />
                                </Field>
                            </div>
                            <Field label="Valor de um lead qualificado (R$)" hint="Enviado ao Google Ads quando um lead de anúncio vira Qualificado.">
                                <input type="number" min="0" className={inputClass} value={config.valor_lead_qualificado ?? ''} onChange={set('valor_lead_qualificado')} />
                            </Field>
                            <button type="button" onClick={salvar} disabled={salvando}
                                className="w-full py-3 bg-[var(--primary-color)] text-white rounded-xl font-bold flex items-center justify-center gap-2 disabled:opacity-60">
                                {salvando ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />} Salvar ajustes
                            </button>
                        </section>
                    )}

                    <section className="bg-white rounded-2xl border border-slate-100 p-4">
                        <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-2 flex items-center gap-2"><Megaphone size={14} /> Google Ads ⇄ painel</h3>
                        <p className="text-sm text-slate-600 mb-3">
                            Um script roda dentro da sua conta do Google Ads uma vez por dia: traz o custo de cada campanha (custo por lead no painel) e
                            devolve ao Google os leads que você marcar como <strong>Qualificado</strong> ou <strong>Ganho</strong> — o lance passa a buscar quem compra.
                        </p>
                        <ul className="space-y-1.5 mb-3">
                            <Item ok={!!ads?.ultima_sync}>
                                {ads?.ultima_sync ? `Última sincronização: ${formatDateTime(ads.ultima_sync)} (${ads.dias_com_custo} dias com custo)` : 'Script ainda não instalado.'}
                            </Item>
                            <Item ok>
                                Conversões offline: {ads?.conversoes_enviadas ?? 0} enviadas · {ads?.conversoes_pendentes ?? 0} aguardando o próximo envio
                            </Item>
                        </ul>
                        <ol className="list-decimal pl-5 text-sm text-slate-700 space-y-1.5 mb-3">
                            <li>No Google Ads: <em>Metas → Conversões → Nova ação → Importar → CRM, arquivos… → Conversões de cliques</em>. Crie duas: {CONVERSOES_OFFLINE.map((n) => <strong key={n}>“{n}” </strong>)}.</li>
                            <li>Copie o script abaixo e cole em <em>Ferramentas → Ações em massa → Scripts → +</em>. Autorize e clique em <em>Visualizar</em> para conferir.</li>
                            <li>Salve e agende com frequência <strong>diária</strong>.</li>
                        </ol>
                        <button type="button" onClick={copiarScript} disabled={!ads?.chave}
                            className="w-full py-2.5 rounded-xl bg-slate-800 text-white text-sm font-bold flex items-center justify-center gap-2 disabled:opacity-40">
                            <Copy size={15} /> Copiar script do Google Ads
                        </button>
                        <p className="text-[11px] text-slate-400 mt-2 flex items-center gap-1"><Clock size={11} /> O script contém uma chave só sua — não publique.</p>
                        {config && <p className="text-[11px] text-slate-400 mt-1">Valor por lead qualificado: {formatMoney(config.valor_lead_qualificado)}.</p>}
                    </section>
                </>
            )}
        </Drawer>
    );
};

export default AutomationsPanel;
