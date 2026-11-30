import React from 'react';
import { Link } from 'react-router-dom';
import { Phone, MessageCircle, Mail, Building2, MapPin, Clock, CalendarClock, ChevronRight, Archive, ArchiveRestore, Trash2, Repeat, Star } from 'lucide-react';
import {
    STAGES, SOURCE_LABELS, formatPhone, formatDateTime, formatAgo, formatSchedule, getInitials, slaState, followUpDue,
} from '../../lib/crm';
import { Badge, ChannelBadge, TemperatureBadge } from './ui';

const SLA_STYLE = {
    critico: 'bg-red-50 text-red-700 ring-1 ring-red-200',
    atencao: 'bg-amber-50 text-amber-800 ring-1 ring-amber-200',
};

/**
 * Cartão do lead na lista. Contato por WhatsApp/ligação a partir daqui fica
 * registrado (1º contato e tempo de resposta).
 */
const LeadCard = ({ lead, now, onOpen, onWhatsApp, onCall, onStage, onArchive, onDelete }) => {
    const sla = slaState(lead, { now });
    const vencido = followUpDue(lead, now);
    const local = [lead.city, lead.region_code].filter(Boolean).join('/');
    const fonte = SOURCE_LABELS[lead.source];

    return (
        <article className="bg-white p-4 rounded-2xl shadow-sm border border-slate-100 flex flex-col gap-3" data-testid="lead-card">
            <div className="flex items-start justify-between gap-2">
                <button type="button" onClick={() => onOpen(lead)} className="flex items-start gap-3 min-w-0 text-left group">
                    <div className="w-10 h-10 rounded-full shrink-0 bg-slate-200 text-slate-600 flex items-center justify-center text-sm font-bold" aria-hidden="true">
                        {getInitials(lead.name)}
                    </div>
                    <div className="min-w-0">
                        <h3 className="font-bold text-slate-800 group-hover:text-[var(--primary-color)] flex items-center gap-1">
                            <span className="truncate">{lead.name || '(sem nome)'}</span>
                            <ChevronRight size={14} className="shrink-0 text-slate-300 group-hover:text-[var(--primary-color)]" aria-hidden="true" />
                        </h3>
                        <p className="text-xs text-slate-500 line-clamp-2">{lead.interest || 'Interesse não informado'}</p>
                        <p className="text-xs text-slate-600 flex items-center gap-x-3 gap-y-0.5 flex-wrap mt-1">
                            <span className="flex items-center gap-1"><Phone size={12} aria-hidden="true" /> {formatPhone(lead.phone)}</span>
                            {lead.email && <span className="flex items-center gap-1 break-all"><Mail size={12} aria-hidden="true" /> {lead.email}</span>}
                        </p>
                    </div>
                </button>
                <div className="flex flex-col items-end gap-1 shrink-0">
                    <TemperatureBadge status={lead.status} />
                    {lead.score != null && (
                        <span className="text-[10px] font-bold text-slate-500 flex items-center gap-0.5" title="Score do lead (0 a 100): prazo de compra, visitas ao site, imóveis vistos, contato completo">
                            <Star size={10} aria-hidden="true" /> {lead.score}
                        </span>
                    )}
                </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
                <ChannelBadge channel={lead.channel} />
                {lead.utm_campaign && <Badge className="bg-slate-100 text-slate-600 normal-case" title="Campanha">{lead.utm_campaign}</Badge>}
                {local && <Badge className="bg-slate-100 text-slate-600 normal-case"><MapPin size={10} aria-hidden="true" />{local}</Badge>}
                {fonte && <Badge className="bg-blue-100 text-[var(--primary-color)]">{fonte}</Badge>}
                {lead.is_returning && <Badge className="bg-violet-100 text-violet-700" title="Mesmo telefone já tinha feito contato antes"><Repeat size={10} aria-hidden="true" />Recorrente</Badge>}
                {lead.sessions_count > 1 && <Badge className="bg-slate-100 text-slate-600 normal-case" title="Visitas ao site antes do contato">{lead.sessions_count} visitas</Badge>}
                {lead.lang && lead.lang !== 'pt' && <Badge className="bg-violet-100 text-violet-700" title="Idioma em que navegava">{lead.lang}</Badge>}
                {lead.property_id && (
                    <Link to={`/properties/${lead.property_id}`} className="text-[10px] font-bold text-[var(--primary-color)] flex items-center gap-1 hover:underline">
                        <Building2 size={11} aria-hidden="true" /> Ver imóvel
                    </Link>
                )}
            </div>

            {sla !== 'ok' ? (
                <p className={`text-xs font-bold rounded-lg px-2.5 py-2 flex items-center gap-1.5 ${SLA_STYLE[sla]}`}>
                    <Clock size={13} aria-hidden="true" /> Sem resposta {formatAgo(lead.created_at, now)} — chame agora
                </p>
            ) : (
                <p className="text-xs text-slate-500 bg-slate-50 rounded-lg px-2.5 py-2 flex items-center gap-1.5 flex-wrap">
                    <Clock size={13} aria-hidden="true" /> Recebido {formatDateTime(lead.created_at)}
                    {lead.budget ? <span>· Orçamento: <strong>{lead.budget}</strong></span> : null}
                </p>
            )}

            {lead.next_action_at && !['ganho', 'perdido'].includes(lead.stage) && (
                <p className={`text-xs rounded-lg px-2.5 py-2 flex items-center gap-1.5 ${vencido ? 'bg-amber-50 text-amber-800 font-bold ring-1 ring-amber-200' : 'bg-slate-50 text-slate-600'}`}>
                    <CalendarClock size={13} aria-hidden="true" />
                    {vencido ? 'Próxima ação vencida: ' : 'Próxima ação: '}{formatSchedule(lead.next_action_at, now)}
                    {lead.next_action ? ` — ${lead.next_action}` : ''}
                </p>
            )}

            <div className="flex items-center gap-2">
                <label className="sr-only" htmlFor={`etapa-${lead.id}`}>Etapa do funil</label>
                <select
                    id={`etapa-${lead.id}`}
                    value={lead.stage || 'novo'}
                    onChange={(e) => onStage(lead, e.target.value)}
                    className="flex-1 text-xs font-bold bg-slate-50 border border-slate-200 rounded-lg px-2 py-2 text-slate-700"
                >
                    {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
                </select>
                <button type="button" onClick={() => onOpen(lead)} className="text-xs font-bold text-[var(--primary-color)] px-3 py-2 rounded-lg bg-blue-50 hover:bg-blue-100">
                    Detalhes
                </button>
            </div>

            <div className="flex gap-2 pt-2 border-t border-slate-50">
                <button type="button" onClick={() => onWhatsApp(lead)} className="flex-1 bg-emerald-50 text-emerald-700 py-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-2 hover:bg-emerald-100">
                    <MessageCircle size={16} aria-hidden="true" /> WhatsApp
                </button>
                <button type="button" onClick={() => onCall(lead)} className="flex-1 bg-blue-50 text-blue-700 py-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-2 hover:bg-blue-100">
                    <Phone size={16} aria-hidden="true" /> Ligar
                </button>
                <button type="button" onClick={() => onArchive(lead)} className="w-10 bg-amber-50 text-amber-700 rounded-lg flex items-center justify-center hover:bg-amber-100" title={lead.archived ? 'Reativar' : 'Arquivar'} aria-label={lead.archived ? 'Reativar' : 'Arquivar'}>
                    {lead.archived ? <ArchiveRestore size={15} /> : <Archive size={15} />}
                </button>
                <button type="button" onClick={() => onDelete(lead)} className="w-10 bg-red-50 text-red-500 rounded-lg flex items-center justify-center hover:bg-red-100" title="Excluir lead" aria-label="Excluir lead">
                    <Trash2 size={15} />
                </button>
            </div>
        </article>
    );
};

export default LeadCard;
