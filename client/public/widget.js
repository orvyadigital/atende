/* Atende: widget de chat. <script src="https://SEU-SERVIDOR/widget.js" data-key="atw_..." async></script> */
(function () {
  if (window.Atende) return
  var script = document.currentScript, origin = new URL(script.src).origin, key = script.dataset.key
  var root = document.createElement('div'); root.id = 'atende-root'
  var frame = document.createElement('iframe'), launcher = document.createElement('button'), badge = document.createElement('span')
  var open = false, color = '#222222'
  var css = document.createElement('style')
  css.textContent = '#atende-root{position:fixed;right:20px;bottom:20px;z-index:2147483000}#atende-launcher{all:unset;box-sizing:border-box;position:relative;display:none;width:48px;height:48px;border-radius:50%;background:#222;color:#fff;cursor:pointer;box-shadow:0 4px 8px #14141426;transition:transform .15s}#atende-launcher:hover{transform:scale(1.06)}#atende-launcher:focus-visible{outline:3px solid #ed621d;outline-offset:3px}#atende-launcher svg{position:absolute;inset:12px;width:24px;height:24px}#atende-badge{position:absolute;top:-4px;right:-4px;min-width:20px;height:20px;padding:0 5px;box-sizing:border-box;border-radius:10px;background:#df2020;color:#fff;font:600 12px/20px system-ui;text-align:center}#atende-badge[hidden]{display:none}#atende-frame{position:fixed;right:20px;bottom:84px;width:400px;height:min(680px,calc(100vh - 104px));border:0;border-radius:16px;background:#fff;box-shadow:0 16px 32px #14141433;display:none;color-scheme:normal}@media(max-width:480px){#atende-frame{inset:0;width:100%;height:100%;border-radius:0}}@media(prefers-reduced-motion:reduce){#atende-launcher{transition:none}}'
  frame.id = 'atende-frame'; frame.title = 'Chat de atendimento'; frame.src = origin + '/widget?key=' + encodeURIComponent(key)
  launcher.id = 'atende-launcher'; launcher.type = 'button'; badge.id = 'atende-badge'; badge.hidden = true
  function icon() {
    launcher.setAttribute('aria-label', open ? 'Fechar chat' : 'Abrir chat'); launcher.setAttribute('aria-expanded', String(open))
    launcher.innerHTML = open ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>' : '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 3h14a3 3 0 0 1 3 3v9a3 3 0 0 1-3 3h-6l-5 4v-4H5a3 3 0 0 1-3-3V6a3 3 0 0 1 3-3Z"/></svg>'
    launcher.appendChild(badge)
  }
  function toggle(v) { open = v; frame.style.display = open ? 'block' : 'none'; icon(); frame.contentWindow.postMessage({ atende: 'visibility', open: open }, origin); if (!open) launcher.focus({ preventScroll: true }) }
  launcher.onclick = function () { toggle(!open) }
  window.addEventListener('message', function (e) {
    if (e.origin !== origin || e.source !== frame.contentWindow || !e.data) return
    if (e.data.atende === 'ready') { color = /^#[0-9a-f]{6}$/i.test(e.data.color) ? e.data.color : color; launcher.style.background = color; launcher.style.display = e.data.launcher === false ? 'none' : 'block' }
    if (e.data.atende === 'unread') { badge.textContent = e.data.count; badge.hidden = !e.data.count }
    if (e.data.atende === 'close') toggle(false)
  })
  window.Atende = function (cmd, arg) {
    if (cmd === 'show') toggle(true)
    if (cmd === 'hide') toggle(false)
    if (cmd === 'identify') frame.contentWindow.postMessage({ atende: 'identify', name: arg && arg.name, email: arg && arg.email }, origin)
  }
  icon(); root.appendChild(css); root.appendChild(frame); root.appendChild(launcher)
  if (document.body) document.body.appendChild(root); else addEventListener('DOMContentLoaded', function () { document.body.appendChild(root) })
})()
