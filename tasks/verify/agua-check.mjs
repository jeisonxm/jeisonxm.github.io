// agua-check: el diseno de agua. node agua-check.mjs [layout|uso|fisica|contraste]  (sin argumento: todo)
//   layout     14 pantallas x ES/EN: nada se sale, nada tapa la cara ni el nombre, el menu cabe
//   uso        fotos del fondo, carreras, menu del telefono, copiar correo, sin WebGL y con movimiento reducido
//   fisica     la foto se deforma al tocarla y VUELVE; el vaiven del scroll se calma
//   contraste  texto sobre las gotas y el blog, contra el pixel de agua mas claro que haya debajo
// NO habla de: cuadros por segundo reales (esta maquina no tiene GPU) ni del Safari de Jeison.
import { chromium, webkit, firefox } from 'playwright'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const modo = process.argv[2]?.startsWith('--') ? '' : (process.argv[2] || ''), nombre = (process.argv.find(a => a.startsWith('--motor=')) || '--motor=chromium').slice(8)
const TIPO = { html:'text/html', css:'text/css', js:'text/javascript', avif:'image/avif', webp:'image/webp', png:'image/png', svg:'image/svg+xml', woff2:'font/woff2', jpg:'image/jpeg', ico:'image/x-icon', json:'application/json' }
const srv = createServer(async (q, r) => { let u = decodeURIComponent(q.url.split('?')[0]); if (u.endsWith('/')) u += 'index.html'; try { const b = await readFile(path.join(RAIZ, u)); r.writeHead(200, { 'content-type': TIPO[u.split('.').pop()] || 'application/octet-stream' }); r.end(b) } catch { r.writeHead(404); r.end() } })
await new Promise(ok => srv.listen(0, '127.0.0.1', ok)); const URL0 = `http://127.0.0.1:${srv.address().port}`
let malos = 0, n = 0; const di = (ok, que) => { n++; if (!ok) { malos++; console.log('  ROJO  ' + que) } }
const nav = await { chromium, webkit, firefox }[nombre].launch(nombre === 'chromium' ? { args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] } : {})
async function abre(ruta, w, h, op = {}) {
  const c = await nav.newContext({ viewport: { width: w, height: h }, locale: ruta.startsWith('/en') ? 'en-US' : 'es-PA', reducedMotion: op.quieto ? 'reduce' : 'no-preference' }); const p = await c.newPage(); p.fallos = []
  p.on('pageerror', e => p.fallos.push(e.message)); p.on('response', r => r.status() >= 400 && p.fallos.push(r.status() + ' ' + r.url()))
  if (op.singl) await p.addInitScript(() => { const g = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, ...a) { return /webgl/.test(t) ? null : g.call(this, t, ...a) } })
  if (op.mano) await p.addInitScript(() => { window.requestAnimationFrame = () => 0 })
  await p.goto(URL0 + ruta); await p.evaluate(() => document.fonts.ready); return p
}
const cierra = p => p.context().close()

async function layout() {
  const D = [[375,553],[360,640],[390,664],[390,844],[430,932],[768,1024],[820,1180],[1024,768],[1280,585],[1366,633],[1440,900],[1536,730],[1920,1080],[2560,1300]]
  for (const ruta of ['/', '/en/']) { const p = await abre(ruta, 390, 844, { singl: true })
    for (const [w, h] of D) { await p.setViewportSize({ width: w, height: h }); await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; scrollTo(0, 0) }); await p.waitForTimeout(60)
      const m = await p.evaluate(() => {
        const r = e => { const b = (typeof e === 'string' ? document.querySelector(e) : e).getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom, w: b.width, h: b.height } }, W = innerWidth
        const corta = [...document.querySelectorAll('.gota, .pompa, .menu, h2, h3, h4, .correo, .lente, .dorsal, .cifras b, .burbujas li, .tiempo b')].filter(e => { const b = r(e); return b.w && (b.l < -1 || b.r > W + 1 || (!e.matches('.lente') && e.scrollWidth > e.clientWidth + 2)) }).map(e => e.className + ':' + (e.textContent || '').trim().slice(0, 22))
        const f = r('.figura img'), cara = { l: f.l + f.w * .455, r: f.l + f.w * .60, t: f.t, b: f.t + f.h * .165 }, toca = (a, b) => a.l < b.r - 1 && b.l < a.r - 1 && a.t < b.b - 1 && b.t < a.b - 1
        const nom = r('#nombre'), txt = r('.portada-texto'), men = r('.menu')
        return { sobra: document.documentElement.scrollWidth - W, corta, caraTexto: toca(cara, txt), caraMenu: toca(cara, men), nombreTexto: toca({ ...nom, t: nom.t + nom.h * .1, b: nom.b - nom.h * .12 }, txt), nombreCara: toca({ ...nom, b: nom.b - nom.h * .12 }, cara), linea: f.t + f.h * .47 < txt.t || f.l + f.w * .33 > txt.r, vacios: [...document.querySelectorAll('.escena')].filter(e => r(e).h < 200).length,
          // la foto del fondo tiene que tener agua libre: en ancho, al lado del texto; en telefono, encima
          tapada: [...document.querySelectorAll('.escena[data-lado]')].filter(e => { const a = document.querySelector('#aparicion'); a.className = 'foto ' + e.dataset.lado; const f = r(a), g = r(e.querySelector('.gota')), alto = r(e).t; return W > 900 ? f.l < g.r - 8 && g.l < f.r - 8 : g.t - alto < f.b - 6 }).map(e => e.id) }
      })
      const q = `${ruta} ${w}x${h}`; di(m.sobra <= 0, `${q}: se sale ${m.sobra}px a lo ancho`); di(!m.corta.length, `${q}: cortado ${m.corta.slice(0, 4).join(' | ')}`)
      di(!m.caraTexto, `${q}: el texto tapa la cara`); di(!m.caraMenu, `${q}: el menu tapa la cara`); di(!m.nombreTexto, `${q}: el texto pisa el nombre`); di(!m.nombreCara, `${q}: la cara tapa el nombre`); di(m.linea, `${q}: el texto tapa la linea del agua`); di(!m.vacios, `${q}: escena vacia`); di(!m.tapada.length, `${q}: el texto tapa la foto del fondo en ${m.tapada}`) }
    di(!p.fallos.length, `${ruta}: ${p.fallos.join(' | ')}`); await cierra(p) }
}
async function uso() {
  let p = await abre('/', 1280, 800, { singl: true })
  di(await p.evaluate(() => getComputedStyle(document.querySelector('.figura img')).opacity === '1' && document.querySelector('#nombre img').naturalWidth > 0), 'sin WebGL: la figura y el nombre se tienen que ver')
  const puesta = () => p.evaluate(() => document.querySelector('#aparicion img').src.split('/').pop().slice(0, 40)), a0 = await puesta()
  await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; document.querySelector('#about').scrollIntoView() })
  const espera = id => p.waitForFunction(i => document.querySelector('#aparicion img').src.includes('/' + i), id, { timeout: 16000 }).catch(() => {}); await espera('auditoria'); const a1 = await puesta(); await espera('kanazawa'); const a2 = await puesta()
  di(/^data:|gif/.test(a0) || a0.length > 30, 'en la portada no va foto de fondo: ' + a0); di(/^auditoria/.test(a1), 'sobre mi empieza con su foto: ' + a1); di(/^kanazawa/.test(a2), 'las fotos del fondo tienen que ir pasando solas: ' + a2)
  await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; document.querySelector('#hobbies').scrollIntoView() }); await p.waitForTimeout(400)
  await p.focus('.dorsal[data-foto=canajagua]'); await p.keyboard.press('Enter'); di(/1:31:32/.test(await p.textContent('.ficha')) && /108/.test(await p.textContent('.ficha')), 'carreras con teclado'); await espera('canajagua'); di(/^canajagua/.test(await puesta()), 'el dorsal no cambia la foto del fondo')
  await p.evaluate(() => { window.__c = ''; Object.defineProperty(navigator, 'clipboard', { value: { writeText: t => (window.__c = t, Promise.resolve()) }, configurable: true }) }); await p.click('[data-copia]'); di(await p.evaluate(() => window.__c) === 'jeisonwumitre@gmail.com', 'copiar correo'); await p.waitForTimeout(50); di(await p.textContent('#aviso') === 'Correo copiado', 'el aviso de copiado no se anuncia')
  await p.click('.menu-nav a[href="#blog"]'); await p.waitForTimeout(700); di(await p.evaluate(() => Math.abs(document.querySelector('#blog').getBoundingClientRect().top) < 5 && document.querySelector('.menu-nav [aria-current]')?.hash === '#blog'), 'el menu no lleva al blog')
  await p.click('.lang-toggle'); await p.waitForURL('**/en/'); di(await p.evaluate(() => document.documentElement.lang === 'en'), 'cambio de idioma'); di(!p.fallos.length, 'errores: ' + p.fallos.join(' | ')); await cierra(p)
  p = await abre('/', 390, 844, { singl: true }); await p.click('.menu-abre'); di(await p.isVisible('.menu-nav a[href="#hobbies"]'), 'menu del telefono no abre'); await p.keyboard.press('Escape'); di(!(await p.isVisible('.menu-nav a[href="#hobbies"]')) && await p.evaluate(() => document.activeElement.className === 'menu-abre'), 'Escape no cierra o pierde el foco')
  const chicos = await p.evaluate(() => [...document.querySelectorAll('a, button')].filter(e => e.offsetParent && !e.closest('p:not(.botones)')).map(e => [e.textContent.trim().slice(0, 18), Math.round(e.getBoundingClientRect().height)]).filter(x => x[1] < 44)); di(!chicos.length, 'blancos de toque menores de 44: ' + JSON.stringify(chicos)); await cierra(p)
  p = await abre('/', 420, 420, { quieto: true }); await p.waitForTimeout(700); const e = await p.evaluate(async () => { const c = document.querySelector('#agua'), a = c.toDataURL(); await new Promise(r => setTimeout(r, 250)); return { e: Agua.prueba.estado(), igual: a === c.toDataURL() } }); di(e.e.superficie && e.igual, 'con movimiento reducido el agua se mueve: ' + JSON.stringify(e)); di(!p.fallos.length, 'errores quieto: ' + p.fallos.join(' | ')); await cierra(p)
}
async function fisica() {
  const p = await abre('/', 640, 560, { mano: true }); await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; document.querySelector('#hobbies').scrollIntoView() }); await p.waitForTimeout(1200)
  const r = await p.evaluate(() => {
    let t = 1; const el = document.querySelector('#aparicion'), an = k => { for (let i = 0; i < k; i++) { t += 1 / 30; Agua.prueba.paso(t, 1 / 30, true) } }, f = () => Agua.prueba.movido(el)
    an(190); const reposo = f(), b = el.getBoundingClientRect(); for (let i = 0; i < 6; i++) { Agua.prueba.toca(b.left + b.width * (.2 + i * .1), b.top + b.height * .62, 260, 40); an(1) }
    const tocada = f(); an(150); const despues = f(); scrollBy(0, 200); an(3); const mecida = Math.abs(Agua.prueba.estado().vaiven); an(170); const calma = Math.abs(Agua.prueba.estado().vaiven)
    Agua.aparece(el, null); an(20); const media = f().dis; an(60); return { reposo, tocada, despues, mecida, calma, media, ida: f().dis } })
  console.log('  ' + JSON.stringify(r, (k, v) => typeof v === 'number' ? +v.toFixed(4) : v)); di(r.reposo.dis < .02, 'la foto no termina de aparecer'); di(r.tocada.centro > r.reposo.centro * 1.5, 'tocar la foto no la deforma'); di(r.despues.centro < r.tocada.centro * .65, 'la foto no vuelve a su sitio'); di(r.reposo.borde > r.reposo.centro, 'en reposo el borde tiene que deshacerse mas que el centro'); di(r.reposo.cara < .014, 'la cara se deforma en reposo')
  di(r.media > .5 && r.ida > .98, 'la foto no se deshace del todo al irse'); di(r.mecida > 1, 'el scroll no mece el agua'); di(r.calma < .3, 'el vaiven no se calma'); di(!p.fallos.length, 'errores: ' + p.fallos.join(' | ')); await cierra(p)
}
async function contraste(solo) {
  const L = c => { const f = v => (v /= 255) <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]) }
  for (const [ruta, w, h, sel] of [['/', 1040, 700, '.gota'], ['/', 390, 844, '.gota'], ['/blog/', 1040, 700, '.blog-index-intro']].filter((_, i) => solo === undefined || i === solo)) { const p = await abre(ruta, w, h, { mano: true }); await p.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto' })
    const cu = await p.$$(sel); for (const g of cu) { await g.scrollIntoViewIfNeeded(); await p.waitForTimeout(120); await p.evaluate(() => { for (let i = 0; i < 6; i++) Agua.prueba.paso(1 + i / 15, 1 / 15, i < 5) })
      const tx = await g.evaluate(e => { const o = []; e.querySelectorAll('p,h2,h3,b,span,em,small,dt,dd,a,strong').forEach(x => { if (x.closest('.pompa,.mini,.tubo,.dorsal[aria-pressed=true]') ) return; const nt = [...x.childNodes].find(k => k.nodeType === 3 && k.textContent.trim()); if (!nt) return; const ra = document.createRange(); ra.selectNodeContents(nt); const s = getComputedStyle(x), b = ra.getBoundingClientRect(), px = parseFloat(s.fontSize); if (b.width && b.top >= 0 && b.bottom <= innerHeight) o.push({ c: s.color.match(/[\d.]+/g).map(Number), x: b.left, y: b.top, w: b.width, h: b.height, min: px >= 24 || (px >= 18.66 && s.fontWeight >= 700) ? 3 : 4.5, t: x.textContent.trim().slice(0, 26) }) }); return o })
      await p.addStyleTag({ content: '.menu{visibility:hidden}.__v *{color:transparent!important;text-shadow:none!important;text-decoration-color:transparent!important}' }); await g.evaluate(e => e.classList.add('__v')); const png = (await p.screenshot({ type: 'png' })).toString('base64'); await g.evaluate(e => e.classList.remove('__v'))
      const pe = await p.evaluate(async ([b, tx]) => { const i = new Image(); i.src = 'data:image/png;base64,' + b; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const k = c.getContext('2d'); k.drawImage(i, 0, 0); return tx.map(t => { const d = k.getImageData(Math.max(0, t.x | 0), t.y | 0, Math.max(1, t.w | 0), Math.max(1, t.h | 0)).data, v = []; for (let j = 0; j < d.length; j += 4) v.push([d[j] * .3 + d[j + 1] * .59 + d[j + 2] * .11, d[j], d[j + 1], d[j + 2]]); v.sort((a, b) => a[0] - b[0]); return v[Math.floor(v.length * .995)].slice(1) }) }, [png, tx])
      tx.forEach((t, i) => { const a = L(t.c), b = L(pe[i]), r = (Math.max(a, b) + .05) / (Math.min(a, b) + .05); di(r >= t.min, `${ruta} ${w}: «${t.t}» ${r.toFixed(2)} < ${t.min}`) }) }
    await cierra(p) }
}
const T = { layout, uso, fisica, contraste, contraste0: () => contraste(0), contraste1: () => contraste(1), contraste2: () => contraste(2) }   // los numerados: para repartirlo en paralelo
for (const k of modo ? [modo] : Object.keys(T).slice(0, 4)) { const t = Date.now(); console.log(k); await T[k](); console.log(`  ${((Date.now() - t) / 1000).toFixed(0)} s`) }
console.log(malos ? `ROJO: ${malos} de ${n}` : `VERDE: ${n} comprobaciones (${nombre})`); await nav.close(); srv.close(); process.exit(malos ? 1 : 0)
