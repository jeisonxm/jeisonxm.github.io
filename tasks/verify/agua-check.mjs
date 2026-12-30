// agua-check: la portada horizontal (piscina y modo serio), sin graficas: aqui se juzga la pagina, no el agua.
//   node agua-check.mjs cabe    cada panel entero en 14 pantallas, ES y EN, en los dos modos
//   node agua-check.mjs uso     tapon, mensajes, fotos, carreras, correo, idioma y enlaces
//   (sin argumento: las dos)    El movimiento del agua lo prueba tapon-check.mjs.
// NO habla de: fluidez real (esta maquina no tiene GPU) ni de como se ve. Para eso hay que mirar.
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { readFile, access } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), modo = process.argv[2]
const TIPO = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml', avif: 'image/avif', webp: 'image/webp', png: 'image/png', jpg: 'image/jpeg', ico: 'image/x-icon', woff2: 'font/woff2', pdf: 'application/pdf' }
const srv = createServer(async (q, r) => { let u = decodeURIComponent(q.url.split('?')[0]); if (u.endsWith('/')) u += 'index.html'; try { const b = await readFile(path.join(RAIZ, u)); r.writeHead(200, { 'content-type': TIPO[u.split('.').pop()] || 'application/octet-stream' }); r.end(b) } catch { r.writeHead(404); r.end() } })
await new Promise(ok => srv.listen(0, '127.0.0.1', ok)); const U = `http://127.0.0.1:${srv.address().port}`
const nav = await chromium.launch({ args: ['--disable-3d-apis'] }); let n = 0, malos = 0
const di = (ok, que) => { n++; if (!ok) { malos++; console.log('  ROJO  ' + que) } }
async function abre(ruta, w, h) { const c = await nav.newContext({ viewport: { width: w, height: h }, locale: ruta === '/' ? 'es-PA' : 'en-US' }), p = await c.newPage(); p.fallos = []; p.on('pageerror', e => p.fallos.push(e.message)); p.on('response', r => r.status() >= 400 && p.fallos.push(r.status() + ' ' + r.url())); await p.goto(U + ruta); await p.evaluate(() => document.fonts.ready); return p }

async function cabe() {
  const D = [[375, 553], [360, 640], [390, 664], [390, 844], [430, 739], [768, 1024], [820, 1180], [1024, 700], [1280, 585], [1366, 633], [1440, 900], [1536, 730], [1920, 1080], [2560, 1300]]
  for (const serio of [false, true]) for (const ruta of ['/', '/en/']) { const p = await abre(ruta, 390, 664)
    await p.evaluate(s => { document.documentElement.classList.toggle('seco', s); const t = document.getElementById('tapon'), y = document.createElement('style'); t.classList.toggle('pluma', s); t.classList.add('habla'); t.querySelector('span').textContent = t.dataset[s ? 'pluma' : 'tapon']; y.textContent = '*{transition:none!important;animation:none!important}'; document.head.append(y) }, serio)
    for (const [w, h] of D) { await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(40)
      const m = await p.evaluate(serio => {
        const o = [], R = e => e.getBoundingClientRect(), W = innerWidth, tel = W < 900, $ = s => document.querySelector(s), puntos = R($('.panel-dots')), t = $('#tapon')
        const toca = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1
        t.classList.add('grande'); const grande = R(t); t.classList.remove('grande'); const chico = R(t), msj = R($('#tapon span'))
        for (const q of document.querySelectorAll('.panel')) { const P = R(q), ini = q.id === 'inicio', C = R(q.querySelector(ini ? '.portada-texto' : '.lado')), arriba = C.top - P.top, abajo = (tel ? puntos.top : P.bottom) - C.bottom
          if (arriba < -.5 || abajo < -.5) o.push(q.id + ' no cabe por ' + Math.round(-Math.min(arriba, abajo)) + ' px')
          q.querySelectorAll('.gota,.pompa,h2,h3:not(.tambien h3),.metas dd,.gustos span,.cifras li,.dorsal,.cifras b,.burbujas li,.ficha b,.correo,.puestos li').forEach(e => { const x = R(e); if (x.left < P.left - 1 || x.right > P.right + 1 || (!e.matches('.gota') && e.scrollWidth > e.clientWidth + 2)) o.push(q.id + ' cortado: ' + e.textContent.trim().slice(0, 18)) })
          q.querySelectorAll(tel ? 'h2,h3,.gota p,.gota li,.cifras li,.puestos li,.en-serio,.pompa' : '.gota,.cifras li,.puestos li,.suelto,.en-serio').forEach(e => { const x = R(e), y = { left: x.left - P.left, right: x.right - P.left, top: x.top, bottom: x.bottom }; if (x.width && toca(y, ini ? grande : chico)) o.push('el tapon pisa ' + q.id) }) }
        if (toca(chico, puntos)) o.push('el tapon pisa los puntos'); if (msj.left < 0 || msj.right > W || msj.top < 0 || msj.bottom > innerHeight) o.push('el mensaje se sale')
        if (serio) return o
        const f = R($('.figura img')), nom = R($('#nombre')), tx = R($('.portada-texto')), cara = { left: f.left + f.width * .455, right: f.left + f.width * .6, top: f.top, bottom: f.top + f.height * .165 }, linea = f.top + f.height * .47
        if (toca(cara, tx)) o.push('el texto tapa la cara'); if (toca(cara, { left: nom.left, right: nom.right, top: nom.top, bottom: nom.bottom - nom.height * .12 })) o.push('la cara tapa el nombre'); if (!(nom.bottom - nom.height * .1 < tx.top || nom.right < tx.left)) o.push('el texto pisa el nombre'); if (linea > tx.top && f.left + f.width * .33 < tx.right) o.push('el texto tapa la linea del agua')
        return o }, serio)
      di(!m.length, `${serio ? 'serio' : 'agua'} ${ruta} ${w}x${h}: ${m.join(' | ')}`) }
    di(!p.fallos.length, ruta + ': ' + p.fallos.join(' | ')); await p.context().close() }
}
async function uso() {
  const p = await abre('/', 1280, 720), ir = async id => { await p.evaluate(id => { const c = document.getElementById('container'); c.style.scrollSnapType = 'none'; c.scrollLeft = document.getElementById(id).offsetLeft }, id); await p.waitForFunction(id => (document.querySelector('.header-nav [aria-current]') || {}).hash === '#' + id, id, { timeout: 5000 }).catch(() => {}) }, foto = () => p.evaluate(() => document.querySelector('#aparicion img').src.split('/').pop()), espera = f => p.waitForFunction(f => document.querySelector('#aparicion img').src.includes('/' + f), f, { timeout: 6000 }).catch(() => {})
  await p.waitForFunction(() => document.getElementById('tapon').classList.contains('habla'), null, { timeout: 4000 }).catch(() => {}); const t = Date.now(); await p.waitForFunction(() => !document.getElementById('tapon').classList.contains('habla'), null, { timeout: 4000 }).catch(() => {}); di(Date.now() - t < 1600, 'el mensaje dura mas de un segundo')
  await p.click('#tapon'); di(await p.evaluate(() => document.documentElement.classList.contains('seco') && sessionStorage.getItem('jeison-modo') === 'serio'), 'el tapon no pasa a serio'); await espera('auditoria'); di(/^auditoria/.test(await foto()), 'portada seria: ' + await foto()); await ir('about'); await espera('fuji'); di(/^fuji/.test(await foto()), 'sobre mi serio: ' + await foto())
  const s = await p.$$eval('[data-serio]', e => e.map(x => x.dataset.serio)); di(new Set(s).size === s.length, 'fotos repetidas en serio: ' + s); await p.click('#tapon'); di(await p.evaluate(() => !document.documentElement.classList.contains('seco')), 'la pluma no vuelve a la piscina')
  await ir('hobbies'); await p.focus('.dorsal[data-foto=canajagua]'); await p.keyboard.press('Enter'); await espera('canajagua'); di(/Canajagua/.test(await p.textContent('.ficha')) && /^canajagua/.test(await foto()), 'el dorsal no cambia datos y foto'); di(!/\d:\d\d/.test(await p.textContent('#hobbies')), 'hay tiempos de carrera a la vista')
  await p.evaluate(() => { Object.defineProperty(navigator, 'clipboard', { value: { writeText: x => (window.__c = x, Promise.resolve()) }, configurable: true }) }); await ir('contact'); await p.click('[data-copia]'); di(await p.evaluate(() => window.__c) === 'jeisonwumitre@gmail.com', 'copiar correo')
  await p.keyboard.press('Home'); await p.waitForTimeout(1100); di(await p.evaluate(() => document.getElementById('container').scrollLeft < 2), 'la tecla Inicio no vuelve a la portada')
  for (const f of ['index.html', 'en/index.html']) { const h = await readFile(path.join(RAIZ, f), 'utf8'); for (const [, u] of h.matchAll(/(?:href|src|srcset)="(\/[^"#\s]*)/g)) { const d = path.join(RAIZ, decodeURIComponent(u), u.endsWith('/') ? 'index.html' : ''); di(await access(d).then(() => true, () => false), `${f} apunta a ${u}, que no existe`) } for (const [, a] of h.matchAll(/href="#([^"]+)"/g)) di(h.includes(`id="${a}"`), `${f}: ancla #${a} no existe`) }
  await p.click('.lang-toggle'); await p.waitForURL('**/en/'); di(await p.evaluate(() => document.documentElement.lang) === 'en', 'cambio de idioma'); di(!p.fallos.length, 'errores: ' + p.fallos.join(' | ')); await p.context().close()
}
for (const [k, f] of Object.entries({ cabe, uso })) if (!modo || modo === k) { const t = Date.now(); console.log(k); await f(); console.log(`  ${((Date.now() - t) / 1000).toFixed(0)} s`) }
console.log(malos ? `ROJO: ${malos} de ${n}` : `VERDE: ${n} comprobaciones`); await nav.close(); srv.close(); process.exit(malos ? 1 : 0)
