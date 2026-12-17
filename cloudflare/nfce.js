// Taliny Cakes - leitor de NFC-e (Sefaz-CE)
// Recebe o conteúdo do QR code do cupom e devolve os itens em JSON.
const ORIGENS = ['https://davidkevin1411.github.io'];

function json(obj, status, cors) {
  return new Response(JSON.stringify(obj), { status: status || 200, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
}
const MARCA = { acute: '\u0301', grave: '\u0300', circ: '\u0302', tilde: '\u0303', cedil: '\u0327', uml: '\u0308' };
const limpa = s => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&([A-Za-z])(acute|grave|circ|tilde|cedil|uml);/g, (_, l, k) => (l + MARCA[k]).normalize('NFC')).replace(/&amp;/g, '&').replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/\s+/g, ' ').trim();
const num = s => { const t = String(s || '').replace(/[^\d,.-]/g, ''); if (!t) return 0; const n = t.includes(',') ? parseFloat(t.replace(/\./g, '').replace(',', '.')) : parseFloat(t); return isFinite(n) ? n : 0; };

function itens(html) {
  const out = [];
  const linhas = html.split(/<tr[^>]*id=['"]Item[^'"]*['"][^>]*>/i).slice(1);
  for (const l of linhas) {
    const pega = cls => { const m = l.match(new RegExp('<span[^>]*class=[\'"]' + cls + '[\'"][^>]*>([\\s\\S]*?)</span>', 'i')); return m ? limpa(m[1].replace(/<strong>[\s\S]*?<\/strong>/gi, ' ')) : ''; };
    const desc = pega('txtTit2') || pega('txtTit');
    if (!desc) continue;
    out.push({
      descricao: desc,
      codigo: pega('RCod').replace(/\D/g, ''),
      quantidade: num(pega('Rqtd')),
      unidade: pega('RUN').replace(/[^A-Za-z]/g, '').toUpperCase() || 'UN',
      valor_unitario: num(pega('RvlUnit')),
      valor_total: num(pega('valor'))
    });
  }
  return out;
}

export default {
  async fetch(req) {
    const url = new URL(req.url);
    const origem = req.headers.get('Origin') || '';
    const cors = { 'Access-Control-Allow-Origin': ORIGENS.includes(origem) ? origem : ORIGENS[0], 'Vary': 'Origin', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Max-Age': '86400' };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'GET') return json({ erro: 'Método não permitido' }, 405, cors);

    let p = url.searchParams.get('p') || '';
    const m = p.match(/[?&]p=([^&#]+)/);
    if (m) p = m[1];
    try { p = decodeURIComponent(p); } catch (e) {}
    p = p.replace(/\s/g, '');
    if (!/^\d{44}(\|[0-9A-Za-z.]{1,64}){1,8}$/.test(p)) return json({ erro: 'Esse QR code não parece ser de um cupom fiscal (NFC-e).' }, 400, cors);
    if (p.slice(0, 2) !== '23') return json({ erro: 'Por enquanto o app lê só cupons do Ceará.' }, 400, cors);

    const par = p.split('|');
    let corpo, rota;
    if (par[1] === '3') { corpo = { chave_acesso: par[0], versao_qrcode: par[1], tipo_ambiente: par[2] }; rota = 'qrcodev3/'; }
    else if (par[1] === '2') {
      corpo = par[0].substring(34, 35) === '9'
        ? { chave_acesso: par[0], versao_qrcode: par[1], tipo_ambiente: par[2], dia_data_emissao: par[3], valor_total_nfce: par[4], digVal: par[5], identificador_csc: par[6], codigo_hash: par[7] }
        : { chave_acesso: par[0], versao_qrcode: par[1], tipo_ambiente: par[2], identificador_csc: par[3], codigo_hash: par[4] };
      rota = 'qrcodev2/';
    } else return json({ erro: 'Versão de QR code não reconhecida.' }, 400, cors);
    if (par[2] !== '1') return json({ erro: 'Esse cupom é de teste (homologação), não de uma compra real.' }, 400, cors);
    let html = '';
    try {
      const r = await fetch('http://nfce.sefaz.ce.gov.br/nfce/api/notasFiscal/' + rota, { method: 'POST', headers: { 'Content-Type': 'application/json;charset=UTF-8', 'Accept': 'application/json, text/plain, */*', 'Referer': 'http://nfce.sefaz.ce.gov.br/pages/ShowNFCe.html', 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' }, body: JSON.stringify(corpo) });
      const txt = await r.text();
      let d = null; try { d = JSON.parse(txt); } catch (e) {}
      if (!d) return json({ erro: 'A Sefaz respondeu de um jeito inesperado. Tente de novo mais tarde.' }, 502, cors);
      if (d.erro && !(d.xml && d.xml.length)) return json({ erro: limpa(d.erro) || 'A Sefaz não encontrou esse cupom.' }, 404, cors);
      html = d.xml || '';
    } catch (e) {
      return json({ erro: 'A Sefaz não respondeu agora. Tente de novo em alguns minutos.' }, 502, cors);
    }
    const lista = itens(html);
    const loja = limpa((html.match(/<div[^>]*id=['"]u20['"][^>]*>([\s\S]*?)<\/div>/i) || [])[1] || (html.match(/class=['"]txtTopo['"][^>]*>([\s\S]*?)<\//i) || [])[1] || '');
    const dm = html.match(/(\d{2})\/(\d{2})\/(\d{4})\s+\d{2}:\d{2}/);
    const tot = html.match(/Valor a pagar R\$:?\s*<\/label>\s*<span[^>]*>([\d.,]+)/i);
    return json({ ok: lista.length > 0, loja, data: dm ? dm[3] + '-' + dm[2] + '-' + dm[1] : null, total: tot ? num(tot[1]) : null, itens: lista }, 200, cors);
  }
};
