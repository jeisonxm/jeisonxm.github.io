// tapon-check: el tapon y la pluma avanzan SOLOS en un equipo que ya bajo de nivel (agua a 30 por segundo).
//   node tapon-check.mjs           tiene que dar VERDE
//   node tapon-check.mjs --mutar   repone el defecto del 29/12/2026 y tiene que dar ROJO
// Las otras pruebas adelantan la fisica a mano y por eso no lo vieron: el defecto estaba en el bucle, y lo encontro
// Jeison en su Chromium («se ve el agua bajando de la pluma y se tildea»).
// NO habla de: cuadros por segundo reales. Esta maquina no tiene GPU.
import { chromium } from 'playwright'
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'
const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'), mutar = process.argv.includes('--mutar')
const TIPO = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml', avif: 'image/avif', webp: 'image/webp', png: 'image/png', woff2: 'font/woff2' }
const BIEN = 'if (nivel >= 1 && ultimo && ms - ultimo < 29) return;', MAL = 'if (nivel >= 1 && (ultimo ? ms - ultimo : 16) < 29) return;'
const srv = createServer(async (q, r) => { let u = decodeURIComponent(q.url.split('?')[0]); if (u.endsWith('/')) u += 'index.html'
  try { let b = await readFile(path.join(RAIZ, u)); if (mutar && u === '/src/agua.js') { const t = b.toString(); if (!t.includes(BIEN)) throw new Error('no encuentro la linea que hay que mutar'); b = t.replace(BIEN, MAL) } r.writeHead(200, { 'content-type': TIPO[u.split('.').pop()] || 'application/octet-stream' }); r.end(b) } catch (e) { if (/mutar/.test(e.message)) console.log(e.message); r.writeHead(404); r.end() } })
await new Promise(ok => srv.listen(0, '127.0.0.1', ok))
const nav = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] }); let malos = 0
for (const [que, modo] of [['vaciar', ''], ['llenar', 'serio']]) {
  const p = await nav.newPage({ viewport: { width: 320, height: 240 }, locale: 'es-PA' }), fallos = []; p.on('pageerror', e => fallos.push(e.message))
  // un reloj propio: los cuadros llegan cada 16.7 ms aunque la maquina sea lenta
  await p.addInitScript(m => { if (m) sessionStorage.setItem('jeison-modo', m); let q = [], id = 0, t = 1000; window.requestAnimationFrame = f => (q.push([++id, f]), id); window.cancelAnimationFrame = i => { q = q.filter(x => x[0] !== i) }; window.late = k => { for (let i = 0; i < k; i++) { const c = q; q = []; t += 16.7; c.forEach(x => x[1](t)) } } }, modo)
  await p.goto(`http://127.0.0.1:${srv.address().port}/`); await p.waitForTimeout(300)
  const r = await p.evaluate(async () => { late(3); Agua.prueba.nivel(2); document.getElementById('tapon').click(); for (let i = 0; i < 80 && !/ando$/.test(Agua.prueba.estado().fase); i++) await new Promise(s => setTimeout(s, 100)); const a = Agua.prueba.estado(); late(14); const b = Agua.prueba.estado(); return { fase: a.fase, antes: a.nv, despues: b.nv } })
  const ok = /ando$/.test(r.fase) && r.antes !== r.despues && !fallos.length; if (!ok) malos++; console.log(`  ${ok ? 'bien' : 'ROJO'}  ${que}: ${JSON.stringify(r)} ${fallos.join(' | ')}`); await p.close()
}
console.log(malos ? `ROJO: ${malos} de 2 se quedan clavados` : 'VERDE'); await nav.close(); srv.close(); process.exit(malos ? 1 : 0)
