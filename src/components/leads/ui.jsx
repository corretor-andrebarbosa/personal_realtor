import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { CHANNEL_GROUPS, channelGroup, channelLabel } from '../../lib/crm';

/** Etiqueta pequena. */
export const Badge = ({ children, className = '', title }) => (
    <span title={title} className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wide ${className}`}>
        {children}
    </span>
);

const GROUP_STYLE = {
    pago: 'bg-orange-50 text-orange-700 ring-1 ring-orange-200',
    organico: 'bg-blue-50 text-blue-700 ring-1 ring-blue-200',
    outros: 'bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200',
};

/** Canal de origem com cor do grupo (patrocinado / orgânico / outros). */
export const ChannelBadge = ({ channel, long = false }) => {
    if (!channel) {
        return <Badge className="bg-slate-100 text-slate-500" title="Sem dados de navegação (lead antigo, bloqueador ou cadastro manual)">Origem não identificada</Badge>;
    }
    const g = channelGroup(channel);
    return (
        <Badge className={GROUP_STYLE[g]} title={CHANNEL_GROUPS[g]?.label}>
            <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: CHANNEL_GROUPS[g]?.color }} aria-hidden="true" />
            {channelLabel(channel, { long })}
        </Badge>
    );
};

const TEMP_STYLE = {
    Quente: 'bg-red-100 text-red-600',
    Morno: 'bg-amber-100 text-amber-700',
    Frio: 'bg-sky-100 text-sky-700',
    Agendado: 'bg-blue-100 text-[var(--primary-color)]',
};
export const TemperatureBadge = ({ status }) => (
    <Badge className={TEMP_STYLE[status] || 'bg-slate-100 text-slate-500'}>{status || '—'}</Badge>
);

/** Indicador com número grande. */
export const StatTile = ({ label, value, hint, tone = 'default', icon: Icon, onClick, active }) => {
    const tones = {
        default: 'text-slate-900',
        alerta: 'text-red-600',
        bom: 'text-emerald-700',
    };
    const Comp = onClick ? 'button' : 'div';
    return (
        <Comp
            type={onClick ? 'button' : undefined}
            onClick={onClick}
            className={`text-left bg-white rounded-2xl p-4 border shadow-sm transition-all ${active ? 'border-[var(--primary-color)] ring-2 ring-[var(--primary-color)]/20' : 'border-slate-100'} ${onClick ? 'hover:shadow-md' : ''}`}
        >
            <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5">
                {Icon && <Icon size={13} className="shrink-0" aria-hidden="true" />}
                {label}
            </p>
            <p className={`text-2xl font-extrabold mt-1 leading-tight ${tones[tone] || tones.default}`}>{value}</p>
            {hint && <p className="text-xs text-slate-500 mt-0.5">{hint}</p>}
        </Comp>
    );
};

/** Lista de barras (nome, barra, número) — leitura direta sem precisar de passar o mouse. */
export const MeterList = ({ rows, total, color = '#257de0', format = (v) => v, empty = 'Sem dados no período.' }) => {
    if (!rows || !rows.length) return <p className="text-sm text-slate-400">{empty}</p>;
    const max = Math.max(...rows.map((r) => r.value), 1);
    return (
        <ul className="space-y-2.5">
            {rows.map((r) => (
                <li key={r.key}>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="font-semibold text-slate-700 truncate" title={r.title || r.label}>{r.label}</span>
                        <span className="text-xs font-bold text-slate-600 tabular-nums shrink-0">
                            {format(r.value)}
                            {total ? <span className="text-slate-400 font-semibold"> · {Math.round((r.value / total) * 100)}%</span> : null}
                            {r.extra ? <span className="text-slate-400 font-semibold"> · {r.extra}</span> : null}
                        </span>
                    </div>
                    <div className="h-1.5 bg-slate-100 rounded-full mt-1 overflow-hidden">
                        <div className="h-full rounded-full" style={{ width: `${Math.max(2, (r.value / max) * 100)}%`, backgroundColor: r.color || color }} />
                    </div>
                </li>
            ))}
        </ul>
    );
};

export const Card = ({ title, icon: Icon, action, children, className = '' }) => (
    <section className={`bg-white rounded-2xl p-5 border border-slate-100 shadow-sm ${className}`}>
        {(title || action) && (
            <div className="flex items-center justify-between gap-3 mb-4">
                <h2 className="text-xs font-bold text-slate-500 uppercase tracking-widest flex items-center gap-2">
                    {Icon && <Icon size={14} aria-hidden="true" />} {title}
                </h2>
                {action}
            </div>
        )}
        {children}
    </section>
);

/** Painel lateral (no celular ocupa a tela). Fecha com Esc. */
export const Drawer = ({ open, onClose, title, children, footer, wide = false }) => {
    useEffect(() => {
        if (!open) return undefined;
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        document.addEventListener('keydown', onKey);
        const overflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => {
            document.removeEventListener('keydown', onKey);
            document.body.style.overflow = overflow;
        };
    }, [open, onClose]);
    if (!open) return null;
    return (
        <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
            <button type="button" className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" aria-label="Fechar" onClick={onClose} />
            <div className={`relative h-full w-full ${wide ? 'sm:max-w-2xl' : 'sm:max-w-xl'} bg-slate-50 shadow-2xl flex flex-col`}>
                <div className="flex items-center justify-between gap-3 px-5 py-4 bg-white border-b border-slate-100">
                    <div className="min-w-0 flex-1">{title}</div>
                    <button type="button" onClick={onClose} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100" aria-label="Fechar">
                        <X size={20} />
                    </button>
                </div>
                <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">{children}</div>
                {footer && <div className="px-5 py-3 bg-white border-t border-slate-100">{footer}</div>}
            </div>
        </div>
    );
};

/** Janela central (sobe de baixo no celular). */
export const Modal = ({ open, onClose, title, children, footer }) => {
    useEffect(() => {
        if (!open) return undefined;
        const onKey = (e) => { if (e.key === 'Escape') onClose(); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [open, onClose]);
    if (!open) return null;
    return (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : undefined}>
            <button type="button" className="absolute inset-0 bg-black/40 backdrop-blur-sm" aria-label="Fechar" onClick={onClose} />
            <div className="relative bg-white rounded-t-2xl sm:rounded-2xl w-full max-w-lg max-h-[92vh] flex flex-col shadow-2xl">
                <div className="flex justify-between items-center px-6 pt-5 pb-3">
                    <h3 className="text-lg font-bold text-slate-800">{title}</h3>
                    <button type="button" onClick={onClose} className="p-1 text-slate-400 hover:text-slate-600" aria-label="Fechar"><X size={20} /></button>
                </div>
                <div className="px-6 pb-4 overflow-y-auto">{children}</div>
                {footer && <div className="px-6 py-4 border-t border-slate-100">{footer}</div>}
            </div>
        </div>
    );
};

export const Field = ({ label, children, hint }) => (
    <label className="block">
        <span className="block text-xs font-bold text-slate-500 mb-1">{label}</span>
        {children}
        {hint && <span className="block text-[11px] text-slate-400 mt-1">{hint}</span>}
    </label>
);

export const inputClass = 'w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-sm outline-none focus:border-[var(--primary-color)]';

/** Aviso flutuante simples. */
export const Toast = ({ message, tone = 'info', onClose }) => {
    useEffect(() => {
        if (!message) return undefined;
        const t = setTimeout(onClose, 4500);
        return () => clearTimeout(t);
    }, [message, onClose]);
    if (!message) return null;
    const tones = { info: 'bg-slate-800', erro: 'bg-red-600', ok: 'bg-emerald-600' };
    return (
        <div role="status" className={`fixed bottom-20 left-1/2 -translate-x-1/2 z-[60] ${tones[tone]} text-white text-sm font-semibold px-4 py-2.5 rounded-xl shadow-lg max-w-[90vw]`}>
            {message}
        </div>
    );
};
