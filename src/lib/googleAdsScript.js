// Gera o Google Ads Script que liga a conta do Google Ads ao painel, sem token de
// desenvolvedor nem API: roda dentro do próprio Google Ads, todo dia.
//   1. envia o custo diário por campanha (CPL e ROI no painel e no resumo do Telegram);
//   2. busca os leads que viraram "Qualificado"/"Ganho" e sobe como conversões offline
//      (o lance automático passa a otimizar para quem compra, não só para quem clica).
// A chave fica só no banco (privado.config) e no script colado na conta.

export const CONVERSOES_OFFLINE = ['Lead qualificado (CRM)', 'Venda (CRM)'];

export function buildGoogleAdsScript({ supabaseUrl, apiKey, chave }) {
    return `/**
 * André Barbosa Imóveis — ponte Google Ads ⇄ painel de leads
 * Gerado pelo painel (Leads > Automações). Agende: Frequência "Diariamente".
 * Envia custos por campanha (últimos 30 dias) e sobe as conversões offline
 * ${CONVERSOES_OFFLINE.map((n) => `"${n}"`).join(' e ')} dos leads com clique de anúncio.
 */
var CONFIG = {
  url: '${supabaseUrl.replace(/\/+$/, '')}/rest/v1/rpc/',
  apiKey: '${apiKey}',
  chave: '${chave}',
  fuso: 'America/Sao_Paulo'
};

function main() {
  var custos = lerCustos();
  var resposta = chamar('ads_sincronizar', { p_chave: CONFIG.chave, p_custos: custos });
  Logger.log('Custos enviados: ' + resposta.custos + ' linhas');

  var conversoes = resposta.conversoes || [];
  if (!conversoes.length) {
    Logger.log('Nenhuma conversão offline pendente.');
    return;
  }
  if (AdsApp.getExecutionInfo().isPreview()) {
    Logger.log('Pré-visualização: ' + conversoes.length + ' conversões seriam enviadas (nada foi enviado).');
    return;
  }
  var upload = AdsApp.bulkUploads().newCsvUpload(
    ['Google Click ID', 'Conversion Name', 'Conversion Time', 'Conversion Value', 'Conversion Currency'],
    { moneyInMicros: false, timeZone: CONFIG.fuso }
  );
  upload.forOfflineConversions();
  conversoes.forEach(function (c) {
    upload.append({
      'Google Click ID': c.gclid,
      'Conversion Name': c.nome,
      'Conversion Time': c.quando,
      'Conversion Value': c.valor,
      'Conversion Currency': 'BRL'
    });
  });
  upload.apply();
  var confirmacao = chamar('ads_confirmar', {
    p_chave: CONFIG.chave,
    p_itens: conversoes.map(function (c) { return { lead_id: c.lead_id, nome: c.nome }; })
  });
  Logger.log('Conversões enviadas: ' + confirmacao.confirmadas);
}

function lerCustos() {
  var linhas = [];
  var rel = AdsApp.report(
    'SELECT segments.date, campaign.id, campaign.name, metrics.impressions, metrics.clicks, ' +
    'metrics.cost_micros, metrics.conversions FROM campaign ' +
    'WHERE segments.date DURING LAST_30_DAYS AND metrics.impressions > 0'
  );
  var it = rel.rows();
  while (it.hasNext()) {
    var r = it.next();
    linhas.push({
      date: r['segments.date'],
      campaign_id: String(r['campaign.id']),
      campaign_name: r['campaign.name'],
      impressions: Number(r['metrics.impressions']) || 0,
      clicks: Number(r['metrics.clicks']) || 0,
      cost: (Number(r['metrics.cost_micros']) || 0) / 1000000,
      conversions: Number(r['metrics.conversions']) || 0
    });
  }
  return linhas;
}

function chamar(funcao, corpo) {
  var resp = UrlFetchApp.fetch(CONFIG.url + funcao, {
    method: 'post',
    contentType: 'application/json',
    headers: { apikey: CONFIG.apiKey, Authorization: 'Bearer ' + CONFIG.apiKey },
    payload: JSON.stringify(corpo),
    muteHttpExceptions: true
  });
  var codigo = resp.getResponseCode();
  var json = {};
  try { json = JSON.parse(resp.getContentText()); } catch (e) { json = {}; }
  if (codigo >= 300 || json.ok === false) {
    throw new Error('Painel respondeu ' + codigo + ': ' + resp.getContentText().slice(0, 300));
  }
  return json;
}
`;
}
