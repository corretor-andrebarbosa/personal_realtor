import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
    PlusCircle, RotateCcw, Download, Bell, Search, User, Loader2, Timer, Inbox, Zap, CalendarClock, Handshake,
    Trophy, TrendingUp, TrendingDown, WifiOff, Filter,
} from 'lucide-react';
import { useLeads } from '../contexts/LeadContext';
import {
    STAGES, TEMPERATURES, CHANNELS, CHANNEL_GROUPS, channelGroup, channelLabel, computeLeadKpis, filterLeads, sortLeads,
    formatDuration, formatMoney, formatInt, leadsToCsv, localDayKey, waDigits,
} from '../lib/crm';
import LeadCard from './leads/LeadCard';
import LeadDetail from './leads/LeadDetail';
import NewLeadModal from './leads/NewLeadModal';
import AutomationsPanel from './leads/AutomationsPanel';
import { Card, MeterList, StatTile, Toast } from './leads/ui';

const PERIODOS = [
    { dias: 7, rotulo: '7 dias' },
    { dias: 30, rotulo: '30 dias' },
    { dias: 90, rotulo: '90 dias' },
    { dias: null, rotulo: 'Tudo' },
];

const Leads = () => {
    const {
        leads, loading, error, offline, refreshLeads, addLead, updateLead, deleteLead, logContact,
    } = useLeads();
    const [params, setParams] = useSearchParams();
    const [agora, setAgora] = useState(() => new Date());
    const [dias, setDias] = useState(30);
    const [aba, setAba] = useState('active');
    const [busca, setBusca] = useState('');
    const [etapa, setEtapa] = useState('');
    const [temperatura, setTemperatura] = useState('');
    const [canal, setCanal] = useState('');
    const [soPendentes, setSoPendentes] = useState(false);
    const [mostrarFiltros, setMostrarFiltros] = useState(false);
    const [novoAberto, setNovoAberto] = useState(false);
    const [automacoesAbertas, setAutomacoesAbertas] = useState(false);
    const [excluir, setExcluir] = useState(null);
    const [atualizando, setAtualizando] = useState(false);
    const [toast, setToast] = useState({ message: '', tone: 'info' });

    const notify = useCallback((message, tone = 'info') => setToast({ message, tone }), []);

    // Relógio para "sem resposta há X min" e SLA
    useEffect(() => {
        const t = setInterval(() => setAgora(new Date()), 30000);
        return () => clearInterval(t);
    }, []);

    // Lead aberto pela URL (?lead=ID) — botão "Abrir painel" do Telegram
    const leadAbertoId = params.get('lead');
    const leadAberto = useMemo(
        () => leads.find((l) => String(l.id) === String(leadAbertoId)) || null,
        [leads, leadAbertoId]
    );
    const abrir = (lead) => setParams((p) => { const n = new URLSearchParams(p); n.set('lead', lead.id); return n; });
    const fechar = useCallback(
        () => setParams((p) => { const n = new URLSearchParams(p); n.delete('lead'); return n; }),
        [setParams]
    );

    const kpis = useMemo(() => computeLeadKpis(leads, { days: dias, now: agora }), [leads, dias, agora]);
    const novosHoje = useMemo(
        () => leads.filter((l) => localDayKey(l.created_at) === localDayKey(agora)).length,
        [leads, agora]
    );
    const lista = useMemo(
        () => sortLeads(filterLeads(leads, { tab: aba, search: busca, stage: etapa, temperature: temperatura, channel: canal, onlyPending: soPendentes }, agora), agora),
        [leads, aba, busca, etapa, temperatura, canal, soPendentes, agora]
    );
    const canaisPresentes = useMemo(
        () => [...new Set(leads.map((l) => l.channel || 'nao_identificado'))],
        [leads]
    );
    const filtrosAtivos = [etapa, temperatura, canal, soPendentes].filter(Boolean).length;

    const handleRefresh = async () => {
        setAtualizando(true);
        await refreshLeads();
        setAtualizando(false);
    };

    const handleWhatsApp = (lead) => {
        const primeiro = String(lead.name || '').trim().split(/\s+/)[0] || '';
        const texto = `Olá${primeiro ? `, ${primeiro}` : ''}! Tudo bem? Aqui é o André Barbosa, corretor. Recebi seu contato${lead.interest ? ` sobre ${lead.interest.replace(/^Planta baixa — /, '')}` : ''}. Como posso te ajudar?`;
        window.open(`https://wa.me/${waDigits(lead.phone)}?text=${encodeURIComponent(texto)}`, '_blank', 'noopener,noreferrer');
        logContact(lead, 'whatsapp').then((r) => { if (!r.ok) notify(`Contato não registrado: ${r.error}`, 'erro'); });
    };

    const handleCall = (lead) => {
        window.open(`tel:+${waDigits(lead.phone)}`);
        logContact(lead, 'ligacao').then((r) => { if (!r.ok) notify(`Contato não registrado: ${r.error}`, 'erro'); });
    };

    const handleStage = async (lead, stage) => {
        const r = await updateLead(lead.id, { stage });
        if (!r.ok) notify(`Etapa não alterada: ${r.error}`, 'erro');
        else if (stage === 'ganho') { notify('Parabéns pelo negócio! Registre a comissão nos detalhes.', 'ok'); abrir(lead); }
        else if (stage === 'perdido') { notify('Informe o motivo da perda nos detalhes — ajuda a ajustar os anúncios.', 'info'); abrir(lead); }
    };

    const handleArchive = async (lead) => {
        const r = await updateLead(lead.id, { archived: !lead.archived });
        notify(r.ok ? (lead.archived ? 'Lead reativado.' : 'Lead arquivado.') : `Falhou: ${r.error}`, r.ok ? 'ok' : 'erro');
        if (r.ok && leadAberto?.id === lead.id) fechar();
    };

    const confirmarExclusao = async () => {
        const lead = excluir;
        setExcluir(null);
        const r = await deleteLead(lead.id);
        notify(r.ok ? 'Lead excluído.' : `Não excluiu: ${r.error}`, r.ok ? 'ok' : 'erro');
        if (r.ok && leadAberto?.id === lead.id) fechar();
    };

    const exportar = () => {
        const csv = leadsToCsv(lista);
        const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `leads-${localDayKey(new Date())}.csv`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center h-screen bg-slate-50">
                <Loader2 className="animate-spin text-[var(--primary-color)]" size={40} />
            </div>
        );
    }

    const variacao = kpis.variacao;
    const totalCanal = kpis.porCanal.reduce((s, c) => s + c.count, 0);

    return (
        <div className="pb-24 min-h-screen bg-slate-50">
            <header className="bg-white px-4 pt-4 shadow-sm sticky top-0 z-20">
                <div className="max-w-6xl mx-auto">
                    <div className="flex justify-between items-center gap-2">
                        <h1 className="text-lg sm:text-xl font-bold text-slate-800">Gestão de Leads</h1>
                        <div className="flex gap-1 items-center">
                            <button type="button" onClick={handleRefresh} disabled={atualizando} className="text-slate-500 p-2 rounded-lg hover:bg-slate-100 disabled:opacity-50" title="Atualizar" aria-label="Atualizar">
                                <RotateCcw size={18} className={atualizando ? 'animate-spin' : ''} />
                            </button>
                            <button type="button" onClick={exportar} className="text-slate-500 p-2 rounded-lg hover:bg-slate-100" title="Exportar planilha (CSV) dos leads filtrados" aria-label="Exportar CSV">
                                <Download size={18} />
                            </button>
                            <button type="button" onClick={() => setAutomacoesAbertas(true)} className="text-slate-500 p-2 rounded-lg hover:bg-slate-100" title="Automações (Telegram, alertas, Google Ads)" aria-label="Automações">
                                <Bell size={18} />
                            </button>
                            <button type="button" onClick={() => setNovoAberto(true)} className="text-[var(--primary-color)] flex items-center gap-1 font-bold text-sm bg-blue-50 px-3 py-1.5 rounded-full hover:bg-blue-100">
                                <PlusCircle size={16} /> <span className="hidden sm:inline">Novo Lead</span><span className="sm:hidden">Novo</span>
                            </button>
                        </div>
                    </div>
                    <div className="flex gap-4 mt-3 text-sm font-medium text-slate-500">
                        {[['active', `Ativos (${leads.filter((l) => !l.archived).length})`], ['archived', 'Arquivados']].map(([k, rotulo]) => (
                            <button key={k} type="button" onClick={() => setAba(k)}
                                className={`pb-2 px-1 ${aba === k ? 'text-[var(--primary-color)] border-b-2 border-[var(--primary-color)]' : 'hover:text-slate-700'}`}>
                                {rotulo}
                            </button>
                        ))}
                    </div>
                </div>
            </header>

            <main className="p-4 max-w-6xl mx-auto space-y-4">
                {(error || offline) && (
                    <p className="text-sm bg-amber-50 text-amber-800 border border-amber-200 rounded-xl px-3 py-2 flex items-center gap-2" role="alert">
                        <WifiOff size={16} /> {offline ? 'Mostrando a última cópia salva neste aparelho.' : ''} {error && `Erro: ${error}`}
                    </p>
                )}

                {/* Indicadores */}
                <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-slate-500 uppercase tracking-widest">Indicadores</p>
                    <div className="flex bg-white border border-slate-200 rounded-xl p-0.5" role="group" aria-label="Período">
                        {PERIODOS.map((p) => (
                            <button key={p.rotulo} type="button" onClick={() => setDias(p.dias)}
                                className={`px-2.5 py-1 text-xs font-bold rounded-lg ${dias === p.dias ? 'bg-[var(--primary-color)] text-white' : 'text-slate-500 hover:text-slate-800'}`}>
                                {p.rotulo}
                            </button>
                        ))}
                    </div>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
                    <StatTile
                        icon={Inbox}
                        label="Leads no período"
                        value={formatInt(kpis.total)}
                        hint={(
                            <span className="flex items-center gap-1">
                                {variacao === null ? `${novosHoje} hoje` : (
                                    <>
                                        {variacao >= 0 ? <TrendingUp size={12} className="text-emerald-600" /> : <TrendingDown size={12} className="text-red-600" />}
                                        {`${variacao >= 0 ? '+' : ''}${Math.round(variacao * 100)}% vs. anterior · ${novosHoje} hoje`}
                                    </>
                                )}
                            </span>
                        )}
                    />
                    <StatTile
                        icon={Timer}
                        label="Sem resposta"
                        value={formatInt(kpis.aguardando)}
                        tone={kpis.aguardando ? 'alerta' : 'bom'}
                        hint={kpis.aguardando ? `mais antigo ${formatDuration(kpis.aguardandoMaisAntigoMin)}` : 'todos atendidos'}
                        onClick={() => { setSoPendentes((v) => !v); setAba('active'); }}
                        active={soPendentes}
                    />
                    <StatTile
                        icon={Zap}
                        label="1ª resposta média"
                        value={formatDuration(kpis.respostaMediaMin)}
                        tone={kpis.respostaMediaMin !== null && kpis.respostaMediaMin <= 15 ? 'bom' : 'default'}
                        hint={kpis.slaPct === null ? 'sem dados ainda' : `${Math.round(kpis.slaPct * 100)}% em até 15 min`}
                    />
                    <StatTile
                        icon={CalendarClock}
                        label="Ações vencidas"
                        value={formatInt(kpis.followupsVencidos)}
                        tone={kpis.followupsVencidos ? 'alerta' : 'default'}
                        hint="próximas ações atrasadas"
                        onClick={() => { setSoPendentes((v) => !v); setAba('active'); }}
                        active={soPendentes}
                    />
                    <StatTile icon={Handshake} label="Em negociação" value={formatInt(kpis.emNegociacao)} hint="visita ou proposta" />
                    <StatTile
                        icon={Trophy}
                        label="Ganhos"
                        value={formatInt(kpis.ganhos)}
                        tone={kpis.ganhos ? 'bom' : 'default'}
                        hint={kpis.valorGanho ? `${formatMoney(kpis.valorGanho)} em comissão` : 'no período'}
                    />
                </div>

                <div className="grid lg:grid-cols-2 gap-4 lg:items-start">
                    <Card title="Funil (leads ativos)">
                        <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                            {kpis.funil.map((s) => (
                                <button key={s.key} type="button" onClick={() => setEtapa((v) => (v === s.key ? '' : s.key))}
                                    className={`rounded-xl px-1 py-2 text-center border transition-colors ${etapa === s.key ? 'border-[var(--primary-color)] bg-blue-50' : 'border-slate-100 bg-slate-50 hover:bg-slate-100'}`}
                                    aria-pressed={etapa === s.key}>
                                    <span className="block text-lg font-extrabold text-slate-800 tabular-nums">{s.count}</span>
                                    <span className="block text-[10px] font-bold text-slate-500 uppercase leading-tight" title={s.label}>{s.short}</span>
                                </button>
                            ))}
                        </div>
                        <p className="text-[11px] text-slate-400 mt-2">Toque numa etapa para filtrar a lista.</p>
                    </Card>
                    <Card title="Origem dos leads no período">
                        <MeterList
                            total={totalCanal}
                            rows={kpis.porCanal.slice(0, 7).map((c) => ({
                                key: c.key,
                                label: c.key === 'nao_identificado' ? 'Não identificada' : channelLabel(c.key, { long: true }),
                                value: c.count,
                                color: c.key === 'nao_identificado' ? '#94a3b8' : CHANNEL_GROUPS[channelGroup(c.key)].color,
                            }))}
                            empty="Nenhum lead no período."
                        />
                        <p className="text-[11px] text-slate-400 mt-3">
                            <span className="inline-block w-2 h-2 rounded-full mr-1" style={{ backgroundColor: CHANNEL_GROUPS.pago.color }} />patrocinado ·
                            <span className="inline-block w-2 h-2 rounded-full mx-1" style={{ backgroundColor: CHANNEL_GROUPS.organico.color }} />orgânico ·
                            <span className="inline-block w-2 h-2 rounded-full mx-1" style={{ backgroundColor: CHANNEL_GROUPS.outros.color }} />direto e outros
                            {kpis.total ? ` — ${kpis.pagos} pagos e ${kpis.organicos} orgânicos` : ''}
                        </p>
                    </Card>
                </div>

                {/* Busca e filtros */}
                <div className="bg-white rounded-2xl border border-slate-100 p-3 space-y-3">
                    <div className="flex gap-2">
                        <div className="relative flex-1">
                            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                            <label className="sr-only" htmlFor="busca-leads">Buscar</label>
                            <input id="busca-leads" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Nome, telefone, e-mail, cidade, campanha, código…"
                                className="w-full pl-9 pr-3 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm outline-none focus:border-[var(--primary-color)]" />
                        </div>
                        <button type="button" onClick={() => setMostrarFiltros((v) => !v)}
                            className={`px-3 rounded-xl border text-sm font-bold flex items-center gap-1.5 ${filtrosAtivos ? 'border-[var(--primary-color)] text-[var(--primary-color)] bg-blue-50' : 'border-slate-200 text-slate-600'}`}
                            aria-expanded={mostrarFiltros}>
                            <Filter size={15} /> Filtros{filtrosAtivos ? ` (${filtrosAtivos})` : ''}
                        </button>
                    </div>
                    {mostrarFiltros && (
                        <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                            <select value={etapa} onChange={(e) => setEtapa(e.target.value)} className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm" aria-label="Etapa">
                                <option value="">Todas as etapas</option>
                                {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                            </select>
                            <select value={temperatura} onChange={(e) => setTemperatura(e.target.value)} className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm" aria-label="Temperatura">
                                <option value="">Todas as temperaturas</option>
                                {TEMPERATURES.map((t) => <option key={t} value={t}>{t}</option>)}
                            </select>
                            <select value={canal} onChange={(e) => setCanal(e.target.value)} className="p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm" aria-label="Origem">
                                <option value="">Todas as origens</option>
                                {canaisPresentes.map((c) => (
                                    <option key={c} value={c}>{c === 'nao_identificado' ? 'Não identificada' : (CHANNELS[c]?.long || c)}</option>
                                ))}
                            </select>
                            <label className="flex items-center gap-2 text-sm text-slate-700 px-2">
                                <input type="checkbox" checked={soPendentes} onChange={(e) => setSoPendentes(e.target.checked)} className="w-4 h-4" />
                                Só pendências
                            </label>
                            {filtrosAtivos > 0 && (
                                <button type="button" onClick={() => { setEtapa(''); setTemperatura(''); setCanal(''); setSoPendentes(false); }}
                                    className="text-xs font-bold text-slate-500 hover:text-slate-800 text-left px-2">
                                    Limpar filtros
                                </button>
                            )}
                        </div>
                    )}
                </div>

                {/* Lista */}
                {lista.length === 0 ? (
                    <div className="text-center py-16 text-slate-400">
                        <User size={40} className="mx-auto mb-4 opacity-30" />
                        <p className="font-medium">
                            {leads.length === 0 ? 'Nenhum lead ainda.' : `Nenhum lead ${aba === 'active' ? 'ativo' : 'arquivado'} com esses filtros.`}
                        </p>
                    </div>
                ) : (
                    <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-3">
                        {lista.map((lead) => (
                            <LeadCard
                                key={lead.id}
                                lead={lead}
                                now={agora}
                                onOpen={abrir}
                                onWhatsApp={handleWhatsApp}
                                onCall={handleCall}
                                onStage={handleStage}
                                onArchive={handleArchive}
                                onDelete={setExcluir}
                            />
                        ))}
                    </div>
                )}
            </main>

            <LeadDetail
                lead={leadAberto}
                open={!!leadAberto}
                onClose={fechar}
                onWhatsApp={handleWhatsApp}
                onCall={handleCall}
                onArchive={handleArchive}
                onDelete={setExcluir}
                notify={notify}
            />

            <NewLeadModal
                open={novoAberto}
                onClose={() => setNovoAberto(false)}
                onSave={async (dados) => {
                    const r = await addLead(dados);
                    if (r.ok) notify(r.lead?.channel ? `Lead salvo · origem: ${channelLabel(r.lead.channel, { long: true })}` : 'Lead salvo.', 'ok');
                    return r;
                }}
            />

            <AutomationsPanel open={automacoesAbertas} onClose={() => setAutomacoesAbertas(false)} notify={notify} />

            {excluir && (
                <div className="fixed inset-0 bg-black/40 backdrop-blur-sm z-[55] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Excluir lead">
                    <div className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-2xl">
                        <h3 className="text-lg font-bold text-slate-800 mb-2">Excluir {excluir.name}?</h3>
                        <p className="text-sm text-slate-500 mb-6">Apaga o lead e a linha do tempo dele. Não dá para desfazer — para tirar da lista sem perder o histórico, use Arquivar.</p>
                        <div className="flex gap-3">
                            <button type="button" onClick={() => setExcluir(null)} className="flex-1 py-2.5 rounded-xl font-bold text-slate-500 border border-slate-200 hover:bg-slate-50">Cancelar</button>
                            <button type="button" onClick={confirmarExclusao} className="flex-1 py-2.5 rounded-xl font-bold bg-red-500 text-white hover:bg-red-600">Excluir</button>
                        </div>
                    </div>
                </div>
            )}

            <Toast message={toast.message} tone={toast.tone} onClose={() => setToast({ message: '', tone: 'info' })} />
        </div>
    );
};

export default Leads;
