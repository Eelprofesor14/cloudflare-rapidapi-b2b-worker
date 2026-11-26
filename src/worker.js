// Zero-Dependency Cloudflare Worker (100,000 req/day Free Tier) for RapidAPI Hub & MCP
const EMAIL_RE = /\b[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,15}\b/g;
const WA_RE = /(?:wa\.me\/|whatsapp\.com\/send\/?\?[^"'\s>]*phone=)\+?(\d{8,15})/gi;
const TAX_RES = [
  ['AR-CUIT', /\bCUIT[:\sN°º\-]*(\d{2}-\d{8}-\d)\b/gi],
  ['CL-RUT', /\bRUT[:\sN°º\-]*(\d{1,2}\.?\d{3}\.?\d{3}-[\dkK])\b/gi],
  ['ES-NIF/CIF', /\b(?:CIF|NIF)[:\sN°º\-]*([A-HJ-NP-SUVW]\d{7}[0-9A-J]|\d{8}[A-Z])\b/gi],
  ['MX-RFC', /\bRFC[:\sN°º\-]*([A-ZÑ&]{3,4}\d{6}[A-Z0-9]{3})\b/gi],
  ['BR-CNPJ', /\bCNPJ[:\sN°º\-]*(\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2})\b/gi]
];

function decodeCfEmail(hex) {
  if (!hex || hex.length < 4 || hex.length % 2 !== 0) return null;
  const key = parseInt(hex.slice(0, 2), 16);
  let out = '';
  for (let i = 2; i < hex.length; i += 2) {
    out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16) ^ key);
  }
  return out.includes('@') ? out.toLowerCase() : null;
}

export default {
  async fetch(request, env) {
    const cors = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': 'Content-Type, X-RapidAPI-Proxy-Secret',
      'Content-Type': 'application/json; charset=utf-8'
    };
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors });

    if (env.RAPIDAPI_PROXY_SECRET) {
      const incoming = request.headers.get('X-RapidAPI-Proxy-Secret');
      if (incoming !== env.RAPIDAPI_PROXY_SECRET) {
        return new Response(JSON.stringify({ error: 'Unauthorized gateway' }), { status: 401, headers: cors });
      }
    }

    const u = new URL(request.url);
    if (u.pathname === '/health') {
      return new Response(JSON.stringify({ status: 'ok', runtime: 'cloudflare-workers' }), { headers: cors });
    }

    const targetRaw = u.searchParams.get('domain') || u.searchParams.get('url');
    if (!targetRaw) {
      return new Response(JSON.stringify({ error: 'Pass ?domain=example.com' }), { status: 400, headers: cors });
    }

    const targetUrl = /^https?:\/\//i.test(targetRaw) ? targetRaw : `https://${targetRaw}`;
    try {
      const resp = await fetch(targetUrl, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; B2BSignalBot/1.0)' },
        redirect: 'follow'
      });
      const html = await resp.text();
      const emails = new Set((html.match(EMAIL_RE) || []).map(e => e.toLowerCase()));
      for (const m of html.matchAll(/data-cfemail="([0-9a-fA-F]+)"/g)) {
        const dec = decodeCfEmail(m[1]);
        if (dec) emails.add(dec);
      }
      const whatsapp = new Set();
      for (const wm of html.matchAll(WA_RE)) whatsapp.add('+' + wm[1]);
      const taxIds = new Set();
      for (const [lbl, rx] of TAX_RES) {
        for (const tm of html.matchAll(rx)) taxIds.add(`${lbl}: ${tm[1].toUpperCase()}`);
      }
      const filteredEmails = [...emails].filter(e => !/\.(png|jpg|jpeg|svg|webp|css|js)$/i.test(e));
      return new Response(JSON.stringify({
        domain: new URL(resp.url).hostname.replace(/^www\./, ''),
        final_url: resp.url,
        status: resp.status,
        emails: filteredEmails.sort(),
        whatsapp: [...whatsapp].sort(),
        tax_ids: [...taxIds].sort()
      }), { headers: cors });
    } catch (err) {
      return new Response(JSON.stringify({ error: String(err) }), { status: 502, headers: cors });
    }
  }
};
