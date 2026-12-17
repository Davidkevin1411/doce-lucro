// Doce Lucro - licenças
// Recebe os avisos de venda (Hotmart, Kiwify, Eduzz), guarda quem comprou
// e libera o app para até 2 aparelhos por compra.
//
// Precisa de:
//   KV ligado com o nome LIC
//   Segredo WH_KEY    -> vai no fim do link de webhook de cada plataforma (?k=...)
//   Segredo ADMIN_KEY -> senha do painel do vendedor
const ORIGENS = ['https://davidkevin1411.github.io'];
const MAX_APARELHOS = 2;

const ok = (o, cors, st) => new Response(JSON.stringify(o), { status: st || 200, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' } });
const normEmail = e => String(e || '').trim().toLowerCase();
const ehEmail = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);

// procura o e-mail do comprador em qualquer formato de aviso
function acharEmail(obj) {
  const achados = [];
  const andar = (o, caminho) => {
    if (o == null) return;
    if (typeof o === 'string') { if (/email/i.test(caminho) && ehEmail(o.trim())) achados.push({ c: caminho.toLowerCase(), v: normEmail(o) }); return; }
    if (typeof o !== 'object') return;
    for (const k of Object.keys(o)) andar(o[k], caminho + '.' + k);
  };
  andar(obj, '');
  const ruim = /producer|produtor|affiliate|afiliad|seller|vendedor|owner/;
  const bom = /buyer|customer|cliente|comprador|cus_|client/;
  return (achados.find(a => bom.test(a.c) && !ruim.test(a.c)) || achados.find(a => !ruim.test(a.c)) || {}).v || '';
}
// decide se o aviso libera ou bloqueia
function acharAcao(obj) {
  const txt = [];
  const andar = (o, caminho) => {
    if (o == null) return;
    if (typeof o === 'string' || typeof o === 'number') { if (/event|status|type|situacao|trans_status|order_status/i.test(caminho)) txt.push(String(o).toLowerCase()); return; }
    if (typeof o !== 'object') return;
    for (const k of Object.keys(o)) andar(o[k], caminho + '.' + k);
  };
  andar(obj, '');
  const t = txt.join(' ');
  if (/refund|reembols|chargeback|charged_back|chargedback|estorn|cancel|dispute|blocked|bloquead/.test(t)) return 'bloquear';
  if (/approved|aprovad|paid|pago|complete|completed|invoice_paid|order_approved/.test(t)) return 'liberar';
  return '';
}
async function lerCorpo(req) {
  const tipo = req.headers.get('content-type') || '';
  const txt = await req.text();
  if (tipo.includes('json') || /^\s*[{[]/.test(txt)) { try { return JSON.parse(txt); } catch (e) {} }
  const o = {}; new URLSearchParams(txt).forEach((v, k) => { o[k] = v; }); return o;
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const origem = req.headers.get('Origin') || '';
    const cors = { 'Access-Control-Allow-Origin': ORIGENS.includes(origem) ? origem : ORIGENS[0], 'Vary': 'Origin', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' };
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (!env.LIC) return ok({ erro: 'Configuração incompleta (KV).' }, cors, 500);
    const rota = url.pathname.replace(/\/+$/, '');

    // 1) aviso de venda das plataformas
    if (rota.startsWith('/webhook/')) {
      if (!env.WH_KEY || url.searchParams.get('k') !== env.WH_KEY) return ok({ erro: 'chave inválida' }, cors, 401);
      const plat = rota.split('/')[2] || 'plataforma';
      const corpo = await lerCorpo(req);
      const email = acharEmail(corpo), acao = acharAcao(corpo);
      if (!email || !acao) return ok({ recebido: true, ignorado: true }, cors);
      const chave = 'e:' + email;
      const atual = JSON.parse((await env.LIC.get(chave)) || 'null') || { devs: [] };
      atual.st = acao === 'liberar' ? 'ativo' : 'cancelado';
      atual.plat = plat; atual.t = new Date().toISOString();
      await env.LIC.put(chave, JSON.stringify(atual));
      return ok({ recebido: true, email, status: atual.st }, cors);
    }

    // 2) ativação no app
    if (rota === '/ativar' || rota === '/checar') {
      if (req.method !== 'POST') return ok({ erro: 'use POST' }, cors, 405);
      let d = {}; try { d = await req.json(); } catch (e) {}
      const email = normEmail(d.email), dev = String(d.dev || '').slice(0, 64);
      if (!ehEmail(email) || !dev) return ok({ erro: 'Digite o e-mail usado na compra.' }, cors, 400);
      const rec = JSON.parse((await env.LIC.get('e:' + email)) || 'null');
      if (!rec || rec.st !== 'ativo') return ok({ erro: rec ? 'Esse acesso foi cancelado (reembolso ou cancelamento da compra).' : 'Não encontramos uma compra aprovada com esse e-mail. Confira se é o mesmo e-mail usado na compra. Se pagou por boleto ou Pix agora, aguarde alguns minutos.' }, cors, 403);
      rec.devs = rec.devs || [];
      if (rota === '/checar') return ok({ ok: rec.devs.includes(dev) }, cors);
      if (!rec.devs.includes(dev)) {
        if (rec.devs.length >= MAX_APARELHOS) return ok({ erro: 'Esse acesso já está ativo em ' + MAX_APARELHOS + ' aparelhos. Se trocou de celular, fale com o suporte para liberar.' }, cors, 409);
        rec.devs.push(dev); await env.LIC.put('e:' + email, JSON.stringify(rec));
      }
      return ok({ ok: true, aparelhos: rec.devs.length, max: MAX_APARELHOS }, cors);
    }

    // 3) painel do vendedor
    if (rota === '/admin') {
      if (req.method !== 'POST') return ok({ erro: 'use POST' }, cors, 405);
      let d = {}; try { d = await req.json(); } catch (e) {}
      if (!env.ADMIN_KEY || d.senha !== env.ADMIN_KEY) return ok({ erro: 'Senha do painel errada.' }, cors, 401);
      const email = normEmail(d.email), chave = 'e:' + email;
      if (d.acao === 'listar') {
        const l = await env.LIC.list({ prefix: 'e:', limit: 1000 });
        const itens = [];
        for (const k of l.keys.slice(0, 200)) { const r = JSON.parse((await env.LIC.get(k.name)) || '{}'); itens.push({ email: k.name.slice(2), st: r.st, plat: r.plat, aparelhos: (r.devs || []).length, t: r.t }); }
        return ok({ total: l.keys.length, itens }, cors);
      }
      if (!ehEmail(email)) return ok({ erro: 'E-mail inválido.' }, cors, 400);
      const rec = JSON.parse((await env.LIC.get(chave)) || 'null') || { devs: [] };
      if (d.acao === 'liberar') { rec.st = 'ativo'; rec.plat = rec.plat || 'manual'; rec.t = new Date().toISOString(); await env.LIC.put(chave, JSON.stringify(rec)); }
      else if (d.acao === 'bloquear') { rec.st = 'cancelado'; rec.t = new Date().toISOString(); await env.LIC.put(chave, JSON.stringify(rec)); }
      else if (d.acao === 'zerar') { rec.devs = []; await env.LIC.put(chave, JSON.stringify(rec)); }
      else if (d.acao === 'apagar') { await env.LIC.delete(chave); return ok({ ok: true, apagado: true }, cors); }
      return ok({ ok: true, email, st: rec.st || 'sem compra', plat: rec.plat || '', aparelhos: (rec.devs || []).length }, cors);
    }

    return ok({ app: 'Doce Lucro', ok: true }, cors);
  }
};
