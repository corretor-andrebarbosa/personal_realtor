// Regras e formatos do CRM (leads e analytics), sem React — testado em tests/crm.test.js.
// Datas sempre numéricas e entre aspas: "DD/MM/AAAA", "DD/MM" (rótulos permitidos:
// hoje, amanhã, depois de amanhã). Fuso de João Pessoa.

export const FUSO = 'America/Fortaleza';
const MIN = 60 * 1000;
const DIA = 24 * 60 * MIN;

// ---------------------------------------------------------------------------
// Canais de origem (mesmas chaves da função crm_canal do banco)
// ---------------------------------------------------------------------------
export const CHANNELS = {
    google_ads: { label: 'Google Ads', long: 'Google Ads (pago)', group: 'pago' },
    pago_busca: { label: 'Busca paga', long: 'Busca paga (Bing e outros)', group: 'pago' },
    pago_social: { label: 'Redes (pago)', long: 'Redes sociais — anúncio', group: 'pago' },
    pago_outros: { label: 'Mídia paga', long: 'Outras mídias pagas', group: 'pago' },
    organico: { label: 'Orgânico', long: 'Busca orgânica (Google, Bing...)', group: 'organico' },
    ia: { label: 'IA', long: 'Assistentes de IA (ChatGPT, Gemini...)', group: 'outros' },
    social: { label: 'Redes sociais', long: 'Redes sociais (orgânico)', group: 'outros' },
    mensageiro: { label: 'WhatsApp/Telegram', long: 'Links compartilhados no WhatsApp/Telegram', group: 'outros' },
    email: { label: 'E-mail', long: 'E-mail', group: 'outros' },
    offline: { label: 'Placa/QR', long: 'Placa, QR code e materiais impressos', group: 'outros' },
    indicacao: { label: 'Indicação', long: 'Indicação/parceiros', group: 'outros' },
    portal: { label: 'Portais', long: 'Portais imobiliários', group: 'outros' },
    referencia: { label: 'Outros sites', long: 'Links em outros sites', group: 'outros' },
    direto: { label: 'Direto', long: 'Direto (digitou o endereço, favoritos, app)', group: 'outros' },
};

export const CHANNEL_GROUPS = {
    pago: { label: 'Patrocinado', color: '#f47230' },
    organico: { label: 'Orgânico (busca)', color: '#257de0' },
    outros: { label: 'Direto e outros', color: '#00b894' },
};

export function channelLabel(key, { long = false } = {}) {
    if (!key) return 'Não identificada';
    const c = CHANNELS[key];
    if (!c) return key;
    return long ? c.long : c.label;
}

export function channelGroup(key) {
    return CHANNELS[key]?.group || 'outros';
}

export const isPaidChannel = (key) => channelGroup(key) === 'pago';

// Origem escolhida no cadastro manual → canal
export const MANUAL_ORIGINS = [
    { value: 'mensageiro', label: 'WhatsApp direto' },
    { value: 'indicacao', label: 'Indicação' },
    { value: 'social', label: 'Instagram / redes sociais' },
    { value: 'portal', label: 'Portal imobiliário' },
    { value: 'offline', label: 'Placa / QR / panfleto' },
    { value: 'google_ads', label: 'Anúncio do Google' },
    { value: 'organico', label: 'Achou no Google' },
    { value: 'direto', label: 'Telefone / visita / outro' },
];

export const SOURCE_LABELS = {
    planta_baixa: 'Planta baixa',
    formulario_lp: 'Landing page',
    formulario_site: 'Formulário do site',
    manual: 'Manual',
};

// ---------------------------------------------------------------------------
// Funil e temperatura
// ---------------------------------------------------------------------------
export const STAGES = [
    { key: 'novo', label: 'Novo', short: 'Novo' },
    { key: 'contato', label: 'Em contato', short: 'Contato' },
    { key: 'qualificado', label: 'Qualificado', short: 'Qualif.' },
    { key: 'visita', label: 'Visita', short: 'Visita' },
    { key: 'proposta', label: 'Proposta', short: 'Proposta' },
    { key: 'ganho', label: 'Ganho', short: 'Ganho' },
    { key: 'perdido', label: 'Perdido', short: 'Perdido' },
];
export const OPEN_STAGES = ['novo', 'contato', 'qualificado', 'visita', 'proposta'];
export const stageLabel = (key) => STAGES.find((s) => s.key === key)?.label || 'Novo';

export const TEMPERATURES = ['Quente', 'Morno', 'Frio'];

export const LOST_REASONS = [
    'Sem resposta',
    'Preço / orçamento',
    'Comprou com outro corretor',
    'Desistiu da compra',
    'Financiamento negado',
    'Imóvel não atende',
    'Só pesquisando',
    'Outro',
];

// ---------------------------------------------------------------------------
// Formatos
// ---------------------------------------------------------------------------
function partes(date) {
    const f = new Intl.DateTimeFormat('pt-BR', {
        timeZone: FUSO, day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    });
    const o = {};
    for (const p of f.formatToParts(date)) o[p.type] = p.value;
    return o;
}

const valida = (iso) => {
    if (!iso) return null;
    const d = iso instanceof Date ? iso : new Date(iso);
    return Number.isNaN(d.getTime()) ? null : d;
};

/** "30/11/2026" */
export function formatDate(iso) {
    const d = valida(iso);
    if (!d) return '';
    const p = partes(d);
    return `"${p.day}/${p.month}/${p.year}"`;
}

/** "30/11/2026" 13:01 */
export function formatDateTime(iso) {
    const d = valida(iso);
    if (!d) return '';
    const p = partes(d);
    return `"${p.day}/${p.month}/${p.year}" ${p.hour}:${p.minute}`;
}

/** "30/11" — para eixos de gráfico (aceita "AAAA-MM-DD") */
export function formatDayMonth(isoDay) {
    const m = String(isoDay || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `"${m[3]}/${m[2]}"`;
    const d = valida(isoDay);
    if (!d) return '';
    const p = partes(d);
    return `"${p.day}/${p.month}"`;
}

/** Dia no fuso local como "AAAA-MM-DD" (para comparar dias) */
export function localDayKey(iso) {
    const d = valida(iso);
    if (!d) return '';
    const p = partes(d);
    return `${p.year}-${p.month}-${p.day}`;
}

/**
 * Para agendamentos: "hoje 14:00", "amanhã 09:30", "depois de amanhã 10:00"
 * ou "05/12/2026" 10:00.
 */
export function formatSchedule(iso, now = new Date()) {
    const d = valida(iso);
    if (!d) return '';
    const p = partes(d);
    const hora = `${p.hour}:${p.minute}`;
    const hoje = localDayKey(now);
    const diff = Math.round((Date.parse(localDayKey(d)) - Date.parse(hoje)) / DIA);
    if (diff === 0) return `hoje ${hora}`;
    if (diff === 1) return `amanhã ${hora}`;
    if (diff === 2) return `depois de amanhã ${hora}`;
    return `"${p.day}/${p.month}/${p.year}" ${hora}`;
}

/** 65 → "1h05"; 1500 → "1d 1h"; 0,4 → "menos de 1 min" */
export function formatDuration(minutes) {
    if (minutes === null || minutes === undefined || Number.isNaN(Number(minutes))) return '—';
    const m = Number(minutes);
    if (m < 1) return 'menos de 1 min';
    if (m < 60) return `${Math.round(m)} min`;
    if (m < 1440) {
        const h = Math.floor(m / 60);
        return `${h}h${String(Math.round(m) % 60).padStart(2, '0')}`;
    }
    const d = Math.floor(m / 1440);
    const h = Math.floor((Math.round(m) % 1440) / 60);
    return h ? `${d}d ${h}h` : `${d}d`;
}

/** Tempo desde um instante: "há 12 min", "há 3h05", "há 2d" */
export function formatAgo(iso, now = new Date()) {
    const d = valida(iso);
    if (!d) return '';
    return `há ${formatDuration((now.getTime() - d.getTime()) / MIN)}`;
}

// 83996828008 → (83) 99682-8008 | 5583996828008 → +55 (83) 99682-8008 | outros → +dígitos
export function formatPhone(phone) {
    const digits = String(phone || '').replace(/\D/g, '');
    if (!digits) return 'N/D';
    const local = digits.match(/^(\d{2})(\d{4,5})(\d{4})$/);
    if (local) return `(${local[1]}) ${local[2]}-${local[3]}`;
    const br = digits.match(/^55(\d{2})(\d{4,5})(\d{4})$/);
    if (br) return `+55 (${br[1]}) ${br[2]}-${br[3]}`;
    return `+${digits}`;
}

/** Dígitos prontos para wa.me (acrescenta 55 em número brasileiro sem DDI) */
export function waDigits(phone) {
    const d = String(phone || '').replace(/\D/g, '');
    return d.length === 10 || d.length === 11 ? `55${d}` : d;
}

const BRL = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 });
const BRL2 = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
export const formatMoney = (v, { cents = false } = {}) =>
    v === null || v === undefined || v === '' || Number.isNaN(Number(v)) ? '—' : (cents ? BRL2 : BRL).format(Number(v));

export const formatInt = (v) => new Intl.NumberFormat('pt-BR').format(Number(v) || 0);

export function formatPct(part, total, digits = 1) {
    if (!total) return '—';
    return `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: digits, minimumFractionDigits: 0 }).format((part / total) * 100)}%`;
}

export function getInitials(name) {
    return String(name || '')
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((w) => w.charAt(0).toUpperCase())
        .join('') || '?';
}

// ---------------------------------------------------------------------------
// Situação do lead
// ---------------------------------------------------------------------------
export const isOpen = (lead) => !lead.archived && OPEN_STAGES.includes(lead.stage || 'novo');
export const awaitingFirstContact = (lead) =>
    !lead.archived && !lead.first_contact_at && (lead.stage || 'novo') === 'novo';

/** 'ok' | 'atencao' (passou do 1º nível do SLA) | 'critico' (passou de 1 h) */
export function slaState(lead, { now = new Date(), firstMinutes = 15, criticalMinutes = 60 } = {}) {
    if (!awaitingFirstContact(lead)) return 'ok';
    const min = (now.getTime() - new Date(lead.created_at).getTime()) / MIN;
    if (min >= criticalMinutes) return 'critico';
    if (min >= firstMinutes) return 'atencao';
    return 'ok';
}

export const followUpDue = (lead, now = new Date()) =>
    !!lead.next_action_at && isOpen(lead) && new Date(lead.next_action_at).getTime() <= now.getTime();

// ---------------------------------------------------------------------------
// KPIs
// ---------------------------------------------------------------------------
function media(valores) {
    const v = valores.filter((x) => x !== null && x !== undefined && !Number.isNaN(Number(x))).map(Number);
    return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
}

/**
 * Indicadores da carteira de leads.
 * @param {Array} leads
 * @param {{ days?: number|null, now?: Date, slaMinutes?: number }} opts  days=null → todo o período
 */
export function computeLeadKpis(leads, { days = 30, now = new Date(), slaMinutes = 15 } = {}) {
    const lista = Array.isArray(leads) ? leads : [];
    const fim = now.getTime();
    const ini = days ? fim - days * DIA : -Infinity;
    const iniAnterior = days ? ini - days * DIA : -Infinity;
    const t = (l) => new Date(l.created_at).getTime();

    const doPeriodo = lista.filter((l) => t(l) >= ini && t(l) <= fim);
    const anterior = days ? lista.filter((l) => t(l) >= iniAnterior && t(l) < ini) : [];

    const respondidos = doPeriodo.filter((l) => l.first_contact_at);
    const minutos = respondidos.map((l) =>
        l.first_response_minutes !== null && l.first_response_minutes !== undefined
            ? Number(l.first_response_minutes)
            : (new Date(l.first_contact_at).getTime() - t(l)) / MIN
    );
    const dentroSla = minutos.filter((m) => m <= slaMinutes).length;

    const aguardando = lista.filter(awaitingFirstContact);
    const maisAntigo = aguardando.reduce((acc, l) => Math.min(acc, t(l)), Infinity);

    const ganhosPeriodo = lista.filter(
        (l) => l.stage === 'ganho' && new Date(l.closed_at || l.updated_at || l.created_at).getTime() >= ini
    );
    const porCanal = {};
    for (const l of doPeriodo) {
        const k = l.channel || 'nao_identificado';
        porCanal[k] = (porCanal[k] || 0) + 1;
    }
    const funil = STAGES.map((s) => ({
        ...s,
        count: lista.filter((l) => !l.archived && (l.stage || 'novo') === s.key).length,
    }));
    const telefones = new Set(doPeriodo.map((l) => String(l.phone || '').replace(/\D/g, '')).filter(Boolean));

    return {
        total: doPeriodo.length,
        unicos: telefones.size,
        anterior: anterior.length,
        variacao: days && anterior.length ? (doPeriodo.length - anterior.length) / anterior.length : null,
        pagos: doPeriodo.filter((l) => isPaidChannel(l.channel)).length,
        organicos: doPeriodo.filter((l) => l.channel === 'organico').length,
        aguardando: aguardando.length,
        aguardandoMaisAntigoMin: aguardando.length ? (fim - maisAntigo) / MIN : null,
        respostaMediaMin: media(minutos),
        slaPct: respondidos.length ? dentroSla / respondidos.length : null,
        followupsVencidos: lista.filter((l) => followUpDue(l, now)).length,
        emNegociacao: lista.filter((l) => !l.archived && ['visita', 'proposta'].includes(l.stage)).length,
        ganhos: ganhosPeriodo.length,
        valorGanho: ganhosPeriodo.reduce((s, l) => s + (Number(l.commission_value) || 0), 0),
        scoreMedio: media(doPeriodo.map((l) => l.score)),
        porCanal: Object.entries(porCanal)
            .map(([key, count]) => ({ key, count }))
            .sort((a, b) => b.count - a.count),
        funil,
    };
}

// ---------------------------------------------------------------------------
// Filtros e exportação
// ---------------------------------------------------------------------------
const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export function filterLeads(leads, { tab = 'active', search = '', stage = '', temperature = '', channel = '', onlyPending = false } = {}, now = new Date()) {
    const termo = semAcento(search).trim();
    const termoDigitos = termo.replace(/\D/g, '');
    return (leads || []).filter((l) => {
        if (tab === 'archived' ? !l.archived : l.archived) return false;
        if (stage && (l.stage || 'novo') !== stage) return false;
        if (temperature && l.status !== temperature) return false;
        if (channel && (l.channel || 'nao_identificado') !== channel) return false;
        if (onlyPending && !(awaitingFirstContact(l) || followUpDue(l, now))) return false;
        if (!termo) return true;
        const texto = semAcento([l.name, l.email, l.interest, l.city, l.utm_campaign, l.ref_code].join(' '));
        return texto.includes(termo) || (termoDigitos.length >= 4 && String(l.phone || '').includes(termoDigitos));
    });
}

/** Ordem da lista: atrasados primeiro, depois quentes e mais novos. */
export function sortLeads(leads, now = new Date()) {
    const peso = (l) => {
        if (awaitingFirstContact(l)) return 0;
        if (followUpDue(l, now)) return 1;
        return 2;
    };
    return [...(leads || [])].sort((a, b) => {
        const d = peso(a) - peso(b);
        if (d) return d;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
}

function celulaCsv(v) {
    const s = v === null || v === undefined ? '' : String(v);
    return /[;"\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV (separador ;) pronto para Excel/Planilhas, com origem e funil. */
export function leadsToCsv(leads) {
    const dataHora = (iso) => (iso ? formatDateTime(iso).replace(/"/g, '') : '');
    const colunas = [
        ['Recebido em', (l) => dataHora(l.created_at)],
        ['Nome', (l) => l.name],
        ['Telefone', (l) => formatPhone(l.phone)],
        ['E-mail', (l) => l.email],
        ['Interesse', (l) => l.interest],
        ['Etapa', (l) => stageLabel(l.stage)],
        ['Temperatura', (l) => l.status],
        ['Score', (l) => l.score],
        ['Canal', (l) => channelLabel(l.channel, { long: true })],
        ['Campanha', (l) => l.utm_campaign],
        ['Origem (fonte)', (l) => l.utm_source],
        ['Primeiro canal', (l) => (l.first_channel ? channelLabel(l.first_channel, { long: true }) : '')],
        ['Página de entrada', (l) => l.landing_page],
        ['Cidade', (l) => l.city],
        ['UF', (l) => l.region_code],
        ['País', (l) => l.country],
        ['Visitas ao site', (l) => l.sessions_count],
        ['1º contato em', (l) => dataHora(l.first_contact_at)],
        ['Tempo de resposta (min)', (l) => (l.first_response_minutes ?? '')],
        ['Próxima ação', (l) => l.next_action],
        ['Próxima ação em', (l) => dataHora(l.next_action_at)],
        ['Comissão (R$)', (l) => l.commission_value],
        ['Motivo da perda', (l) => l.lost_reason],
        ['Entrada', (l) => SOURCE_LABELS[l.source] || l.source],
        ['Código', (l) => l.ref_code],
        ['gclid', (l) => l.gclid],
        ['Arquivado', (l) => (l.archived ? 'sim' : 'não')],
    ];
    const linhas = [colunas.map(([t]) => t).join(';')];
    for (const l of leads || []) linhas.push(colunas.map(([, f]) => celulaCsv(f(l))).join(';'));
    return '﻿' + linhas.join('\r\n');
}

// ---------------------------------------------------------------------------
// Links rastreáveis (UTM)
// ---------------------------------------------------------------------------
export const UTM_PRESETS = [
    { key: 'whatsapp', label: 'WhatsApp (status/grupos)', source: 'whatsapp', medium: 'mensageiro' },
    { key: 'instagram', label: 'Instagram (bio/stories/post)', source: 'instagram', medium: 'social' },
    { key: 'youtube', label: 'YouTube (descrição do vídeo)', source: 'youtube', medium: 'social' },
    { key: 'facebook', label: 'Facebook', source: 'facebook', medium: 'social' },
    { key: 'qr', label: 'Placa / QR code', source: 'placa', medium: 'qr' },
    { key: 'email', label: 'E-mail', source: 'email', medium: 'email' },
    { key: 'gmn', label: 'Perfil da empresa no Google', source: 'google', medium: 'organic' },
    { key: 'parceiro', label: 'Parceiro / indicação', source: 'parceiro', medium: 'indicacao' },
];

const slugCampanha = (s) => semAcento(s).replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60);

export function buildTrackedLink(baseUrl, { source, medium, campaign, content } = {}) {
    let url;
    try {
        url = new URL(String(baseUrl || '').trim() || 'https://andrebarbosaimoveis.com/imoveis');
    } catch {
        url = new URL('https://andrebarbosaimoveis.com/imoveis');
    }
    if (source) url.searchParams.set('utm_source', slugCampanha(source));
    if (medium) url.searchParams.set('utm_medium', slugCampanha(medium));
    if (campaign) url.searchParams.set('utm_campaign', slugCampanha(campaign));
    if (content) url.searchParams.set('utm_content', slugCampanha(content));
    return url.toString();
}
