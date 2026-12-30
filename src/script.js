// ===== Jeison Wu: portada horizontal =====
// Navegación del scroller horizontal (heredada del diseño anterior, ya depurada en
// Mac y teléfono), fotos del fondo, carreras y copiar correo. El agua vive en agua.js.
//
// Reglas de la casa:
//  - El índice de panel es la fuente de verdad; la posición se deriva de
//    panel.offsetLeft, nunca de window.innerWidth (que es el viewport de
//    layout y queda obsoleto con el pinch-zoom visual de macOS).
//  - `behavior` va explícito en cada scrollTo. El CSS ya no lleva
//    scroll-behavior: smooth — heredarlo hacía que cada escritura de
//    scrollLeft redirigiese una animación en curso, que es lo que rompía
//    el trackpad.
//  - Un gesto = un panel, venga de trackpad, rueda o teclado.

(function () {
  'use strict';

  var container = document.getElementById('container');
  if (!container) return;

  var panels = Array.prototype.slice.call(container.querySelectorAll('.panel'));
  if (!panels.length) return;

  var navLinks = Array.prototype.slice.call(document.querySelectorAll('.header-nav a'));
  // Se declara ANTES de cualquier uso. Estaba debajo de doJsParallax, y con
  // `var` eso lo dejaba en undefined al evaluarlo: solo salvaba el
  // cortocircuito de `!cssParallax`, que es false en los navegadores con
  // scroll-timeline. En Safari <= 25 y en Firefox se evaluaba de verdad y el
  // TypeError mataba el IIFE entero — rueda, teclado, puntos, 4 de 5 fotos y
  // el guard del formulario.
  var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

  function behavior() {
    return reduceMotion.matches ? 'auto' : 'smooth';
  }

  // ---------- Navegación ----------
  var currentIndex = 0;

  // La duración de la transición la decidía el NAVEGADOR, no el diseño:
  // scrollTo({behavior:'smooth'}) no acepta duración y cada motor pone la suya.
  // Medido sobre 1440 px de recorrido: webkit 278-429 ms, chromium 629-661 ms.
  // El swipe horizontal, en cambio, lo mueve la inercia del trackpad: 500-900
  // ms. Por eso la misma profundidad se ve con el dedo y se pierde con la
  // rueda — no es otra animación, es la misma a un tercio de tiempo. Con un
  // deslizamiento propio la duración pasa a ser una decisión, y es la MISMA en
  // los tres motores y en las cinco vías de entrada.
  //
  // 700 ms: por debajo de ~500 la profundidad vuelve a pasar de largo; por
  // encima de ~800 el que solo quiere llegar al contenido se impacienta. Con
  // reduced-motion no hay deslizamiento: behavior() devuelve 'auto' y se salta
  // entero, que es lo que esa preferencia pide.
  var DUR_MS = 700;
  var snapOriginal = null;
  // Estado del deslizamiento: lo hace avanzar `girar`.
  var slActivo = false, depthRAF = 0, slDesde = 0, slDist = 0, slT0 = 0;

  // easeInOutSine, no cubic. La cubica tiene una velocidad de pico DOBLE de la
  // media, o sea que concentra el movimiento justo en el centro del recorrido,
  // que es exactamente donde se quiere VER la profundidad: el centro pasaba
  // volando y las puntas se arrastraban. La sinusoidal pica a 1.57x la media,
  // reparte mucho mejor, y de paso baja el mayor salto entre frames de un 30 %
  // del recorrido a por debajo del 25 %, que es el umbral del arnes.
  function suavizar(t) {   // easeInOutSine
    return 0.5 - 0.5 * Math.cos(Math.PI * t);
  }

  function devolverSnap() {
    if (snapOriginal !== null) {
      container.style.scrollSnapType = snapOriginal;
      snapOriginal = null;
    }
  }

  // Suelta el deslizamiento y devuelve el snap. Se llama cuando el usuario toma
  // el mando: su gesto manda sobre cualquier animación nuestra en vuelo.
  function pararDesliz() {
    if (!slActivo) return;
    slActivo = false;
    devolverSnap();
  }

  function deslizarA(x) {
    var desde = container.scrollLeft;
    var dist = x - desde;
    if (Math.abs(dist) < 1) { pararDesliz(); return; }
    // `scroll-snap-type: x mandatory` reengancha en cuanto se escribe
    // scrollLeft a mano: el snap ganaría a mitad de la curva y cortaría la
    // transición justo en la parte que se quiere ver. Se suspende mientras dura
    // y se devuelve al terminar; como se aterriza EXACTAMENTE en offsetLeft, al
    // devolverlo no hay salto que corregir.
    if (!slActivo) {
      snapOriginal = container.style.scrollSnapType;
      container.style.scrollSnapType = 'none';
    }
    slActivo = true; slDesde = desde; slDist = dist; slT0 = 0;
    despertar();
  }

  function goToIndex(i, forced) {
    i = Math.max(0, Math.min(panels.length - 1, i));
    currentIndex = i;
    var x = panels[i].offsetLeft;   // posición real, no i * innerWidth
    if ((forced || behavior()) === 'auto') {
      pararDesliz();
      container.scrollTo({ left: x, behavior: 'auto' });
      return;
    }
    deslizarA(x);
  }

  // ---------- Medidas cacheadas ----------
  // offsetLeft no cambia durante el scroll, solo en resize. Todas las
  // lecturas de layout se agrupan aquí, sin escrituras intercaladas.
  var offsets = [];
  var viewportW = 0;
  var nestedScrollers = [];

  function measure() {
    offsets = panels.map(function (p) { return p.offsetLeft; });
    viewportW = container.clientWidth;
    nestedScrollers = Array.prototype.slice
      .call(container.querySelectorAll('*'))
      .filter(function (el) {
        var oy = getComputedStyle(el).overflowY;
        return oy === 'auto' || oy === 'scroll';
      });
  }

  // ---------- Wheel / trackpad: las tres reglas (plan §2.4) ----------
  //
  // El error anterior fue SECUESTRAR todos los eventos wheel, lo que obligaba a
  // un cooldown de 650 ms que se comia los gestos: medido en produccion, 3
  // flicks daban 1 panel. Ahora cada tipo de gesto tiene su camino.
  //
  //   1  horizontal dominante  -> CERO intervencion, ni preventDefault. Lo
  //      resuelve el scroll nativo + scroll-snap-type: x mandatory, en el hilo
  //      de scroll. 3 flicks = 3 paneles por construccion. Es el caso del Mac.
  //   2  rueda discreta        -> 1 notch = 1 panel. Sin acumulador y SIN
  //      cooldown: un notch ya es una intencion completa.
  //   3  vertical continuo     -> acumulador + segmentacion de gesto. La
  //      inercia NO se filtra con temporizador: se DETECTA, porque su magnitud
  //      decae de forma monotona.
  var THRESHOLD = 55;      // delta acumulado para pasar de panel
  var IDLE_MS = 120;       // silencio que separa dos gestos
  var DECAY_HITS = 2;      // caidas consecutivas que marcan inercia
  var RISE = 1.35;         // crecimiento que puede desmentir la inercia
  var PEAK_SLOW = 18;      // por debajo de este pico el gesto es "lento"
  var LONG_MS = 350;       // a partir de aqui el gesto es "largo"
  var REARM = 4;           // veces THRESHOLD para volver a avanzar en el mismo gesto
  var LINE_HEIGHT_PX = 16; // DOM_DELTA_LINE -> px (Firefox con raton)

  // Declarados ANTES de cualquier uso. La leccion de T0 fue exactamente esta
  // clase de bug: una var usada por encima de su declaracion.
  var programatico = false;
  var reintentos = 0;
  var quietoTimer = null;

  // `target` es INTENCION PURA. El IntersectionObserver ya NO lo escribe: antes
  // si, y por eso 3 avances aterrizaban en el panel 2 — un gesto rapido durante
  // un scroll suave en vuelo se sumaba sobre un indice intermedio.
  var target = 0;
  var acc = 0, lastAt = 0, lastMag = 0, lastDir = 0;
  var decayRun = 0, riseRun = 0, peak = 0, gestureStart = 0;
  var momentum = false, avancesEnGesto = 0;

  function normalize(e) {
    var dx = e.deltaX, dy = e.deltaY;
    if (e.deltaMode === 1) { dx *= LINE_HEIGHT_PX; dy *= LINE_HEIGHT_PX; }
    else if (e.deltaMode === 2) { dx *= container.clientWidth; dy *= container.clientHeight; }
    return { x: dx, y: dy };
  }

  // ¿El puntero esta sobre un scroller anidado (.about-content, el panel de
  // contacto) que todavia tiene recorrido en la direccion del gesto? Si si, la
  // rueda es suya, no nuestra.
  function nestedScrollerWantsIt(node, dy) {
    for (var i = 0; i < nestedScrollers.length; i++) {
      var el = nestedScrollers[i];
      if (!el.contains(node)) continue;
      if (el.scrollHeight - el.clientHeight <= 1) continue;
      var arriba = el.scrollTop <= 0;
      var abajo = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      if (dy < 0 && !arriba) return true;
      if (dy > 0 && !abajo) return true;
    }
    return false;
  }

  function nuevoGesto(now) {
    acc = 0; peak = 0; decayRun = 0; riseRun = 0;
    momentum = false; avancesEnGesto = 0; gestureStart = now;
  }

  function irA(i) {
    target = Math.max(0, Math.min(panels.length - 1, i));

    // `programatico` se ponia por INTENCION y solo se limpiaba por EFECTO:
    // alDetenerse es el unico sitio que lo baja, y solo corre desde el
    // setTimeout que arma el listener de scroll. Cuando la intencion no produce
    // efecto, el flag no tenia camino de vuelta.
    //
    // Pasa al empujar contra un borde: en el ultimo panel, irA(target + 1)
    // clampa a 4, y container.scrollTo a la posicion en la que YA estamos es un
    // no-op que NO emite 'scroll'. Sin ese evento no se arma el temporizador,
    // alDetenerse nunca corre y `programatico` se queda pegado con `target`
    // congelado en el borde. El siguiente swipe de dos dedos entra por la REGLA
    // 1 —cero intervencion— pero SI emite scroll, asi que 140 ms despues la
    // guarda lo toma por scroll propio, ve cerca !== target y ejecuta
    // goToIndex(target): devuelve al usuario al borde del que acababa de salir,
    // y a los dos reintentos se rinde. Eso es "se medio traba", no "no va".
    //
    // Medido en chromium, 4 de 4 secuencias de borde: el sitio llamaba a
    // scrollTo(5760) a +1092 ms del gesto, ya terminado. Los controles sin
    // tecla no lo hacian, o sea que el gesto si tenia fuerza para salir.
    //
    // Se compara contra panels[].offsetLeft, la MISMA fuente que usa goToIndex,
    // para que la prediccion no pueda discrepar de lo que hara scrollTo.
    if (Math.abs(container.scrollLeft - panels[target].offsetLeft) < 1) {
      programatico = false;
      reintentos = 0;
      return;
    }

    programatico = true;
    goToIndex(target);
  }

  function handleWheel(e) {
    // macOS sintetiza el pinch-to-zoom del trackpad como wheel + ctrlKey. Sin
    // este guard el zoom se convierte en navegacion.
    if (e.ctrlKey) return;

    var d = normalize(e);

    // REGLA 1 — gesto horizontal dominante: no se toca NADA. Ni preventDefault.
    // No se hace swap manual por shiftKey: las plataformas que remapean
    // Shift+rueda a deltaX lo hacen antes de llegar a JS, y volver a invertirlo
    // aqui lo romperia.
    if (Math.abs(d.x) > Math.abs(d.y)) {
      // No se toca el scroll, pero SI se suelta la reclamacion previa: el
      // usuario acaba de tomar el mando con el dedo. Si habia un scroll
      // programatico en vuelo, `programatico` seguia en true y 140 ms despues
      // la guarda de convergencia arrastraba al usuario de vuelta al destino
      // que el mismo estaba desmintiendo. Medido en chromium: flecha izquierda
      // desde el panel 2 y swipe a la derecha antes de que asentara devolvia al
      // panel de partida 3 de 5 veces, con un scrollTo DENTRO del gesto — justo
      // lo que esta regla promete que nunca pasa.
      // No se escribe `target` aqui: de eso se encarga alDetenerse cuando el
      // scroll pare, que es cuando la posicion ya es real y definitiva.
      programatico = false;
      reintentos = 0;
      pararDesliz();   // su dedo manda sobre cualquier animacion nuestra en vuelo
      return;
    }

    var dy = d.y;
    if (dy === 0) return;
    if (nestedScrollerWantsIt(e.target, dy)) return;

    var now = (window.performance && performance.now) ? performance.now() : Date.now();
    var dir = dy > 0 ? 1 : -1;

    // REGLA 2 — rueda discreta. deltaMode != 0 es rueda por lineas o paginas;
    // un |deltaY| grande y entero es la firma de un raton en modo pixel.
    var discreta = e.deltaMode !== 0 ||
      (Math.abs(e.deltaY) >= 90 && Math.abs(e.deltaY) % 1 === 0);
    if (discreta) {
      e.preventDefault();
      irA(target + dir);
      nuevoGesto(now);
      lastAt = now; lastMag = Math.abs(dy); lastDir = dir;
      return;
    }

    // REGLA 3 — vertical continuo de trackpad.
    e.preventDefault();
    var mag = Math.abs(dy);
    var gap = lastAt ? now - lastAt : Infinity;

    // Gesto nuevo por silencio o por cambio de signo.
    if (gap > IDLE_MS || (lastAt && dir !== lastDir)) nuevoGesto(now);

    // Deteccion de inercia por DECAIMIENTO MONOTONO, no por reloj.
    if (lastAt && gap <= IDLE_MS) {
      if (mag < lastMag) { decayRun++; } else { decayRun = 0; }
      if (mag > lastMag * RISE) { riseRun++; } else { riseRun = 0; }
    }
    if (mag > peak) peak = mag;
    if (!momentum && decayRun >= DECAY_HITS && peak > 12) momentum = true;

    // Una cola de inercia decae de forma monotona, luego es FISICAMENTE INCAPAZ
    // de crecer dos veces seguidas y disfrazarse de gesto nuevo. Con un solo
    // evento creciente si fallaba: un pico aislado la rompia. Esta medido.
    if (momentum && riseRun >= 2) nuevoGesto(now);

    lastAt = now; lastMag = mag; lastDir = dir;

    if (momentum) return;   // mientras haya inercia, ningun evento avanza

    acc += dy;
    if (Math.abs(acc) < THRESHOLD) return;

    // Re-armado dentro de un mismo gesto: solo si el gesto es LENTO o LARGO. Un
    // flick tiene picos altos y fase activa < 200 ms, asi que nunca entra aqui,
    // y por eso un flick no se come dos paneles.
    if (avancesEnGesto > 0) {
      var puedeRearmar = peak < PEAK_SLOW || (now - gestureStart) > LONG_MS;
      if (!puedeRearmar || Math.abs(acc) < THRESHOLD * REARM) return;
    }

    var paso = acc > 0 ? 1 : -1;
    acc = 0;
    avancesEnGesto++;
    irA(target + paso);
  }

  container.addEventListener('wheel', handleWheel, { passive: false });

  // ---------- Guarda de convergencia ----------
  // Al detenerse el scroll, si el panel mas cercano no es `target` y el scroll
  // era programatico, se reemite. Sin esto, Chromium y Firefox aterrizaban un
  // panel corto al redirigir un scroll suave nativo con snap mandatory.
  function alDetenerse() {
    var cerca = Math.round(container.scrollLeft / (viewportW || 1));
    if (!programatico) {
      // El scroll NO lo pedimos nosotros: el usuario llego ahi por la regla 1
      // (gesto horizontal nativo), arrastrando la barra o con un drag tactil.
      // `target` tiene que ponerse al dia o el siguiente gesto teletransporta:
      // medido, desde el panel 3 con target=0, un flick hacia atras saltaba al
      // panel 0 en vez de al 2.
      //
      // Esto NO es el IntersectionObserver escribiendo el indice, que es lo que
      // rompia los avances: aquello ocurria a mitad de un scroll suave EN VUELO
      // y sumaba sobre un indice intermedio. Esto ocurre cuando el scroll ya se
      // detuvo, asi que `cerca` es la posicion real y definitiva.
      target = cerca;
      reintentos = 0;
      return;
    }
    if (cerca === target || reintentos >= 2) { programatico = false; reintentos = 0; return; }
    reintentos++;
    goToIndex(target);
  }

  // ---------- Foco: la sexta via de entrada, y la unica que teletransportaba ----------
  // El navegador hace scroll-into-view al enfocar, y lo hace de golpe. Medido en
  // chromium: 14 tabulaciones llevaban de scrollLeft 0 a 4320 en DOS eventos de
  // scroll. Es el MISMO defecto que el dueno reporto con la rueda —"lo hace tan
  // rapido que pierdo toda la transicion"— pero en la unica via que quien navega
  // con teclado o con lector de pantalla no puede evitar. Ninguna compuerta la
  // miraba: transicion-check enumera cinco entradas y esta no estaba.
  //
  // Se guarda la posicion ANTES de que el foco la mueva, se deshace el salto del
  // navegador y se desliza como cualquier otra via.
  var xAntesDeFoco = -1;
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Tab') xAntesDeFoco = container.scrollLeft;
  }, true);

  container.addEventListener('focusin', function (e) {
    if (xAntesDeFoco < 0) return;
    var previo = xAntesDeFoco;
    xAntesDeFoco = -1;
    var nodo = e.target;
    var panel = (nodo && nodo.closest) ? nodo.closest('.panel') : null;
    if (!panel) return;
    var idx = panels.indexOf(panel);
    if (idx === -1) return;
    var destino = panels[idx].offsetLeft;
    if (Math.abs(previo - destino) < 1) return;   // el foco se quedo en el panel
    container.scrollLeft = previo;                // deshacer el salto instantaneo
    target = idx;
    programatico = true;
    goToIndex(idx);
  });

  // ---------- Teclado ----------
  function isTyping(el) {
    if (!el) return false;
    if (el.isContentEditable) return true;
    return /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
  }

  document.addEventListener('keydown', function (e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (isTyping(document.activeElement)) return;   // no robar teclas en el formulario

    switch (e.key) {
      case 'ArrowRight':
      case 'PageDown':
        e.preventDefault(); irA(target + 1); break;
      case 'ArrowLeft':
      case 'PageUp':
        e.preventDefault(); irA(target - 1); break;
      case 'Home':
        e.preventDefault(); irA(0); break;
      case 'End':
        e.preventDefault(); irA(panels.length - 1); break;
      case ' ':
        if (document.activeElement === container) {
          e.preventDefault();
          irA(target + (e.shiftKey ? -1 : 1));
        }
        break;
    }
  });

  // ---------- Enlaces de navegación ----------
  Array.prototype.forEach.call(document.querySelectorAll('a[href^="#"]'), function (anchor) {
    anchor.addEventListener('click', function (e) {
      var id = this.getAttribute('href').replace('#', '');
      var idx = -1;
      for (var i = 0; i < panels.length; i++) {
        if (panels[i].id === id) { idx = i; break; }
      }
      if (idx === -1) return;
      e.preventDefault();
      irA(idx);
      panels[idx].focus({ preventScroll: true });   // requiere tabindex="-1"
    });
  });

  // ---------- Nav activa (IntersectionObserver, no matemática de viewport) ----------
  if ('IntersectionObserver' in window) {
    var navObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting || entry.intersectionRatio < 0.6) return;
        var idx = panels.indexOf(entry.target);
        if (idx === -1) return;
        // NO se escribe `target` aqui. Antes si (`currentIndex = idx`), y por eso
        // 3 avances aterrizaban en el panel 2: un gesto rapido durante un
        // scroll suave en vuelo se sumaba sobre un indice intermedio. El
        // observer solo pinta los puntos y la nav.
        currentIndex = idx;
        syncDots(idx);
        entra(entry.target);
      });
    }, { root: container, threshold: [0, 0.6, 1] });

    panels.forEach(function (p) { navObserver.observe(p); });
  }

  // ---------- Deslizamiento propio ----------
  function girar(ts) {
    if (!slActivo) { depthRAF = 0; return; }
    if (!slT0) slT0 = ts;
    var t = Math.min(1, (ts - slT0) / DUR_MS);
    container.scrollLeft = slDesde + slDist * suavizar(t);
    if (t >= 1) { slActivo = false; devolverSnap(); depthRAF = 0; return; }
    depthRAF = requestAnimationFrame(girar);
  }
  function despertar() { if (!depthRAF) depthRAF = requestAnimationFrame(girar); }

  container.addEventListener('scroll', function () {
    clearTimeout(quietoTimer);
    quietoTimer = setTimeout(alDetenerse, 140);
  }, { passive: true });

  // ---------- Resize ----------
  // El colapso de la barra de URL en móvil dispara resize con el ancho sin
  // cambiar; reposicionar ahí tironea al usuario a mitad de gesto.
  var lastW = window.innerWidth;
  var resizeRAF = null;

  window.addEventListener('resize', function () {
    if (window.innerWidth === lastW) return;
    lastW = window.innerWidth;
    if (resizeRAF) cancelAnimationFrame(resizeRAF);
    resizeRAF = requestAnimationFrame(function () {
      measure();
      goToIndex(target, 'auto');   // realineado siempre instantáneo
    });
  }, { passive: true });

  // ---------- Puntos de progreso ----------
  var dots = Array.prototype.slice.call(document.querySelectorAll('.panel-dot'));
  dots.forEach(function (dot, i) {
    dot.addEventListener('click', function () { irA(i); });
  });

  function syncDots(idx) {
    for (var i = 0; i < dots.length; i++) {
      dots[i].classList.toggle('active', i === idx);
      dots[i].setAttribute('aria-current', i === idx ? 'true' : 'false');
    }
  }
  syncDots(0);

  // ---- Fotos del fondo: aparecen, se deshacen en el agua y dejan paso a la siguiente ----
  // nombre: [x, y, radio] de la cara, que es lo ultimo en deshacerse
  var CARAS = { auditoria: [.64, .44, .20], kanazawa: [.45, .56, .16], tokio: [.48, .45, .17], kamakura: [.42, .42, .30], fuji: [.295, .57, .18], matsumoto: [.70, .62, .17], nakasendo: [.53, .63, .16], tateyama: [.62, .66, .26], shirakawa: [.42, .58, .18], nara: [.47, .62, .17], kioto: [.50, .57, .17], osaka: [.54, .62, .16], noche: [.45, .50, .22], summer: [.30, .24, .22], city: [.50, .27, .18], canajagua: [.51, .24, .17] };
  var CADA = 7000, ap = document.getElementById('aparicion'), apImg = ap.querySelector('img'), listas = {}, cola = [], lado = 'der', reloj = 0, pedido = 0, puesta = '';
  function quieta() { return window.Agua ? window.Agua.quieta() : reduceMotion.matches; }
  function trae(id) {
    return listas[id] || (listas[id] = new Promise(function (si, no) {
      var i = new Image(), base = '/src/images/agua/' + id + (innerWidth < 760 ? '-m' : '');
      i.onload = function () { (i.decode ? i.decode() : Promise.resolve()).then(function () { si(i); }, function () { si(i); }); };
      i.onerror = function () { if (/avif$/.test(i.src)) i.src = base + '.webp'; else { delete listas[id]; no(); } };
      i.src = base + '.avif';
    }));
  }
  function muestra(id) {
    var n = ++pedido, l = lado; clearTimeout(reloj);
    trae(id).then(function (img) {
      if (n !== pedido) return; puesta = id;
      function coloca() { ap.classList.remove('izq', 'der', 'fuera'); ap.classList.add(l, 'puesta'); apImg.src = img.src; }
      if (!window.Agua || !window.Agua.aparece(ap, img, CARAS[id], coloca)) { ap.classList.add('fuera'); setTimeout(function () { if (n === pedido) coloca(); }, quieta() ? 0 : document.documentElement.classList.contains('seco') ? 260 : 900); }
      if (cola.length > 1 && !quieta()) { trae(cola[1 % cola.length]).catch(function () {}); reloj = setTimeout(sigue, CADA); }
    }, function () { if (n === pedido && cola.length > 1 && !quieta()) reloj = setTimeout(sigue, CADA); });   // una foto que falla no para la ronda
  }
  function sigue() { if (document.hidden) { reloj = setTimeout(sigue, CADA); return; } cola.push(cola.shift()); muestra(cola[0]); }
  function fondo(s) {
    var serio = document.documentElement.classList.contains('seco'), f = s.dataset.fotos, d = s.querySelector('.dorsal[aria-pressed=true]');
    if (serio) f = (s.dataset.serio || f || '').split(',')[0];   // en serio: una sola foto por panel, sin rondas
    if (d) f = d.dataset.foto;                                   // en Hobbies manda el dorsal elegido: foto, datos y credito van juntos
    if (!f) { ++pedido; clearTimeout(reloj); puesta = ''; if (window.Agua) window.Agua.aparece(ap, null); ap.classList.add('fuera'); return; }
    cola = f.split(','); lado = s.dataset.lado || 'der'; if (cola.length > 1 && cola[0] === puesta) cola.push(cola.shift());
    muestra(cola[0]);
  }

  // ---- Carreras: el dorsal cambia los datos y la foto del fondo ----
  var dorsales = Array.prototype.slice.call(document.querySelectorAll('.dorsal'));
  dorsales.forEach(function (b) {
    b.addEventListener('click', function () {
      dorsales.forEach(function (x) { x.setAttribute('aria-pressed', String(x === b)); });
      Array.prototype.forEach.call(document.querySelectorAll('#hobbies [data-ver]'), function (e) { e.textContent = b.dataset[e.dataset.ver]; });
      cola = [b.dataset.foto]; muestra(b.dataset.foto);
    });
  });

  // ---- Al entrar a un panel: la pompa del menu, la hondura del agua y la foto del fondo ----
  var actual = null, pompa = document.querySelector('.nav-pompa');
  function mueveP() {
    var a = document.querySelector('.header-nav a[aria-current]'); if (!pompa) return;
    pompa.style.opacity = a ? 1 : 0; if (!a) return;
    pompa.style.width = a.offsetWidth + 'px'; pompa.style.transform = 'translateX(' + a.offsetLeft + 'px)';
  }
  function entra(p) {
    if (p === actual) return; actual = p; habla();
    navLinks.forEach(function (l) { if (l.getAttribute('href') === '#' + p.id) l.setAttribute('aria-current', 'true'); else l.removeAttribute('aria-current'); });
    mueveP(); if (window.Agua) window.Agua.hondura(+p.dataset.hondura || 0); fondo(p);
  }
  window.addEventListener('resize', mueveP, { passive: true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(mueveP);

  // ---- El tapon y la pluma ----
  var tapon = document.getElementById('tapon'), raiz = document.documentElement, ocupado = false, presenta = 0;
  // en la portada el tapon va grande; en los demas paneles, chico para no estorbar
  function habla() { if (tapon) tapon.classList.toggle('grande', !actual || actual.id === 'inicio'); }
  // el mensaje dura un segundo y se va: al entrar, y cada vez que el tapon pasa a pluma o al reves
  function muestraMensaje() { clearTimeout(presenta); tapon.classList.add('habla'); presenta = setTimeout(function () { tapon.classList.remove('habla'); }, 1000); }
  function rotula(m) { tapon.classList.toggle('pluma', m === 'pluma'); tapon.querySelector('span').textContent = tapon.dataset[m]; tapon.setAttribute('aria-label', tapon.dataset[m]); }
  function recuerda(m) { try { if (m) sessionStorage.setItem('jeison-modo', m); else sessionStorage.removeItem('jeison-modo'); } catch (e) { /* modo privado */ } }
  function cambia(serio) { raiz.classList.toggle('seco', serio); recuerda(serio ? 'serio' : ''); mueveP(); if (actual) fondo(actual); }
  function capa(clase) { var c = document.createElement('div'); c.className = 'capa ' + clase; c.setAttribute('aria-hidden', 'true'); c.inert = true; return c; }

  // Vaciado: la pagina se corta en baldosas y cada una viaja por la corriente del desague. La matriz es la derivada
  // del flujo (sumidero con giro, el mismo de agua.js): estira hacia el tapon, adelgaza a lo ancho y tuerce.
  function baldosas(els) {
    var c = capa('sorbe'), W = innerWidth, H = innerHeight, lado0 = W < 900 ? 56 : 62, piezas = [];
    els.forEach(function (el) {
      var r = el.getBoundingClientRect(); if (!r.width || r.right < 0 || r.left > W || r.bottom < 0 || r.top > H) return;
      var molde = el.cloneNode(true), ancho = el.id === 'header' ? 38 : lado0, nx = Math.max(1, Math.round(r.width / ancho)), ny = Math.max(1, Math.round(r.height / lado0)), w = r.width / nx, h = r.height / ny;
      Array.prototype.forEach.call(molde.querySelectorAll('[id]'), function (e) { e.removeAttribute('id'); });
      for (var y = 0; y < ny; y++) for (var x = 0; x < nx; x++) {
        // un margen alrededor de cada baldosa: ahi caben las sombras, y tapa las juntas
        var m = 4, a = x ? m : 26, b = y ? m : 26, a2 = x < nx - 1 ? m : 26, b2 = y < ny - 1 ? m : 26, d = document.createElement('div'), k = molde.cloneNode(true);
        d.style.cssText = 'left:' + (r.left + x * w - a) + 'px;top:' + (r.top + y * h - b) + 'px;width:' + (w + a + a2) + 'px;height:' + (h + b + b2) + 'px;transform-origin:' + (a + w / 2) + 'px ' + (b + h / 2) + 'px';
        k.style.cssText = 'position:absolute!important;inset:auto!important;left:' + (a - x * w) + 'px!important;top:' + (b - y * h) + 'px!important;width:' + r.width + 'px!important;height:' + r.height + 'px!important;max-width:none!important;margin:0!important;transform:none!important;visibility:visible!important';
        d.appendChild(k); c.appendChild(d); piezas.push({ el: d, x: r.left + (x + .5) * w, y: r.top + (y + .5) * h, ida: false });
      }
    });
    document.body.appendChild(c);
    return { quita: function () { c.remove(); }, mueve: function (tx, ty, sorb) {
      piezas.forEach(function (p) {
        if (p.ida) return;
        var X = p.x - tx, Y = p.y - ty, r0 = Math.hypot(X, Y) || 1, r2 = r0 * r0 - sorb;
        if (r2 < 260) { p.ida = true; p.el.style.display = 'none'; return; }
        var r = Math.sqrt(r2), g = .5 * Math.log((r0 * r0) / (r2 + 400)), a0 = Math.atan2(Y, X), a1 = a0 - g, c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
        var est = Math.min(5, r0 / r), fino = Math.max(.06, r / r0), giro = Math.max(-5, Math.min(5, r * (r0 / (r2 + 400) - 1 / r0)));
        // columnas: radial y tangencial de salida, por filas radial y tangencial de llegada
        var ax = c1 * est - s1 * giro, ay = s1 * est + c1 * giro, bx = -s1 * fino, by = c1 * fino;
        p.el.style.transform = 'matrix(' + [ax * c0 - bx * s0, ay * c0 - by * s0, ax * s0 + bx * c0, ay * s0 + by * c0, tx + c1 * r - p.x, ty + s1 * r - p.y].map(function (n) { return n.toFixed(4); }).join(',') + ')';
        p.el.style.opacity = Math.min(1, r / 90).toFixed(3);
      });
    } };
  }

  // Llenado: dos copias quietas de la pagina, la seria arriba de la linea del agua y la de piscina debajo. Cada una va en
  // una ventana que se desliza mientras su contenido se desliza al reves: solo transforms, asi que no se repinta NADA.
  // (Antes se recortaba la pagina viva con clip-path en cada cuadro: el navegador la redibujaba entera y se trababa.)
  function calco(clase) {
    var c = capa('ventana ' + clase), d = document.createElement('div'), marco = document.createElement('div'); marco.className = 'scroll-container';
    if (clase === 'seco') d.appendChild(ap.cloneNode(true));
    if (actual) { var k = actual.cloneNode(true), f = k.querySelector('.figura'); if (f) f.remove(); marco.appendChild(k); }   // la figura viva la recorta agua.js
    d.appendChild(marco); d.appendChild(document.getElementById('header').cloneNode(true)); d.appendChild(document.querySelector('.panel-dots').cloneNode(true)); c.appendChild(d); document.body.appendChild(c);
    return { c: c, d: d };
  }
  function marea(seria, piscina) {
    var espuma = capa('espuma'), chorro = tapon.querySelector('.chorro'), boca = tapon.getBoundingClientRect().top + 52; document.body.appendChild(espuma);
    return { quita: function () { seria.c.remove(); piscina.c.remove(); espuma.remove(); chorro.style.transform = ''; }, mueve: function (nivel, t) {
      var H = innerHeight, m = Math.round(nivel), n = Math.max(0, Math.min(H, m));
      seria.c.style.transform = 'translate3d(0,' + (n - H) + 'px,0)'; seria.d.style.transform = 'translate3d(0,' + (H - n) + 'px,0)';
      piscina.c.style.transform = 'translate3d(0,' + n + 'px,0)'; piscina.d.style.transform = 'translate3d(0,' + -n + 'px,0)';
      espuma.style.transform = 'translate3d(' + (-160 + 80 * Math.sin(t * .9)).toFixed(1) + 'px,' + (m - 12) + 'px,0)';
      chorro.style.transform = 'scaleY(' + Math.max(0, (nivel - boca + 6) / H).toFixed(4) + ')';
    } };
  }

  if (tapon) {
    if (raiz.classList.contains('seco')) rotula('pluma');
    setTimeout(function () { if (!ocupado && (!actual || actual.id === 'inicio')) muestraMensaje(); }, 900);
    tapon.addEventListener('click', function () {
      if (ocupado) return; ocupado = true;
      var A = window.Agua, r = tapon.getBoundingClientRect(), x = r.left + r.width * .46, y = r.top + r.height * .56, ya = !A || reduceMotion.matches || !A.prueba.estado().superficie;
      if (!raiz.classList.contains('seco')) {
        ++pedido; clearTimeout(reloj);
        if (actual) trae((actual.dataset.serio || actual.dataset.fotos || 'auditoria').split(',')[0]).catch(function () {});   // que ya este lista cuando baje el agua
        tapon.classList.add('fuera');
        var sale = function () { rotula('pluma'); tapon.classList.remove('fuera'); raiz.classList.remove('llega'); ocupado = false; muestraMensaje(); };
        if (ya) { cambia(true); if (A) A.vacia(x, y, {}); sale(); return; }
        setTimeout(function () {
          var els = [document.getElementById('header')].concat(actual ? Array.prototype.slice.call(actual.querySelectorAll('.gota,.suelto,.cifras,.puestos')) : [], [document.querySelector('.panel-dots')]), m = baldosas(els);
          raiz.classList.add('sorbiendo');
          A.vacia(x, y, { paso: function (s) { m.mueve(x, y, s); }, medio: function () { raiz.classList.remove('sorbiendo'); raiz.classList.add('llega'); cambia(true); }, fin: function () { m.quita(); sale(); } });
        }, 240);
      } else {
        var cierra = function () { rotula('tapon'); tapon.classList.remove('abierta'); ocupado = false; habla(); muestraMensaje(); };
        if (ya) { cambia(false); if (A) A.llena(x, y, {}); cierra(); return; }
        tapon.classList.add('abierta'); ++pedido; clearTimeout(reloj);
        // el montaje se reparte en dos ratos, mientras cae el chorro, para que no se note un tiron
        setTimeout(function () {
          var seria = calco('seco'); seria.c.style.transform = 'none';
          setTimeout(function () {
            raiz.classList.add('subiendo'); raiz.classList.remove('seco'); recuerda(''); mueveP();
            var m = marea(seria, calco('piscina')); m.mueve(innerHeight + 30, 0);
            A.llena(r.left + 18, y, { paso: m.mueve, fin: function () { raiz.classList.remove('subiendo'); m.quita(); cierra(); if (actual) fondo(actual); } });
          }, 120);
        }, 300);
      }
    });
  }

  // ---- Copiar el correo ----
  var copia = document.querySelector('[data-copia]'), aviso = document.getElementById('aviso');
  if (copia) (function () {
    var antes = copia.textContent, vuelve = 0;
    function listo() { copia.textContent = aviso.textContent = copia.dataset.ok; clearTimeout(vuelve); vuelve = setTimeout(function () { copia.textContent = antes; aviso.textContent = ''; }, 2200); }
    function correo() { location.href = 'mailto:' + copia.dataset.copia; }
    copia.addEventListener('click', function () { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(copia.dataset.copia).then(listo, correo); else correo(); });
  })();

  // ---------- Arranque ----------
  measure();
  // Si se entra con un #hash, alinear al panel correcto sin animación.
  if (window.location.hash) {
    var hashId = window.location.hash.slice(1);
    for (var j = 0; j < panels.length; j++) {
      if (panels[j].id === hashId) { target = j; goToIndex(j, 'auto'); break; }
    }
  }
})();
