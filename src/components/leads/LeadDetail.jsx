import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
    MessageCircle, Phone, Mail, Copy, Save, Loader2, CalendarPlus, Building2, Footprints, Compass, History,
    StickyNote, Archive, ArchiveRestore, Trash2, Megaphone,
} from 'lucide-react';
import { useLeads } from '../../contexts/LeadContext';
import { useProperties } from '../../contexts/PropertyContext';
import {
    STAGES, TEMPERATURES, LOST_REASONS, SOURCE_LABELS, channelLabel, stageLabel, formatPhone, formatDateTime,
    formatDate, formatDuration, formatMoney, waDigits,
} from '../../lib/crm';
import { Badge, ChannelBadge, Drawer, Field, inputClass, TemperatureBadge } from './ui';

// datetime-local ↔ ISO (horário do aparelho)
const paraInputLocal = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    const off = d.getTimezoneOffset() * 60000;
    return new Date(d.getTime() - off).toISOString().slice(0, 16);
};
const deInputLocal = (v) => (v ? new Date(v).toISOString() : null);

const ROTULO_EVENTO = {
    criado: 'Lead recebido',
    contato_whatsapp: 'Contato pelo WhatsApp',
    contato_ligacao: 'Ligação',
    contato_email: 'E-mail enviado',
    contato_outro: 'Contato',
    nota: 'Nota',
    etapa: 'Etapa',
    temperatura: 'Temperatura',
    agenda: 'Próxima ação agendada',
    arquivado: 'Arquivado',
    reativado: 'Reativado',
    aviso_sla: 'Alerta: lead sem resposta',
    aviso_followup: 'Lembrete de próxima ação',
    editado: 'Editado',
};

function descricaoEvento(e) {
    const d = e.data || {};
    if (e.type === 'etapa') return `${stageLabel(d.de)} → ${stageLabel(d.para)}`;
    if (e.type === 'temperatura') return `${d.de || '—'} → ${d.para || '—'}`;
    if (e.type === 'criado') {
        return [d.source && (SOURCE_LABELS[d.source] || d.source), d.channel && channelLabel(d.channel, { long: true }), d.campaign && `campanha ${d.campaign}`]
            .filter(Boolean).join(' · ');
    }
    if (e.type === 'aviso_sla' && d.minutos != null) return `${formatDuration(d.minutos)} sem resposta`;
    if (e.type === 'agenda' && d.quando) return formatDateTime(d.quando);
    return '';
}

const Linha = ({ rotulo, children }) =>
    children === null || children === undefined || children === '' ? null : (
        <div className="flex justify-between gap-4 py-1.5 border-b border-slate-50 last:border-0 text-sm">
            <span className="text-slate-500 shrink-0">{rotulo}</span>
            <span className="text-slate-800 font-semibold text-right break-words min-w-0">{children}</span>
        </div>
    );

const Secao = ({ icon: Icon, titulo, children, acao }) => (
    <section className="bg-white rounded-2xl border border-slate-100 p-4">
        <div className="flex items-center justify-between mb-3">
            <h3 className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2">
                <Icon size={14} aria-hidden="true" /> {titulo}
            </h3>
            {acao}
        </div>
        {children}
    </section>
);

const LeadDetail = ({ lead, open, onClose, onWhatsApp, onCall, onArchive, onDelete, notify }) => {
    const { updateLead, addNote, fetchTimeline, fetchJourney, logContact } = useLeads();
    const { properties } = useProperties();
    const [form, setForm] = useState({});
    const [salvando, setSalvando] = useState(false);
    const [eventos, setEventos] = useState([]);
    const [jornada, setJornada] = useState({ sessions: [], pages: [] });
    const [carregando, setCarregando] = useState(false);
    const [nota, setNota] = useState('');

    const leadId = lead?.id;
    useEffect(() => {
        if (!lead) return;
        setForm({
            stage: lead.stage || 'novo',
            status: lead.status || 'Morno',
            next_action: lead.next_action || '',
            next_action_at: paraInputLocal(lead.next_action_at),
            commission_value: lead.commission_value ?? '',
            lost_reason: lead.lost_reason || '',
            budget: lead.budget || '',
            email: lead.email || '',
            property_id: lead.property_id || '',
        });
        // Só reinicia o formulário quando muda o que ele mostra (rotinas automáticas
        // que mexem em outros campos não apagam o que está sendo digitado).
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [leadId, lead?.stage, lead?.status, lead?.next_action_at]);

    const recarregar = async () => {
        if (!lead) return;
        setCarregando(true);
        const [t, j] = await Promise.all([fetchTimeline(lead.id), fetchJourney(lead)]);
        setEventos(t.events || []);
        setJornada({ sessions: j.sessions || [], pages: j.pages || [] });
        setCarregando(false);
    };

    useEffect(() => {
        if (open && lead) recarregar();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, leadId, lead?.updated_at]);

    const paginas = useMemo(() => {
        const cont = new Map();
        for (const p of jornada.pages) {
            const k = p.page;
            const atual = cont.get(k) || { page: k, title: p.title, n: 0, property_id: p.property_id };
            atual.n += 1;
            cont.set(k, atual);
        }
        return [...cont.values()].sort((a, b) => b.n - a.n).slice(0, 15);
    }, [jornada.pages]);

    if (!lead) return null;

    const alterado = (k) => String(form[k] ?? '') !== String(
        k === 'next_action_at' ? paraInputLocal(lead.next_action_at) : (lead[k] ?? (k === 'stage' ? 'novo' : ''))
    );

    const salvar = async () => {
        setSalvando(true);
        const changes = {};
        for (const k of ['stage', 'status', 'next_action', 'lost_reason', 'budget', 'email']) {
            if (alterado(k)) changes[k] = form[k] === '' ? null : form[k];
        }
        if (alterado('next_action_at')) changes.next_action_at = deInputLocal(form.next_action_at);
        if (alterado('commission_value')) changes.commission_value = form.commission_value === '' ? null : Number(form.commission_value);
        if (alterado('property_id')) changes.property_id = form.property_id === '' ? null : Number(form.property_id);
        const r = await updateLead(lead.id, changes);
        setSalvando(false);
        notify(r.ok ? 'Lead atualizado.' : `Não salvou: ${r.error}`, r.ok ? 'ok' : 'erro');
        if (r.ok) recarregar();
    };

    const salvarNota = async () => {
        const r = await addNote(lead.id, nota);
        if (r.ok) {
            setNota('');
            setEventos((prev) => [r.event, ...prev]);
        } else {
            notify(`Nota não salva: ${r.error}`, 'erro');
        }
    };

    const copiar = async (texto, msg) => {
        try {
            await navigator.clipboard.writeText(texto);
            notify(msg, 'ok');
        } catch {
            notify('Não foi possível copiar.', 'erro');
        }
    };

    const agendaUrl = (() => {
        const ini = form.next_action_at ? new Date(form.next_action_at) : null;
        const fmt = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
        const datas = ini ? `&dates=${fmt(ini)}/${fmt(new Date(ini.getTime() + 30 * 60000))}` : '';
        const texto = `${form.next_action || 'Atendimento'} — ${lead.name}`;
        const detalhes = `Lead: ${lead.name}\nWhatsApp: https://wa.me/${waDigits(lead.phone)}\nInteresse: ${lead.interest || '—'}\nPainel: https://andrebarbosaimoveis.com/leads?lead=${lead.id}`;
        return `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(texto)}&details=${encodeURIComponent(detalhes)}${datas}`;
    })();

    const imovel = properties.find((p) => String(p.id) === String(lead.property_id));
    const sessoes = jornada.sessions;

    return (
        <Drawer
            open={open}
            onClose={onClose}
            wide
            title={(
                <div className="min-w-0">
                    <p className="font-extrabold text-slate-900 truncate">{lead.name || '(sem nome)'}</p>
                    <p className="text-xs text-slate-500 flex items-center gap-2 flex-wrap">
                        {formatPhone(lead.phone)}
                        <button type="button" onClick={() => copiar(formatPhone(lead.phone), 'Telefone copiado.')} className="text-slate-400 hover:text-slate-700" aria-label="Copiar telefone"><Copy size={12} /></button>
                        <TemperatureBadge status={lead.status} />
                        <Badge className="bg-slate-100 text-slate-600">{stageLabel(lead.stage)}</Badge>
                    </p>
                </div>
            )}
            footer={(
                <div className="flex gap-2">
                    <button type="button" onClick={() => onArchive(lead)} className="flex-1 py-2.5 rounded-xl text-sm font-bold bg-amber-50 text-amber-700 hover:bg-amber-100 flex items-center justify-center gap-2">
                        {lead.archived ? <><ArchiveRestore size={16} /> Reativar</> : <><Archive size={16} /> Arquivar</>}
                    </button>
                    <button type="button" onClick={() => onDelete(lead)} className="py-2.5 px-4 rounded-xl text-sm font-bold bg-red-50 text-red-600 hover:bg-red-100 flex items-center gap-2">
                        <Trash2 size={16} /> Excluir
                    </button>
                </div>
            )}
        >
            <div className="grid grid-cols-3 gap-2">
                <button type="button" onClick={() => onWhatsApp(lead)} className="bg-emerald-600 text-white py-3 rounded-xl text-sm font-bold flex items-center justify-center gap-2 hover:bg-emerald-700">
                    <MessageCircle size={17} /> WhatsApp
                </button>
                <button type="button" onClick={() => onCall(lead)} className="bg-blue-600 text-white py-3 rounded-xl text-sm font-bold flex items-center justify-center gap-2 hover:bg-blue-700">
                    <Phone size={17} /> Ligar
                </button>
                <button
                    type="button"
                    disabled={!lead.email}
                    onClick={() => { window.open(`mailto:${lead.email}`); logContact(lead, 'email'); }}
                    className="bg-white border border-slate-200 text-slate-700 py-3 rounded-xl text-sm font-bold flex items-center justify-center gap-2 hover:bg-slate-50 disabled:opacity-40"
                >
                    <Mail size={17} /> E-mail
                </button>
            </div>

            <Secao icon={Save} titulo="Situação">
                <div className="grid grid-cols-2 gap-3">
                    <Field label="Etapa do funil">
                        <select className={inputClass} value={form.stage || 'novo'} onChange={(e) => setForm((f) => ({ ...f, stage: e.target.value }))}>
                            {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                        </select>
                    </Field>
                    <Field label="Temperatura">
                        <select className={inputClass} value={form.status || ''} onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}>
                            {[...new Set([...TEMPERATURES, form.status].filter(Boolean))].map((t) => <option key={t} value={t}>{t}</option>)}
                        </select>
                    </Field>
                    {form.stage === 'ganho' && (
                        <Field label="Sua comissão (R$)" hint="Entra no ROI do painel e vai como valor da venda para o Google Ads.">
                            <input type="number" min="0" step="100" inputMode="decimal" className={inputClass} value={form.commission_value}
                                onChange={(e) => setForm((f) => ({ ...f, commission_value: e.target.value }))} />
                        </Field>
                    )}
                    {form.stage === 'perdido' && (
                        <Field label="Motivo da perda">
                            <select className={inputClass} value={form.lost_reason} onChange={(e) => setForm((f) => ({ ...f, lost_reason: e.target.value }))}>
                                <option value="">Escolha…</option>
                                {LOST_REASONS.map((m) => <option key={m} value={m}>{m}</option>)}
                            </select>
                        </Field>
                    )}
                    <Field label="Próxima ação">
                        <input className={inputClass} value={form.next_action} placeholder="Ex.: enviar tabela, ligar"
                            onChange={(e) => setForm((f) => ({ ...f, next_action: e.target.value }))} maxLength={200} />
                    </Field>
                    <Field label="Quando" hint="Você recebe um lembrete no Telegram nessa hora.">
                        <input type="datetime-local" className={inputClass} value={form.next_action_at}
                            onChange={(e) => setForm((f) => ({ ...f, next_action_at: e.target.value }))} />
                    </Field>
                    <Field label="Orçamento">
                        <input className={inputClass} value={form.budget} placeholder="R$ 500 mil"
                            onChange={(e) => setForm((f) => ({ ...f, budget: e.target.value }))} maxLength={60} />
                    </Field>
                    <Field label="E-mail">
                        <input type="email" className={inputClass} value={form.email}
                            onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} maxLength={120} />
                    </Field>
                    <div className="col-span-2">
                        <Field label="Imóvel de interesse">
                            <select className={inputClass} value={form.property_id || ''} onChange={(e) => setForm((f) => ({ ...f, property_id: e.target.value }))}>
                                <option value="">Nenhum específico</option>
                                {properties.map((p) => <option key={p.id} value={p.id}>{String(p.title || `Imóvel #${p.id}`).slice(0, 80)}</option>)}
                            </select>
                        </Field>
                    </div>
                </div>
                <div className="flex gap-2 mt-4">
                    <button type="button" onClick={salvar} disabled={salvando}
                        className="flex-1 py-3 bg-[var(--primary-color)] text-white rounded-xl font-bold flex items-center justify-center gap-2 disabled:opacity-60">
                        {salvando ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />} Salvar
                    </button>
                    <a href={agendaUrl} target="_blank" rel="noopener noreferrer"
                        className="py-3 px-4 bg-white border border-slate-200 rounded-xl font-bold text-slate-700 flex items-center gap-2 hover:bg-slate-50 text-sm">
                        <CalendarPlus size={17} /> Google Agenda
                    </a>
                </div>
                <div className="mt-3 text-xs text-slate-500 space-y-0.5">
                    <p>Recebido {formatDateTime(lead.created_at)}{lead.first_contact_at ? ` · 1º contato ${formatDateTime(lead.first_contact_at)}` : ' · ainda sem contato'}</p>
                    {lead.first_response_minutes != null && <p>Tempo de resposta: <strong>{formatDuration(lead.first_response_minutes)}</strong> (sem contar dias de descanso)</p>}
                    {lead.score != null && <p>Score: <strong>{lead.score}/100</strong> — prazo de compra, visitas ao site, imóveis vistos e contato completo.</p>}
                </div>
            </Secao>

            <Secao icon={Compass} titulo="Origem do lead">
                <div className="flex flex-wrap gap-1.5 mb-3">
                    <ChannelBadge channel={lead.channel} long />
                    {lead.gclid && <Badge className="bg-orange-100 text-orange-800" title="Clique em anúncio registrado (gclid)"><Megaphone size={10} /> Clique de anúncio</Badge>}
                </div>
                <Linha rotulo="Entrou por">{SOURCE_LABELS[lead.source] || lead.source}</Linha>
                <Linha rotulo="Campanha">{lead.utm_campaign}</Linha>
                <Linha rotulo="Fonte / meio">{[lead.utm_source, lead.utm_medium].filter(Boolean).join(' / ')}</Linha>
                <Linha rotulo="Termo">{lead.utm_term}</Linha>
                <Linha rotulo="Página de entrada">{lead.landing_page}</Linha>
                <Linha rotulo="Veio de">{lead.referrer}</Linha>
                <Linha rotulo="1ª visita">
                    {lead.first_seen_at ? `${formatDate(lead.first_seen_at)} · ${channelLabel(lead.first_channel)}${lead.first_campaign ? ` · ${lead.first_campaign}` : ''}` : null}
                </Linha>
                <Linha rotulo="Visitas ao site">{lead.sessions_count ? String(lead.sessions_count) : null}</Linha>
                <Linha rotulo="Local">{[lead.city, lead.region_code, lead.country].filter(Boolean).join(' / ')}</Linha>
                <Linha rotulo="Aparelho">{lead.device}</Linha>
                <Linha rotulo="Código do WhatsApp">{lead.ref_code}</Linha>
                <Linha rotulo="Prazo de compra">{lead.purchase_timeline}</Linha>
                {lead.gclid && (
                    <p className="text-[11px] text-slate-500 mt-2">
                        Ao marcar como <strong>Qualificado</strong> ou <strong>Ganho</strong>, a conversão vai para o Google Ads pelo script (o lance aprende a buscar quem compra).
                    </p>
                )}
                {!lead.channel && (
                    <p className="text-[11px] text-slate-500 mt-2">
                        Sem histórico de navegação: lead anterior ao novo rastreamento, navegador com bloqueio ou cadastro manual sem código.
                    </p>
                )}
                {imovel && (
                    <Link to={`/properties/${imovel.id}`} className="mt-3 text-xs font-bold text-[var(--primary-color)] flex items-center gap-1 hover:underline">
                        <Building2 size={13} /> {String(imovel.title).slice(0, 70)}
                    </Link>
                )}
            </Secao>

            <Secao icon={Footprints} titulo="Jornada no site" acao={carregando ? <Loader2 size={14} className="animate-spin text-slate-400" /> : null}>
                {!lead.visitor_id ? (
                    <p className="text-sm text-slate-400">Sem visitas ligadas a este lead.</p>
                ) : (
                    <>
                        <ol className="space-y-2 mb-4">
                            {sessoes.map((s) => (
                                <li key={s.id} className="text-sm flex items-start justify-between gap-3 border-b border-slate-50 pb-2 last:border-0">
                                    <div className="min-w-0">
                                        <p className="font-semibold text-slate-700">{formatDateTime(s.started_at)}</p>
                                        <p className="text-xs text-slate-500 truncate">entrou em {s.landing_page || '/'}{s.campaign ? ` · ${s.campaign}` : ''}</p>
                                    </div>
                                    <div className="text-right shrink-0">
                                        <ChannelBadge channel={s.channel} />
                                        <p className="text-[11px] text-slate-500 mt-0.5">{s.pageviews} pág. · {[s.city, s.region_code].filter(Boolean).join('/') || s.country || ''}</p>
                                    </div>
                                </li>
                            ))}
                        </ol>
                        {paginas.length > 0 && (
                            <>
                                <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider mb-2">Páginas mais vistas</p>
                                <ul className="space-y-1">
                                    {paginas.map((p) => (
                                        <li key={p.page} className="text-xs flex justify-between gap-3">
                                            <span className="text-slate-700 truncate" title={p.page}>{p.title && p.title.length < 80 ? `${p.title} — ` : ''}{p.page}</span>
                                            <span className="font-bold text-slate-500 shrink-0">{p.n}×</span>
                                        </li>
                                    ))}
                                </ul>
                            </>
                        )}
                    </>
                )}
            </Secao>

            <Secao icon={History} titulo="Linha do tempo">
                <div className="flex gap-2 mb-3">
                    <label className="sr-only" htmlFor="nota-lead">Nova nota</label>
                    <textarea id="nota-lead" rows={2} value={nota} onChange={(e) => setNota(e.target.value)} maxLength={4000}
                        placeholder="Anotação (o que conversaram, objeções, preferências…)" className={`${inputClass} resize-none`} />
                    <button type="button" onClick={salvarNota} disabled={!nota.trim()}
                        className="px-3 rounded-xl bg-slate-800 text-white disabled:opacity-40 flex items-center" aria-label="Salvar nota">
                        <StickyNote size={18} />
                    </button>
                </div>
                {eventos.length === 0 ? (
                    <p className="text-sm text-slate-400">{carregando ? 'Carregando…' : 'Nada registrado ainda.'}</p>
                ) : (
                    <ol className="relative border-l-2 border-slate-100 ml-1.5 space-y-3">
                        {eventos.map((e) => (
                            <li key={e.id} className="pl-4 relative">
                                <span className={`absolute -left-[7px] top-1 w-3 h-3 rounded-full border-2 border-white ${e.type.startsWith('contato') ? 'bg-emerald-500' : e.type.startsWith('aviso') ? 'bg-amber-500' : e.type === 'nota' ? 'bg-slate-700' : 'bg-blue-500'}`} aria-hidden="true" />
                                <p className="text-sm font-semibold text-slate-800">
                                    {ROTULO_EVENTO[e.type] || e.type}
                                    {descricaoEvento(e) && <span className="font-normal text-slate-600"> · {descricaoEvento(e)}</span>}
                                </p>
                                {e.note && <p className="text-sm text-slate-700 whitespace-pre-wrap">{e.note}</p>}
                                <p className="text-[11px] text-slate-400">{formatDateTime(e.created_at)} · {e.actor === 'admin' ? 'você' : 'automático'}</p>
                            </li>
                        ))}
                    </ol>
                )}
            </Secao>

            {lead.commission_value ? (
                <p className="text-xs text-slate-500 text-center">Comissão registrada: <strong>{formatMoney(lead.commission_value)}</strong></p>
            ) : null}
        </Drawer>
    );
};

export default LeadDetail;
