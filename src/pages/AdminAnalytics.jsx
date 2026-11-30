import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import {
    BarChart2, Users, MousePointerClick, Eye, Target, MessageCircle, Radio, RotateCcw, Loader2, Globe, MapPin,
    Smartphone, LogIn, FileText, Building2, Megaphone, Link2, Copy, QrCode, Compass, Activity,
} from 'lucide-react';
import { supabase } from '../lib/supabaseClient';
import {
    CHANNEL_GROUPS, channelGroup, channelLabel, formatDayMonth, formatDateTime, formatDuration, formatInt, formatMoney,
    formatPct, localDayKey, UTM_PRESETS, buildTrackedLink,
} from '../lib/crm';
import { Card, ChannelBadge, MeterList, StatTile, Toast } from '../components/leads/ui';

const PERIODOS = [
    { chave: 'hoje', rotulo: 'Hoje' },
    { chave: 7, rotulo: '7 dias' },
    { chave: 30, rotulo: '30 dias' },
    { chave: 90, rotulo: '90 dias' },
];
const GRUPOS = ['pago', 'organico', 'outros'];

const bandeira = (cc) => (cc && /^[A-Z]{2}$/.test(cc)
    ? String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 - 65 + c.charCodeAt(0)))
    : '🌍');
let nomesPais = null;
const nomePais = (cc) => {
    try {
        nomesPais = nomesPais || new Intl.DisplayNames(['pt-BR'], { type: 'region' });
        return nomesPais.of(cc) || cc;
    } catch {
        return cc;
    }
};

function inicioDoPeriodo(chave) {
    if (chave === 'hoje') {
        const hoje = localDayKey(new Date()); // AAAA-MM-DD em João Pessoa
        return new Date(`${hoje}T00:00:00-03:00`);
    }
    return new Date(Date.now() - chave * 86400000);
}

/** Dias do período (para o gráfico não pular dias sem visita). */
function diasDoPeriodo(desde, ate) {
    const dias = [];
    const d = new Date(`${localDayKey(desde)}T12:00:00-03:00`);
    const fim = localDayKey(ate);
    for (let i = 0; i < 120; i++) {
        const k = localDayKey(d);
        dias.push(k);
        if (k >= fim) break;
        d.setTime(d.getTime() + 86400000);
    }
    return dias;
}

const DicaGrafico = ({ active, payload, label }) => {
    if (!active || !payload || !payload.length) return null;
    const total = payload.reduce((s, p) => s + (p.value || 0), 0);
    return (
        <div className="bg-white border border-slate-200 rounded-xl shadow-lg px-3 py-2 text-xs">
            <p className="font-bold text-slate-800 mb-1">{formatDayMonth(label)} · {total} visitas</p>
            {[...payload].reverse().map((p) => (
                <p key={p.dataKey} className="flex items-center gap-2 text-slate-600">
                    <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: p.color }} aria-hidden="true" />
                    {CHANNEL_GROUPS[p.dataKey].label}: <strong className="text-slate-800">{p.value}</strong>
                </p>
            ))}
        </div>
    );
};

const Tabela = ({ colunas, linhas, vazio = 'Sem dados no período.' }) => (
    linhas.length === 0 ? <p className="text-sm text-slate-400">{vazio}</p> : (
        <div className="overflow-x-auto -mx-1">
            <table className="w-full text-sm">
                <thead>
                    <tr className="text-[11px] uppercase tracking-wider text-slate-500 border-b border-slate-100">
                        {colunas.map((c) => <th key={c.chave} scope="col" className={`py-2 px-1 font-bold ${c.num ? 'text-right' : 'text-left'}`}>{c.titulo}</th>)}
                    </tr>
                </thead>
                <tbody>
                    {linhas.map((l, i) => (
                        <tr key={l.key || i} className="border-b border-slate-50 last:border-0">
                            {colunas.map((c) => (
                                <td key={c.chave} className={`py-2 px-1 ${c.num ? 'text-right tabular-nums text-slate-700' : 'text-slate-800'}`}>
                                    {c.render ? c.render(l) : l[c.chave]}
                                </td>
                            ))}
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    )
);

const GeradorLinks = ({ notify }) => {
    const [base, setBase] = useState('https://andrebarbosaimoveis.com/imoveis');
    const [preset, setPreset] = useState('instagram');
    const [campanha, setCampanha] = useState('');
    const p = UTM_PRESETS.find((x) => x.key === preset) || UTM_PRESETS[0];
    const link = buildTrackedLink(base, { source: p.source, medium: p.medium, campaign: campanha });
    const copiar = async () => {
        try {
            await navigator.clipboard.writeText(link);
            notify('Link copiado.', 'ok');
        } catch {
            notify('Copie manualmente.', 'erro');
        }
    };
    return (
        <Card title="Link rastreável" icon={Link2}>
            <p className="text-sm text-slate-600 mb-3">
                Use nos posts, na bio, no status do WhatsApp e nas placas: a visita aparece com a origem certa em vez de “Direto”.
            </p>
            <div className="grid sm:grid-cols-3 gap-2">
                <label className="sm:col-span-3 text-xs font-bold text-slate-500">Página
                    <input value={base} onChange={(e) => setBase(e.target.value)} className="mt-1 w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm" />
                </label>
                <label className="text-xs font-bold text-slate-500">Onde vai divulgar
                    <select value={preset} onChange={(e) => setPreset(e.target.value)} className="mt-1 w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm">
                        {UTM_PRESETS.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                    </select>
                </label>
                <label className="sm:col-span-2 text-xs font-bold text-slate-500">Nome da campanha
                    <input value={campanha} onChange={(e) => setCampanha(e.target.value)} placeholder="ex.: pipa-golf-lancamento" className="mt-1 w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm" />
                </label>
            </div>
            <p className="mt-3 text-xs font-mono break-all bg-slate-50 rounded-xl p-3 text-slate-700">{link}</p>
            <div className="flex gap-2 mt-2">
                <button type="button" onClick={copiar} className="flex-1 py-2.5 rounded-xl bg-slate-800 text-white text-sm font-bold flex items-center justify-center gap-2"><Copy size={15} /> Copiar link</button>
                <a href={`https://api.qrserver.com/v1/create-qr-code/?size=600x600&margin=12&data=${encodeURIComponent(link)}`} target="_blank" rel="noopener noreferrer"
                    className="py-2.5 px-4 rounded-xl border border-slate-200 text-sm font-bold text-slate-700 flex items-center gap-2 hover:bg-slate-50">
                    <QrCode size={15} /> QR code
                </a>
            </div>
        </Card>
    );
};

export default function AdminAnalytics() {
    const [periodo, setPeriodo] = useState(30);
    const [dados, setDados] = useState(null);
    const [carregando, setCarregando] = useState(true);
    const [erro, setErro] = useState('');
    const [toast, setToast] = useState({ message: '', tone: 'info' });
    const notify = useCallback((message, tone = 'info') => setToast({ message, tone }), []);

    const carregar = useCallback(async () => {
        setCarregando(true);
        const desde = inicioDoPeriodo(periodo);
        const ate = new Date(Date.now() + 60000);
        const { data, error } = await supabase.rpc('crm_painel_trafego', { p_desde: desde.toISOString(), p_ate: ate.toISOString() });
        if (error) {
            setErro(/42501|acesso negado/i.test(error.message) ? 'Sem permissão — entre de novo no painel.' : error.message);
        } else {
            setErro('');
            setDados({ ...data, _desde: desde, _ate: new Date() });
        }
        setCarregando(false);
    }, [periodo]);

    useEffect(() => { carregar(); }, [carregar]);
    // "Agora no site" atualiza sozinho
    useEffect(() => {
        const t = setInterval(() => { if (document.visibilityState === 'visible') carregar(); }, 60000);
        return () => clearInterval(t);
    }, [carregar]);

    const d = dados || {};
    const totais = d.totais || {};
    const porCanal = d.por_canal || [];
    const sessoes = totais.sessoes || 0;

    const grupos = useMemo(() => {
        const g = { pago: 0, organico: 0, outros: 0 };
        for (const c of porCanal) g[channelGroup(c.canal)] += c.sessoes;
        return g;
    }, [porCanal]);

    const serie = useMemo(() => {
        if (!dados) return [];
        const mapa = new Map(diasDoPeriodo(dados._desde, dados._ate).map((dia) => [dia, { dia, pago: 0, organico: 0, outros: 0 }]));
        for (const r of d.por_dia || []) {
            const linha = mapa.get(r.dia);
            if (linha) linha[channelGroup(r.canal)] += r.sessoes;
        }
        return [...mapa.values()];
    }, [dados, d.por_dia]);

    const leadsGoogle = (d.leads_por_canal || {}).google_ads || 0;
    const custo = d.custos || {};
    const temCusto = Number(custo.dias) > 0;
    const whatsapp = (d.eventos || {}).whatsapp_click || 0;

    return (
        <div className="min-h-screen bg-slate-50 pb-24">
            <div className="max-w-6xl mx-auto px-4 pt-6 space-y-4">
                <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 bg-[var(--primary-color)] rounded-2xl flex items-center justify-center text-white"><BarChart2 size={20} /></div>
                        <div>
                            <h1 className="text-xl font-extrabold text-slate-900">Analytics</h1>
                            <p className="text-xs text-slate-500">De onde vêm as visitas, quem acessa e o que vira lead</p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <div className="flex bg-white border border-slate-200 rounded-xl p-0.5" role="group" aria-label="Período">
                            {PERIODOS.map((p) => (
                                <button key={p.rotulo} type="button" onClick={() => setPeriodo(p.chave)}
                                    className={`px-2.5 py-1.5 text-xs font-bold rounded-lg ${periodo === p.chave ? 'bg-[var(--primary-color)] text-white' : 'text-slate-500 hover:text-slate-800'}`}>
                                    {p.rotulo}
                                </button>
                            ))}
                        </div>
                        <button type="button" onClick={carregar} className="p-2 rounded-xl bg-white border border-slate-200 text-slate-500 hover:text-slate-800" aria-label="Atualizar">
                            <RotateCcw size={16} className={carregando ? 'animate-spin' : ''} />
                        </button>
                    </div>
                </div>

                {erro && <p className="text-sm bg-red-50 text-red-700 border border-red-200 rounded-xl px-3 py-2" role="alert">Não foi possível carregar: {erro}</p>}

                {!dados && carregando ? (
                    <div className="flex justify-center py-24"><Loader2 className="animate-spin text-[var(--primary-color)]" size={32} /></div>
                ) : dados && (
                    <>
                        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-7 gap-3">
                            <StatTile icon={Users} label="Visitantes" value={formatInt(totais.visitantes)} hint={`${formatInt(totais.novos_visitantes)} novos`} />
                            <StatTile icon={MousePointerClick} label="Visitas" value={formatInt(sessoes)} hint={`duração média ${formatDuration((totais.duracao_media_s || 0) / 60)}`} />
                            <StatTile icon={Eye} label="Páginas vistas" value={formatInt(totais.pageviews)} hint={sessoes ? `${(totais.pageviews / sessoes).toFixed(1).replace('.', ',')} por visita` : '—'} />
                            <StatTile icon={Target} label="Leads" value={formatInt(d.leads)} tone={d.leads ? 'bom' : 'default'} hint={`conversão ${formatPct(d.leads, totais.visitantes)}`} />
                            <StatTile icon={MessageCircle} label="Cliques WhatsApp" value={formatInt(whatsapp)} hint={sessoes ? `${formatPct(whatsapp, sessoes)} das visitas` : 'no período'} />
                            <StatTile icon={Activity} label="Rejeição" value={formatPct(totais.rejeicao || 0, 1, 0)} hint="saíram sem interagir" />
                            <StatTile icon={Radio} label="Agora no site" value={formatInt(d.agora)} tone={d.agora ? 'bom' : 'default'} hint="últimos 5 min" />
                        </div>

                        {/* Patrocinado × orgânico × outros */}
                        <Card title="Patrocinado × orgânico" icon={Compass}>
                            {sessoes === 0 ? (
                                <p className="text-sm text-slate-400">Ainda sem visitas no período. O rastreamento passa a contar assim que o site novo estiver no ar.</p>
                            ) : (
                                <>
                                    <div className="flex h-3 rounded-full overflow-hidden gap-[2px] bg-white" role="img"
                                        aria-label={GRUPOS.map((g) => `${CHANNEL_GROUPS[g].label} ${formatPct(grupos[g], sessoes)}`).join(', ')}>
                                        {GRUPOS.filter((g) => grupos[g] > 0).map((g) => (
                                            <div key={g} style={{ width: `${(grupos[g] / sessoes) * 100}%`, backgroundColor: CHANNEL_GROUPS[g].color }} />
                                        ))}
                                    </div>
                                    <div className="grid grid-cols-3 gap-3 mt-3">
                                        {GRUPOS.map((g) => (
                                            <div key={g}>
                                                <p className="text-xs font-bold text-slate-500 flex items-center gap-1.5">
                                                    <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: CHANNEL_GROUPS[g].color }} aria-hidden="true" />
                                                    {CHANNEL_GROUPS[g].label}
                                                </p>
                                                <p className="text-lg font-extrabold text-slate-900">{formatPct(grupos[g], sessoes, 0)}</p>
                                                <p className="text-xs text-slate-500">{formatInt(grupos[g])} visitas</p>
                                            </div>
                                        ))}
                                    </div>
                                </>
                            )}
                        </Card>

                        <Card title="Visitas por dia" icon={BarChart2}>
                            <div className="flex gap-4 text-xs text-slate-600 mb-2 flex-wrap" aria-hidden="true">
                                {GRUPOS.map((g) => (
                                    <span key={g} className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: CHANNEL_GROUPS[g].color }} />{CHANNEL_GROUPS[g].label}</span>
                                ))}
                            </div>
                            <div className="h-56">
                                <ResponsiveContainer width="100%" height="100%">
                                    <BarChart data={serie} margin={{ top: 4, right: 4, left: -20, bottom: 0 }} barCategoryGap="20%">
                                        <CartesianGrid vertical={false} stroke="#e7e7e7" />
                                        <XAxis dataKey="dia" tickFormatter={formatDayMonth} tick={{ fontSize: 11, fill: '#666666' }} axisLine={{ stroke: '#c2c2c2' }} tickLine={false} minTickGap={16} />
                                        <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#666666' }} axisLine={false} tickLine={false} />
                                        <Tooltip content={<DicaGrafico />} cursor={{ fill: 'rgba(15,23,42,0.04)' }} />
                                        {GRUPOS.map((g, i) => (
                                            <Bar key={g} dataKey={g} stackId="v" fill={CHANNEL_GROUPS[g].color} stroke="#ffffff" strokeWidth={2}
                                                radius={i === GRUPOS.length - 1 ? [4, 4, 0, 0] : 0} isAnimationActive={false} />
                                        ))}
                                    </BarChart>
                                </ResponsiveContainer>
                            </div>
                        </Card>

                        <Card title="Canais" icon={Compass}>
                            <Tabela
                                colunas={[
                                    { chave: 'canal', titulo: 'Origem', render: (l) => <ChannelBadge channel={l.canal} long /> },
                                    { chave: 'sessoes', titulo: 'Visitas', num: true, render: (l) => formatInt(l.sessoes) },
                                    { chave: 'visitantes', titulo: 'Pessoas', num: true, render: (l) => formatInt(l.visitantes) },
                                    { chave: 'whatsapp', titulo: 'WhatsApp', num: true },
                                    { chave: 'leads', titulo: 'Leads', num: true },
                                    { chave: 'conv', titulo: 'Conversão', num: true, render: (l) => formatPct(l.leads, l.visitantes) },
                                ]}
                                linhas={porCanal.map((c) => ({ ...c, key: c.canal }))}
                            />
                        </Card>

                        <Card title="Google Ads" icon={Megaphone}>
                            {temCusto ? (
                                <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
                                    <StatTile label="Investido" value={formatMoney(custo.custo, { cents: true })} />
                                    <StatTile label="Cliques" value={formatInt(custo.cliques)} hint={`${formatInt(custo.impressoes)} impressões`} />
                                    <StatTile label="Custo por clique" value={custo.cliques ? formatMoney(custo.custo / custo.cliques, { cents: true }) : '—'} />
                                    <StatTile label="Leads do Google Ads" value={formatInt(leadsGoogle)} />
                                    <StatTile label="Custo por lead" value={leadsGoogle ? formatMoney(custo.custo / leadsGoogle, { cents: true }) : '—'} tone={leadsGoogle ? 'default' : 'alerta'} />
                                </div>
                            ) : (
                                <p className="text-sm text-slate-600 mb-3">
                                    Para ver investimento, custo por clique e <strong>custo por lead</strong>, instale o script do Google Ads em{' '}
                                    <Link to="/leads" className="font-bold text-[var(--primary-color)] underline">Leads → Automações</Link> (uma vez só; depois é automático).
                                </p>
                            )}
                            <Tabela
                                colunas={[
                                    { chave: 'campanha', titulo: 'Campanha', render: (l) => <span className="font-semibold">{l.campanha || '(sem nome)'}</span> },
                                    { chave: 'canal', titulo: 'Origem', render: (l) => channelLabel(l.canal) },
                                    { chave: 'sessoes', titulo: 'Visitas', num: true },
                                    { chave: 'leads', titulo: 'Leads', num: true },
                                    { chave: 'custo', titulo: 'Custo', num: true, render: (l) => (Number(l.custo) ? formatMoney(l.custo) : '—') },
                                    { chave: 'cpl', titulo: 'Por lead', num: true, render: (l) => (Number(l.custo) && l.leads ? formatMoney(l.custo / l.leads) : '—') },
                                ]}
                                linhas={(d.campanhas || []).map((c, i) => ({ ...c, key: `${c.campanha}-${c.canal}-${i}` }))}
                                vazio="Nenhuma visita de campanha no período. Links com utm_campaign e anúncios aparecem aqui."
                            />
                        </Card>

                        <div className="grid lg:grid-cols-2 gap-4">
                            <Card title="Sites e fontes que trazem visitas" icon={Link2}>
                                <MeterList
                                    total={sessoes}
                                    rows={(d.origens || []).slice(0, 10).map((o) => ({
                                        key: `${o.origem}-${o.meio}-${o.canal}`,
                                        label: `${o.origem}${o.meio ? ` / ${o.meio}` : ''}`,
                                        value: o.sessoes,
                                        extra: o.leads ? `${o.leads} lead${o.leads > 1 ? 's' : ''}` : null,
                                        color: CHANNEL_GROUPS[channelGroup(o.canal)].color,
                                    }))}
                                />
                            </Card>
                            <Card title="Onde estão os visitantes" icon={MapPin}>
                                <MeterList
                                    total={sessoes}
                                    rows={(d.cidades || []).slice(0, 10).map((c) => ({
                                        key: `${c.cidade}-${c.uf}-${c.pais}`,
                                        label: `${c.cidade}${c.uf ? `/${c.uf}` : ''}${c.pais && c.pais !== 'BR' ? ` · ${bandeira(c.pais)}` : ''}`,
                                        value: c.sessoes,
                                        extra: c.leads ? `${c.leads} lead${c.leads > 1 ? 's' : ''}` : null,
                                    }))}
                                />
                            </Card>
                            <Card title="Estados" icon={MapPin}>
                                <MeterList total={sessoes} rows={(d.estados || []).map((e) => ({ key: `${e.uf}-${e.pais}`, label: `${e.nome || e.uf}${e.pais !== 'BR' ? ` (${e.pais})` : ''}`, value: e.sessoes }))} />
                            </Card>
                            <Card title="Países" icon={Globe}>
                                <MeterList total={sessoes} rows={(d.paises || []).map((p) => ({ key: p.pais, label: `${bandeira(p.pais)} ${p.pais === '??' ? 'Desconhecido' : nomePais(p.pais)}`, value: p.sessoes }))} />
                            </Card>
                            <Card title="Páginas de entrada" icon={LogIn}>
                                <MeterList total={sessoes} rows={(d.paginas_entrada || []).map((p) => ({
                                    key: p.pagina, label: p.pagina || '/', title: p.pagina, value: p.sessoes,
                                    extra: `${Math.round((p.rejeicao || 0) * 100)}% rejeição${p.leads ? ` · ${p.leads} lead${p.leads > 1 ? 's' : ''}` : ''}`,
                                }))} />
                            </Card>
                            <Card title="Páginas mais vistas" icon={FileText}>
                                <MeterList total={totais.pageviews} rows={(d.paginas || []).map((p) => ({ key: p.pagina, label: p.pagina || '/', title: p.titulo, value: p.views }))} />
                            </Card>
                        </div>

                        <Card title="Imóveis mais vistos" icon={Building2}>
                            <Tabela
                                colunas={[
                                    { chave: 'titulo', titulo: 'Imóvel', render: (l) => <Link to={`/properties/${l.id}`} className="font-semibold hover:text-[var(--primary-color)] line-clamp-1">{l.titulo}</Link> },
                                    { chave: 'views', titulo: 'Visualizações', num: true },
                                    { chave: 'visitantes', titulo: 'Pessoas', num: true },
                                    { chave: 'whatsapp', titulo: 'WhatsApp', num: true },
                                    { chave: 'leads', titulo: 'Leads', num: true },
                                ]}
                                linhas={(d.imoveis || []).map((i) => ({ ...i, key: i.id }))}
                            />
                        </Card>

                        <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-4">
                            <Card title="Aparelhos" icon={Smartphone}>
                                <MeterList total={sessoes} rows={(d.dispositivos || []).map((x) => ({ key: x.nome, label: { mobile: 'Celular', desktop: 'Computador', tablet: 'Tablet' }[x.nome] || x.nome, value: x.sessoes }))} />
                            </Card>
                            <Card title="Navegadores">
                                <MeterList total={sessoes} rows={(d.navegadores || []).map((x) => ({ key: x.nome, label: x.nome, value: x.sessoes }))} />
                            </Card>
                            <Card title="Sistemas">
                                <MeterList total={sessoes} rows={(d.sistemas || []).map((x) => ({ key: x.nome, label: x.nome, value: x.sessoes }))} />
                            </Card>
                            <Card title="Provedor / empresa">
                                <MeterList total={sessoes} rows={(d.provedores || []).map((x) => ({ key: x.nome, label: x.nome, value: x.sessoes }))} empty="Sem dados." />
                            </Card>
                        </div>

                        <Card title="Quem está acessando (visitas recentes)" icon={Users}>
                            <p className="text-xs text-slate-500 mb-3">
                                Visitantes são anônimos até deixarem contato. O <strong>código</strong> é o mesmo que aparece no fim da mensagem do WhatsApp — use-o em Novo lead para ligar a conversa a estas visitas.
                            </p>
                            <Tabela
                                colunas={[
                                    { chave: 'ultimo', titulo: 'Quando', render: (l) => <span className="whitespace-nowrap text-xs">{formatDateTime(l.ultimo)}</span> },
                                    { chave: 'local', titulo: 'Local', render: (l) => <span className="text-xs">{[l.cidade, l.uf].filter(Boolean).join('/') || '—'}{l.pais && l.pais !== 'BR' ? ` ${bandeira(l.pais)}` : ''}</span> },
                                    { chave: 'canal', titulo: 'Origem', render: (l) => <span className="flex flex-col gap-0.5"><ChannelBadge channel={l.canal} />{(l.origem || l.campanha) && <span className="text-[11px] text-slate-500">{[l.origem, l.campanha].filter(Boolean).join(' · ')}</span>}</span> },
                                    { chave: 'entrada', titulo: 'Entrou em', render: (l) => <span className="text-xs break-all">{l.entrada}</span> },
                                    { chave: 'pageviews', titulo: 'Págs.', num: true },
                                    { chave: 'aparelho', titulo: 'Aparelho', render: (l) => <span className="text-xs">{[l.aparelho === 'mobile' ? 'Celular' : l.aparelho === 'desktop' ? 'Computador' : l.aparelho, l.navegador].filter(Boolean).join(' · ')}{l.provedor ? <span className="block text-[11px] text-slate-400">{l.provedor}</span> : null}</span> },
                                    { chave: 'codigo', titulo: 'Código', render: (l) => <span className="font-mono text-xs">{l.codigo || '—'}{l.visitas > 1 ? <span className="block text-[11px] text-slate-400">{l.visitas}ª visita</span> : null}</span> },
                                    { chave: 'lead', titulo: 'Lead', render: (l) => (l.lead_id ? <Link to={`/leads?lead=${l.lead_id}`} className="text-xs font-bold text-[var(--primary-color)] hover:underline">{l.lead_nome || 'Ver'}</Link> : <span className="text-xs text-slate-400">—</span>) },
                                ]}
                                linhas={(d.recentes || []).map((r) => ({ ...r, key: r.id }))}
                                vazio="Nenhuma visita registrada no período."
                            />
                        </Card>

                        <GeradorLinks notify={notify} />

                        <p className="text-[11px] text-slate-400 text-center">
                            Medição própria, sem cookies de terceiros e sem guardar IP. Suas visitas (aparelho logado no painel) não entram. Dados de navegação são apagados após 25 meses.
                        </p>
                    </>
                )}
            </div>
            <Toast message={toast.message} tone={toast.tone} onClose={() => setToast({ message: '', tone: 'info' })} />
        </div>
    );
}
