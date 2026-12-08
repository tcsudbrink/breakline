/* Breakline UI translations (v165). Spanish first.
 *
 * How it works: the app is written in English. When the language is not English, this file translates what is on
 * screen: static labels, buttons, hints, legends, tooltips (aria-label, title, placeholder) and status toasts. It
 * watches the page for new text, so menus and toasts built later are translated as they appear.
 *   - STR: exact English text -> translation.
 *   - PAT: [regex, replacement] for text with numbers or names in it (toasts).
 *   - Legends like "Chlorophyll · Gap-free (Copernicus) (mg/m³)" are translated piece by piece around the " · ".
 * Pricing and free-trial wording is deliberately not translated (kept exactly as written in English).
 * Language: Settings > Language, else the phone's language (Spanish if it starts with "es"), else English.
 * Add a language: add a block to I18N below with the same keys; anything missing stays in English.
 */
(function () {
  const I18N = {
    es: {
      name: 'Español',
      STR: {
        // map and panels
        'Go': 'Ir', 'Ask': 'Preguntar', 'New': 'Nuevo', 'Off': 'Apagado', 'Feet': 'Pies', 'Trip': 'Viaje', 'Auto': 'Auto',
        'Loop': 'Animar', 'Next': 'Siguiente', 'Your': 'Tus', 'Save': 'Guardar', 'Wind': 'Viento', 'Temp': 'Temperatura',
        'Send': 'Enviar', 'Crew': 'Tripulación', 'Done': 'Listo', 'Back': 'Atrás', 'Undo': 'Deshacer', 'Both': 'Ambos',
        'From': 'Desde', 'Blend': 'Mezcla', 'Spots': 'Puntos', 'Close': 'Cerrar', 'Waves': 'Olas', 'Other': 'Otro',
        'Clear': 'Despejado', 'To go': 'Faltan', 'Steer': 'Rumbo', 'Email': 'Correo', 'Depth': 'Profundidad', 'Phone': 'Teléfono',
        'Leave': 'Salir', 'Color': 'Color', 'Terms': 'Términos', 'Fronts': 'Frentes', 'Inlets': 'Bocanas', 'Layers': 'Capas',
        'Oxygen': 'Oxígeno', 'Latest': 'Más reciente', '◀ Prev': '◀ Anterior', 'Synced': 'Sincronizado', 'Meters': 'Metros',
        'Hourly': 'Por hora', 'Bottom': 'Fondo', 'Next ▶': 'Siguiente ▶', 'min fm': 'brazas mín.', 'Routes': 'Rutas',
        'Outlook': 'Pronóstico', 'Max run': 'Distancia máx.', 'TD pair': 'Par de TD', 'Fathoms': 'Brazas', 'Forward': 'Adelante',
        'Clarity': 'Claridad', 'Privacy': 'Privacidad', 'Species': 'Especie', 'Weather': 'Clima', 'Account': 'Cuenta',
        'Sign in': 'Iniciar sesión', 'Plankton': 'Plancton', 'Max wind': 'Viento máx.', 'Sync now': 'Sincronizar ahora',
        'Settings': 'Ajustes', 'Jump to…': 'Ir a…', 'Feedback': 'Comentarios', 'Question': 'Pregunta', 'Analysis': 'Análisis',
        'Overlays': 'Capas extra', 'Password': 'Contraseña', 'Charts ▾': 'Cartas ▾', 'Max seas': 'Olas máx.', 'Tomorrow': 'Mañana',
        'Offset 1': 'Ajuste 1', 'Offset 2': 'Ajuste 2', 'Currents': 'Corrientes', 'Salinity': 'Salinidad', 'Sign out': 'Cerrar sesión',
        'Weedlines': 'Líneas de sargazo', 'Last name': 'Apellido', 'Clear all': 'Borrar todo', 'Temp from': 'Temperatura de',
        'Satellite': 'Satélite', 'Past days': 'Días anteriores', 'Temp deep': 'Temp. en profundidad', 'From home': 'Desde el puerto',
        'Altimetry': 'Altimetría', 'Try again': 'Reintentar', 'Loran TDs': 'TD Loran', 'Home port': 'Puerto base',
        'Right now': 'Ahora mismo', 'Run up to': 'Recorrer hasta', 'Best times': 'Mejores horas', 'Home inlet': 'Bocana base',
        'Export GPX': 'Exportar GPX', 'Lat / long': 'Lat / long', 'First name': 'Nombre', 'Find water': 'Buscar agua',
        '62+ (good)': '62+ (bueno)', 'Radar +6 h': 'Radar +6 h', 'In a range': 'En un rango', 'Water temp': 'Temperatura del agua',
        'Import GPX': 'Importar GPX', 'Radar loop': 'Radar animado', 'Home port…': 'Puerto base…', 'Photo from': 'Foto del',
        'On a break': 'Sobre un corte', 'Pick a date': 'Elige una fecha', 'Hourly temp': 'Temperatura por hora',
        '80+ (great)': '80+ (excelente)', 'Mixed layer': 'Capa de mezcla', 'Sensitivity': 'Sensibilidad', 'Print chart': 'Imprimir carta',
        'Save my day': 'Guardar mi día', 'Bottom temp': 'Temperatura de fondo', 'Make a crew': 'Crear tripulación',
        'Close spots': 'Cerrar puntos', 'Depth level': 'Profundidad', 'Chlorophyll': 'Clorofila', 'Depth units': 'Unidades de profundidad',
        'Use species': 'Usar especie', 'Saved views': 'Vistas guardadas', 'Track my day': 'Registrar mi día', 'Signed in as': 'Sesión iniciada como',
        'Feature idea': 'Idea', 'Close layers': 'Cerrar capas', 'Rips (shear)': 'Hileros (cizalla)', 'Share picture': 'Compartir imagen',
        'Ask Breakline': 'Pregunta a Breakline', 'Close outlook': 'Cerrar pronóstico', 'Where to fish': 'Dónde pescar',
        'Copy write-up': 'Copiar resumen', 'Current speed': 'Velocidad de corriente', 'Close Wrapped': 'Cerrar resumen',
        'Close settings': 'Cerrar ajustes', 'Start tracking': 'Empezar a registrar', 'Ocean analysis': 'Análisis del océano',
        'Privacy Policy': 'Política de privacidad', 'Save this view': 'Guardar esta vista', 'Monthly report': 'Informe mensual',
        'Chart products': 'Productos de carta', 'Use my catches': 'Usar mis capturas', '🔔 Save as alert': '🔔 Guardar como alerta',
        'Find your water': 'Encuentra tu agua', 'Stop navigating': 'Dejar de navegar', 'Close home port': 'Cerrar puerto base',
        'Go to Loran TDs': 'Ir a TD Loran', 'Quarterly report': 'Informe trimestral', 'Join with a code': 'Unirse con un código',
        'Away from breaks': 'Lejos de los cortes', 'Share my Wrapped': 'Compartir mi resumen', 'Log a catch here': 'Registrar una captura aquí',
        'Forgot password?': '¿Olvidaste tu contraseña?', 'Positions & grid': 'Posiciones y cuadrícula', 'Start a new chat': 'Nueva conversación',
        'Create an account': 'Crear una cuenta', 'Mixed layer depth': 'Profundidad de la capa de mezcla', 'Delete my account': 'Eliminar mi cuenta',
        'On a strong break': 'Sobre un corte fuerte', 'Breakline Wrapped': 'Resumen Breakline', 'Your water alerts': 'Tus alertas de agua',
        'Satellite (daily)': 'Satélite (diario)', 'Live buoys (NDBC)': 'Boyas en vivo (NDBC)', 'Search home ports': 'Buscar puertos base',
        'Temperature breaks': 'Cortes de temperatura', 'What is Breakline?': '¿Qué es Breakline?', 'Temp break (front)': 'Corte de temperatura (frente)',
        '☁ Clear-view alert': '☁ Alerta de cielo despejado', 'Your fish patterns': 'Tus patrones de pesca', 'Tap to pick a date': 'Toca para elegir fecha',
        'Nearest port to me': 'Puerto más cercano', "Something's broken": 'Algo no funciona', 'On a salinity edge': 'En un borde de salinidad',
        'Offshore, no signal': 'Mar adentro, sin señal', 'Right = more breaks': 'Derecha = más cortes', 'Move over the chart': 'Mueve el cursor sobre la carta',
        'Calibrate Loran TDs': 'Calibrar TD Loran', 'Chlorophyll (color)': 'Clorofila (color)', 'Manage subscription': 'Administrar suscripción',
        'Stop & review my day': 'Detener y revisar mi día', 'Isotherms (every 1°F)': 'Isotermas (cada 1°F)', 'Bottom relief shading': 'Relieve del fondo',
        'Download for offshore': 'Descargar para mar adentro', 'Find this water again': 'Encontrar esta agua otra vez', 'Add a catch on the map': 'Añadir una captura en el mapa',
        'Low end of color range': 'Inicio de la escala de color', 'Jump to a fishing zone': 'Ir a una zona de pesca', 'Loop the last 24 hours': 'Animar las últimas 24 horas',
        'High end of color range': 'Fin de la escala de color', 'Distance willing to run': 'Distancia que quieres recorrer',
        'RTOFS model (newest run)': 'Modelo RTOFS (última corrida)', 'Altimetry rings (eddies)': 'Anillos de altimetría (remolinos)',
        'Weather & fishing scores': 'Clima y puntuación de pesca', 'HYCOM model (newest run)': 'Modelo HYCOM (última corrida)',
        'Alerts & reports by email': 'Alertas e informes por correo', 'Search ports, towns, areas': 'Buscar puertos, pueblos, zonas',
        'Oil & gas platforms (Gulf)': 'Plataformas petroleras (Golfo)', 'Fuel burn, gallons per hour': 'Consumo, galones por hora',
        'Your email, so we can reply': 'Tu correo, para responderte', 'Tap the chart to drop points': 'Toca la carta para marcar puntos',
        "to save the water you're in.": 'para guardar el agua donde estás.', 'Your fish patterns & reports': 'Tus patrones e informes',
        'Good means a weather score of': 'Bueno significa una puntuación de clima de', 'Where should I fish tomorrow?': '¿Dónde debería pescar mañana?',
        'Weekly report (Sunday evening)': 'Informe semanal (domingo por la tarde)', 'Fathoms offshore, feet inshore': 'Brazas mar adentro, pies en la costa',
        'Offshore wind leases + turbines': 'Parques eólicos marinos + turbinas', 'Fit colors to what is on screen': 'Ajustar colores a lo que hay en pantalla',
        'Forecast radar 6 hours from now': 'Radar pronosticado dentro de 6 horas', 'Start the route at your home port': 'Empezar la ruta en tu puerto base',
        'Keep the screen on while tracking': 'Mantener la pantalla encendida al registrar', 'Navigate this route with your GPS': 'Navegar esta ruta con tu GPS',
        'Wrecks, fish havens, obstructions': 'Naufragios, arrecifes artificiales, obstrucciones', 'Location is blocked for this site': 'La ubicación está bloqueada para este sitio',
        'NOAA RTOFS ocean model, newest run': 'Modelo oceánico RTOFS de NOAA, última corrida', 'Animated currents (moving streaks)': 'Corrientes animadas',
        'Hide list (spots stay on the chart)': 'Ocultar lista (los puntos quedan en la carta)', 'Satellite photo (true color, clouds)': 'Foto satelital (color real, nubes)',
        'Share my boat position with this crew': 'Compartir la posición de mi barco con esta tripulación', 'Loading the inlet and the week ahead…': 'Cargando la bocana y la semana…',
        'Ask about the water, a spot or a trip…': 'Pregunta sobre el agua, un punto o un viaje…', 'How do the seas look tomorrow morning?': '¿Cómo estará el mar mañana temprano?',
        "My boat's limits (what counts as rough)": 'Límites de mi barco (qué cuenta como mar picado)', 'Tell me when a good weather day is coming': 'Avísame cuando venga un buen día',
        'HYCOM ocean model (Navy ESPC), newest run': 'Modelo oceánico HYCOM (Navy ESPC), última corrida', 'Tip: tap any spot on the chart and choose': 'Consejo: toca cualquier punto de la carta y elige',
        'Place names (canyons, banks, capes, towns)': 'Nombres (cañones, bancos, cabos, pueblos)', 'Hide write-up (outlines stay on the chart)': 'Ocultar resumen (los contornos quedan en la carta)',
        "Where's the nearest temp break to my inlet?": '¿Dónde está el corte de temperatura más cercano a mi bocana?',
        'Sign in to get alerts and reports by email.': 'Inicia sesión para recibir alertas e informes por correo.',
        'Protected areas that restrict fishing (NOAA)': 'Áreas protegidas con restricciones de pesca (NOAA)',
        'Switch home port when I move to another area': 'Cambiar el puerto base cuando me muevo a otra zona',
        'Drop-offs, zoomed in (orange = steep bottom)': 'Caídas, de cerca (naranja = fondo empinado)',
        'Depth lines (fathoms offshore, feet inshore)': 'Líneas de profundidad (brazas mar adentro, pies en la costa)',
        'Sign in to see your account and subscription.': 'Inicia sesión para ver tu cuenta y suscripción.',
        'Fishing spots, artificial reefs + inshore marks': 'Puntos de pesca, arrecifes artificiales + marcas costeras',
        'Tap the chart to read the water and save a spot.': 'Toca la carta para leer el agua y guardar un punto.',
        'For the depth lines, the readout and your spots.': 'Para las líneas de profundidad, la lectura y tus puntos.',
        'Settings: home inlet, lat/long or Loran, account': 'Ajustes: bocana base, lat/long o Loran, cuenta',
        'Every satellite pass for this area, as thumbnails': 'Cada pasada del satélite por esta zona, en miniaturas',
        "Daily report (evening: today's fishing + tomorrow)": 'Informe diario (tarde: la pesca de hoy + mañana)',
        'How to use Breakline: tutorials for every feature →': 'Cómo usar Breakline: tutoriales de cada función →',
        'Get an email when this water shows up inside your run': 'Recibe un correo cuando esta agua aparezca dentro de tu alcance',
        'Range and bearing in the readout are measured from here.': 'La distancia y el rumbo de la lectura se miden desde aquí.',
        'How spots, the readout and the chart grid show positions.': 'Cómo se muestran las posiciones en puntos, lectura y cuadrícula.',
        "I'm out here and the water doesn't look right. Which way?": 'Estoy en el agua y no se ve bien. ¿Hacia dónde voy?',
        'Satellite altimetry currents, plus HF radar near the coast': 'Corrientes por altimetría satelital, más radar HF cerca de la costa',
        'Set temp and depth from the species picked in Where to fish': 'Usar la temperatura y profundidad de la especie de Dónde pescar',
        "Set the ranges from the fish you've logged with Track my day": 'Usar los rangos de los peces que registraste con Registrar mi día',
        'Ask Breakline: questions about the water, answered from the charts': 'Pregunta a Breakline: preguntas sobre el agua, respondidas con las cartas',
        "Ask about the water and I'll answer from today's charts, then show you on the map.": 'Pregunta sobre el agua y te respondo con las cartas de hoy, y te lo muestro en el mapa.',
        "Answers come from Breakline's charts and can be wrong. Always check the NOAA marine forecast before you go.": 'Las respuestas salen de las cartas de Breakline y pueden fallar. Revisa siempre el pronóstico marino de NOAA antes de salir.',
        'Home port: range, bearing and the run limit are measured from here. Tap to search.': 'Puerto base: la distancia, el rumbo y el límite de recorrido se miden desde aquí. Toca para buscar.',
        'What would make Breakline better? For a bug: what were you doing and what happened?': '¿Qué mejoraría Breakline? Si es un error: ¿qué hacías y qué pasó?',
        'Suggest a feature, report something broken, or ask a question. It comes straight to us and we reply by email.': 'Sugiere una función, reporta un error o haz una pregunta. Nos llega directo y respondemos por correo.',
        'Inlet go / no-go, best times to cross, and a score for each fishing day': 'Bocana sí / no, mejores horas para cruzar y una puntuación para cada día de pesca',
        'Sign in to share spots and boat positions with the people you fish with.': 'Inicia sesión para compartir puntos y posiciones con quienes pescas.',
        // layer names, legends, readout
        'Water temperature': 'Temperatura del agua', 'Sea surface temperature': 'Temperatura superficial del mar', 'Gap-free': 'Sin huecos',
        'Daily': 'Diario', 'Hourly water temp': 'Temperatura del agua por hora', 'Salinity edge': 'Borde de salinidad', 'Eddies': 'Remolinos',
        'Sea level': 'Nivel del mar', 'Sea surface height': 'Altura del mar', 'Temp breaks': 'Cortes de temperatura', 'Color edges': 'Bordes de color',
        'Water clarity': 'Claridad del agua', 'Visibility': 'Visibilidad', 'Weather radar': 'Radar meteorológico', 'Map key': 'Leyenda del mapa',
        'Zoom in': 'Acercar', 'Zoom out': 'Alejar', 'Show my location': 'Mostrar mi ubicación', 'Plan a route or measure distance': 'Planear una ruta o medir distancia',
        'About this layer': 'Sobre esta capa', 'Loading…': 'Cargando…', 'no data': 'sin datos', 'Now': 'Ahora', 'Today': 'Hoy', 'Yesterday': 'Ayer',
        'Warm eddy': 'Remolino cálido', 'Cold eddy': 'Remolino frío', 'Depth lines': 'Líneas de profundidad', 'Place names': 'Nombres',
        // toasts
        'This device has no location service.': 'Este dispositivo no tiene servicio de ubicación.', 'Trying the data servers again…': 'Reintentando con los servidores de datos…',
        'The browser blocked copying.': 'El navegador bloqueó la copia.', 'Tap the chart where you caught it.': 'Toca la carta donde lo pescaste.',
        'Sign in to share spots with a crew.': 'Inicia sesión para compartir puntos con una tripulación.', 'Password updated.': 'Contraseña actualizada.',
        'Not enough saved hours here to play.': 'No hay suficientes horas guardadas aquí para animar.', 'No track to share yet.': 'Todavía no hay recorrido para compartir.',
        'No signal: showing your saved charts. Weather, tides and HF radar need a connection.': 'Sin señal: mostrando tus cartas guardadas. El clima, las mareas y el radar HF necesitan conexión.',
        'Make or join a crew first (Spots > Crew).': 'Primero crea o únete a una tripulación (Puntos > Tripulación).',
        'MOB needs a GPS fix: turn on your location and wait for the arrow.': 'Hombre al agua necesita GPS: activa tu ubicación y espera la flecha.',
        'Loading weedlines from NOAA AOML…': 'Cargando líneas de sargazo…', 'Loading overlays…': 'Cargando capas…', 'Go to Now first, then play.': 'Primero ve a Ahora y luego anima.',
        'Forecast radar is not answering right now.': 'El radar pronosticado no responde ahora.', 'Finding your location…': 'Buscando tu ubicación…',
        'Day saved. Your catches now help pick where to fish.': 'Día guardado. Tus capturas ahora ayudan a elegir dónde pescar.',
        'Working out where to fish for the next 12 hours…': 'Calculando dónde pescar en las próximas 12 horas…',
        'Clouds: GOES has had almost no clear view here in the last 24 hours. Use daily Temp.': 'Nubes: GOES casi no ha tenido vista despejada aquí en 24 horas. Usa la Temperatura diaria.',
        'No saved water readings at that spot yet (clouds or outside the saved areas).': 'Todavía no hay lecturas guardadas en ese punto (nubes o fuera de las zonas guardadas).',
      },
      PAT: [
        [/^Some data didn't load \((.+)\)\. (Showing the last good chart\. )?Tap here to try again\.$/, (m, a, b) => `Algunos datos no cargaron (${a}). ${b ? 'Mostrando la última carta buena. ' : ''}Toca aquí para reintentar.`],
        [/^Ranges and bearings are still from (.+)\. Tap here to measure from (.+) instead\.$/, (m, a, b) => `La distancia y el rumbo siguen midiéndose desde ${a}. Toca aquí para medir desde ${b}.`],
        [/^Ranges and bearings are now from (.+)\.$/, (m, a) => `La distancia y el rumbo ahora se miden desde ${a}.`],
        [/^Ranges and bearings stay from (.+)\.$/, (m, a) => `La distancia y el rumbo siguen desde ${a}.`],
        [/^Saved "(.+)" to your spots\.$/, (m, a) => `"${a}" guardado en tus puntos.`],
        [/^Saved route "(.+)" \(Spots > Routes\)\.$/, (m, a) => `Ruta "${a}" guardada (Puntos > Rutas).`],
        [/^Renamed to "(.+)"\.$/, (m, a) => `Renombrado a "${a}".`],
        [/^Deleted "(.+)"\. Tap here to undo\.$/, (m, a) => `"${a}" eliminado. Toca aquí para deshacer.`],
        [/^"(.+)" is back\.$/, (m, a) => `"${a}" volvió.`],
        [/^Logged: (.+)\.$/, (m, a) => `Registrado: ${a}.`],
        [/^Imported (\d+) spots?\.?$/, (m, n) => `${n} ${n === '1' ? 'punto importado' : 'puntos importados'}.`],
        [/^Loading (.+)…$/, (m, a) => `Cargando ${tr(a).toLowerCase()}…`],
        [/^(\d+)% clear this hour · rest filled from the last 24 h$/, (m, n) => `${n}% despejado esta hora · el resto se completó con las últimas 24 h`],
        [/^Working out where to fish for the next 12 hours… (\d+) of (\d+)$/, (m, a, b) => `Calculando dónde pescar en las próximas 12 horas… ${a} de ${b}`],
        [/^Updating picks for (.+)…$/, (m, a) => `Actualizando sugerencias para ${a}…`],
        [/^Best times · (.+)$/, (m, a) => `Mejores horas · ${a}`],
        [/^Home port: (.+)\. Tap to change\.$/, (m, a) => `Puerto base: ${a}. Toca para cambiar.`],
        [/^(\d+) nm @ (\d+)°T from (.+)$/, (m, a, b, c) => `${a} mn @ ${b}°V desde ${c}`],
      ],
    },
  };
  // never translated: pricing and free-trial copy stays exactly as written
  const KEEP = /\$\d|free trial|Free through|days free|a year|Subscribe|I already paid|Pro \+ AI/i;
  let LANG = 'en';
  try {
    const saved = localStorage.getItem('breakline.lang');
    LANG = saved && (saved === 'en' || I18N[saved]) ? saved : (/^es\b/i.test(navigator.language || '') ? 'es' : 'en');
  } catch (e) { /* private mode */ }
  const D = I18N[LANG];
  function tr(s) {
    if (!D || !s) return s;
    const k = s.trim(); if (!k || KEEP.test(k)) return s;
    let out = D.STR[k];
    if (out == null) for (const [re, fn] of D.PAT) { const m = k.match(re); if (m) { out = fn(...m); break; } }
    if (out == null && k.includes(' · ')) {               // legends: "Chlorophyll · Gap-free (Copernicus) (mg/m³)"
      const parts = k.split(' · ').map((p) => { const u = p.match(/^(.*?)((?: \([^)]*\))*)$/); const base = D.STR[u[1]]; return base != null ? base + u[2] : p; });
      const joined = parts.join(' · '); if (joined !== k) out = joined;
    }
    if (out == null) return s;
    return s.replace(k, out);                              // keep the surrounding whitespace
  }
  const ATTR = ['aria-label', 'title', 'placeholder'];
  const SKIP = 'script,style,textarea,#askLog,.ask-msg,.leaflet-tile-pane,[data-noi18n]';
  function walk(root) {
    if (!D || !root) return;
    if (root.nodeType === 3) { const p = root.parentElement; if (p && !p.closest(SKIP)) { const t = tr(root.nodeValue); if (t !== root.nodeValue) root.nodeValue = t; } return; }
    if (root.nodeType !== 1 || root.closest?.(SKIP)) return;
    for (const a of ATTR) { const v = root.getAttribute(a); if (v) { const t = tr(v); if (t !== v) root.setAttribute(a, t); } }
    const tw = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      if (n.nodeType === 1) {
        if (n.matches(SKIP)) continue;
        for (const a of ATTR) { const v = n.getAttribute(a); if (v) { const t = tr(v); if (t !== v) n.setAttribute(a, t); } }
      } else { const p = n.parentElement; if (p && !p.closest(SKIP)) { const t = tr(n.nodeValue); if (t !== n.nodeValue) n.nodeValue = t; } }
    }
  }
  function start() {
    document.documentElement.lang = LANG;
    if (!D) return;
    walk(document.body);
    new MutationObserver((ms) => {
      for (const m of ms) {
        if (m.type === 'characterData') walk(m.target);
        else if (m.type === 'attributes') walk(m.target);
        else for (const n of m.addedNodes) walk(n);
      }
    }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTR });
  }
  window.BL_I18N = {
    lang: LANG, t: tr,
    languages: [['en', 'English'], ...Object.entries(I18N).map(([k, v]) => [k, v.name])],
    set(l) { try { localStorage.setItem('breakline.lang', l); } catch (e) { /* private mode */ } location.reload(); },
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
