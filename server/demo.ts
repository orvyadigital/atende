import type { Row } from './db.ts'
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** Site fictício que instala o widget exatamente como um cliente faria. */
export function demoPage(t: Row | null, list: Row[]) {
  const snippet = t && `<script src="/widget.js" data-key="${esc(t.widget_key)}" async></script>`
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${t ? esc(t.name) : 'Demonstração'} · site de exemplo</title>
<style>*{box-sizing:border-box}body{margin:0;font:16px/1.6 system-ui,sans-serif;color:#1d2b26;background:#fbfaf6}header{display:flex;gap:16px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:20px clamp(20px,6vw,80px);border-bottom:1px solid #e4e2d8}nav a{color:inherit;margin-left:16px}main{padding:clamp(40px,9vh,96px) clamp(20px,6vw,80px);max-width:980px}h1{font-size:clamp(34px,6vw,60px);line-height:1.08;letter-spacing:-.025em;margin:0 0 20px;text-wrap:balance}p{max-width:58ch}pre{background:#1d2b26;color:#eef3ef;padding:18px;border-radius:10px;overflow:auto;font-size:13px}button{font:inherit;padding:10px 18px;border-radius:999px;border:0;background:#1d5c46;color:#fff;cursor:pointer}button:focus-visible,a:focus-visible{outline:3px solid #e08a3c;outline-offset:2px}</style></head><body>
<header><strong>${t ? esc(t.name) : 'Atende'}</strong><nav aria-label="Outras contas">${list.map((x) => `<a href="/demo/${esc(x.slug)}">${esc(x.name)}</a>`).join('')}</nav></header>
<main>${t ? `<h1>Um site de exemplo para testar o widget</h1><p>O botão no canto inferior direito é o widget de chat do Atende. Mande uma mensagem e ela aparece na hora na Inbox de ${esc(t.name)}.</p>
<p><button onclick="Atende('show')">Abrir o chat</button></p><h2>Como instalar</h2><p>Cole este código antes de fechar o <code>body</code> do site, com o endereço do seu servidor:</p><pre>${esc(snippet!)}</pre></main>${snippet}` : `<h1>Escolha uma conta</h1><p>Cada conta tem o próprio widget, base de conhecimento e Inbox.</p><p>${list.map((x) => `<a href="/demo/${esc(x.slug)}">${esc(x.name)}</a>`).join('<br>')}</p></main>`}</body></html>`
}
