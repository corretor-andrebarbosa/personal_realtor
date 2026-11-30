import React, { useState } from 'react';
import { Save, Loader2 } from 'lucide-react';
import { useProperties } from '../../contexts/PropertyContext';
import { MANUAL_ORIGINS, TEMPERATURES } from '../../lib/crm';
import { Field, inputClass, Modal } from './ui';

const VAZIO = {
    name: '', phone: '', email: '', interest: '', budget: '', status: 'Quente', channel: 'mensageiro',
    ref_code: '', property_id: '', purchase_timeline: '', jaConversei: true,
};

const PRAZOS = ['Imediatamente', 'Em até 3 meses', 'De 3 a 6 meses', 'Mais de 6 meses', 'Só estou pesquisando'];

/**
 * Cadastro manual (contato que chegou pelo WhatsApp, telefone, indicação...).
 * Com o código que aparece no fim da mensagem do WhatsApp — "(cód. K7M2Q)" — o
 * banco liga o lead às visitas dele no site e preenche origem, campanha e cidade.
 */
const NewLeadModal = ({ open, onClose, onSave }) => {
    const { properties } = useProperties();
    const [form, setForm] = useState(VAZIO);
    const [salvando, setSalvando] = useState(false);
    const [erro, setErro] = useState('');

    const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

    const salvar = async () => {
        setErro('');
        if (form.name.trim().length < 2) return setErro('Informe o nome.');
        if (String(form.phone).replace(/\D/g, '').length < 10) return setErro('Informe o WhatsApp com DDD.');
        setSalvando(true);
        const codigo = form.ref_code.replace(/[^a-z0-9]/gi, '').toUpperCase();
        const r = await onSave({
            name: form.name.trim(),
            phone: form.phone,
            email: form.email.trim() || null,
            interest: form.interest.trim() || null,
            budget: form.budget.trim() || null,
            status: form.status,
            // com código, o canal vem do histórico no site; sem código, vale o escolhido
            channel: codigo ? undefined : form.channel,
            ref_code: codigo || null,
            property_id: form.property_id ? Number(form.property_id) : null,
            purchase_timeline: form.purchase_timeline || null,
            first_contact_at: form.jaConversei ? new Date().toISOString() : null,
            source: 'manual',
        });
        setSalvando(false);
        if (r.ok) {
            setForm(VAZIO);
            onClose();
        } else {
            setErro(r.error || 'Não foi possível salvar.');
        }
    };

    return (
        <Modal
            open={open}
            onClose={onClose}
            title="Novo lead"
            footer={(
                <>
                    {erro && <p className="text-sm text-red-600 font-semibold mb-2" role="alert">{erro}</p>}
                    <button type="button" onClick={salvar} disabled={salvando}
                        className="w-full py-3 bg-[var(--primary-color)] text-white rounded-xl font-bold flex items-center justify-center gap-2 disabled:opacity-60">
                        {salvando ? <Loader2 size={18} className="animate-spin" /> : <Save size={18} />} Salvar lead
                    </button>
                </>
            )}
        >
            <div className="space-y-3">
                <Field label="Nome *">
                    <input className={inputClass} value={form.name} onChange={set('name')} placeholder="Nome do lead" maxLength={80} autoFocus />
                </Field>
                <div className="grid grid-cols-2 gap-3">
                    <Field label="WhatsApp *">
                        <input className={inputClass} value={form.phone} onChange={set('phone')} placeholder="(83) 99999-9999" inputMode="tel" maxLength={20} />
                    </Field>
                    <Field label="E-mail">
                        <input type="email" className={inputClass} value={form.email} onChange={set('email')} maxLength={120} />
                    </Field>
                </div>
                <Field
                    label="Código do WhatsApp (opcional)"
                    hint={'Vem no fim da mensagem de quem clicou no site: "(cód. K7M2Q)". Com ele, a origem do lead (Google Ads, orgânico, cidade, páginas vistas) é preenchida sozinha.'}
                >
                    <input className={`${inputClass} uppercase tracking-widest font-mono`} value={form.ref_code} onChange={set('ref_code')} placeholder="K7M2Q" maxLength={8} />
                </Field>
                {!form.ref_code.trim() && (
                    <Field label="Como chegou até você">
                        <select className={inputClass} value={form.channel} onChange={set('channel')}>
                            {MANUAL_ORIGINS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                        </select>
                    </Field>
                )}
                <Field label="Interesse">
                    <input className={inputClass} value={form.interest} onChange={set('interest')} placeholder="Ex.: apartamento 3 quartos no Bessa" maxLength={200} />
                </Field>
                <Field label="Imóvel">
                    <select className={inputClass} value={form.property_id} onChange={set('property_id')}>
                        <option value="">Nenhum específico</option>
                        {properties.map((p) => <option key={p.id} value={p.id}>{String(p.title || `Imóvel #${p.id}`).slice(0, 80)}</option>)}
                    </select>
                </Field>
                <div className="grid grid-cols-3 gap-3">
                    <Field label="Temperatura">
                        <select className={inputClass} value={form.status} onChange={set('status')}>
                            {TEMPERATURES.map((t) => <option key={t} value={t}>{t}</option>)}
                        </select>
                    </Field>
                    <Field label="Prazo">
                        <select className={inputClass} value={form.purchase_timeline} onChange={set('purchase_timeline')}>
                            <option value="">—</option>
                            {PRAZOS.map((p) => <option key={p} value={p}>{p}</option>)}
                        </select>
                    </Field>
                    <Field label="Orçamento">
                        <input className={inputClass} value={form.budget} onChange={set('budget')} placeholder="R$ 500 mil" maxLength={60} />
                    </Field>
                </div>
                <label className="flex items-center gap-2 text-sm text-slate-700">
                    <input type="checkbox" checked={form.jaConversei} onChange={set('jaConversei')} className="w-4 h-4" />
                    Já conversei com essa pessoa (não gera alerta de “sem resposta”)
                </label>
            </div>
        </Modal>
    );
};

export default NewLeadModal;
