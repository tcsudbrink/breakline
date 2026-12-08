/* Breakline UI translations (v165 Spanish; v168 Portuguese for the Brazil testers).
 *
 * How it works: the app is written in English. When the language is not English, this file translates what is on
 * screen: static labels, buttons, hints, legends, tooltips (aria-label, title, placeholder) and status toasts. It
 * watches the page for new text, so menus and toasts built later are translated as they appear.
 *   - STR: exact English text -> translation.
 *   - PAT: [regex, replacement] for text with numbers or names in it (toasts).
 *   - Legends like "Chlorophyll · Gap-free (Copernicus) (mg/m³)" are translated piece by piece around the " · ".
 * Pricing and free-trial wording is deliberately not translated (kept exactly as written in English).
 * Language: Settings > Language, else the phone's language (Spanish for "es", Portuguese for "pt"), else English.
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
        "You're offline: showing the charts saved on this device.": 'Sin conexión: mostrando las cartas guardadas en este dispositivo.',
        "You're offline, and this chart isn't saved on this device. It loads when you have signal.": 'Sin conexión, y esta carta no está guardada en este dispositivo. Carga cuando tengas señal.',
        'Delete': 'Eliminar', 'Saved area:': 'Zona guardada:', 'Low data': 'Pocos datos', 'Saved charts deleted.': 'Cartas guardadas eliminadas.',
        'Delete the saved charts from this device?': '¿Eliminar las cartas guardadas de este dispositivo?',
        'Skip hourly frames and loops on cellular': 'Omitir cuadros por hora y animaciones con datos móviles',
        'Home area': 'Zona base', 'This map view': 'Esta vista del mapa', 'Save for': 'Guardar para',
        'Show the inlet go / no-go call': 'Mostrar el aviso de bocana sí / no',
        "A Go, Caution or No-go for crossing your home inlet, from the wind, seas and tide against your boat's limits. The Outlook's weather and fishing scores show either way.": 'Un Sí, Precaución o No para cruzar tu bocana base, según el viento, las olas y la marea frente a los límites de tu bote. Las puntuaciones de clima y pesca del Pronóstico se muestran de todos modos.',
        'weather': 'clima', '· fishing': '· pesca',
      },
      PAT: [
        [/^You're offline · showing charts saved (.+)$/, (m, a) => `Sin conexión · mostrando cartas guardadas el ${a}`],
        [/^You're offline · nothing saved for offline yet$/, () => 'Sin conexión · nada guardado todavía'],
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
        [/^Inlet: (Go|Caution|No-go) · Tomorrow$/, (m, a) => `Bocana: ${({ Go: 'Sí', Caution: 'Precaución', 'No-go': 'No' })[a]} · Mañana`],
        [/^Outlook(?:: tomorrow's weather scores (\d+)(?:, fishing scores (\d+))?)?\. Tap for the outlook\.$/, (m, a, b) => `Pronóstico${a ? `: clima de mañana ${a}${b ? `, pesca ${b}` : ''}` : ''}. Toca para ver el pronóstico.`],
        [/^(\d+) nm @ (\d+)°T from (.+)$/, (m, a, b, c) => `${a} mn @ ${b}°V desde ${c}`],
      ],
    },
    pt: {
      name: 'Português',
      STR: {
        // map and panels
        'Go': 'Ir', 'Ask': 'Perguntar', 'New': 'Novo', 'Off': 'Desligado', 'Feet': 'Pés', 'Trip': 'Viagem', 'Auto': 'Auto',
        'Loop': 'Animar', 'Next': 'Próximo', 'Your': 'Seus', 'Save': 'Salvar', 'Wind': 'Vento', 'Temp': 'Temperatura',
        'Send': 'Enviar', 'Crew': 'Tripulação', 'Done': 'Pronto', 'Back': 'Voltar', 'Undo': 'Desfazer', 'Both': 'Ambos',
        'From': 'De', 'Blend': 'Mistura', 'Spots': 'Pontos', 'Close': 'Fechar', 'Waves': 'Ondas', 'Other': 'Outro',
        'Clear': 'Limpo', 'To go': 'Faltam', 'Steer': 'Rumo', 'Email': 'E-mail', 'Depth': 'Profundidade', 'Phone': 'Telefone',
        'Leave': 'Sair', 'Color': 'Cor', 'Terms': 'Termos', 'Fronts': 'Frentes', 'Inlets': 'Barras', 'Layers': 'Camadas',
        'Oxygen': 'Oxigênio', 'Latest': 'Mais recente', '◀ Prev': '◀ Anterior', 'Synced': 'Sincronizado', 'Meters': 'Metros',
        'Hourly': 'Por hora', 'Bottom': 'Fundo', 'Next ▶': 'Próximo ▶', 'min fm': 'braças mín.', 'Routes': 'Rotas',
        'Outlook': 'Previsão', 'Max run': 'Distância máx.', 'TD pair': 'Par de TD', 'Fathoms': 'Braças', 'Forward': 'Avançar',
        'Clarity': 'Transparência', 'Privacy': 'Privacidade', 'Species': 'Espécie', 'Weather': 'Tempo', 'Account': 'Conta',
        'Sign in': 'Entrar', 'Plankton': 'Plâncton', 'Max wind': 'Vento máx.', 'Sync now': 'Sincronizar agora',
        'Settings': 'Ajustes', 'Jump to…': 'Ir para…', 'Feedback': 'Comentários', 'Question': 'Pergunta', 'Analysis': 'Análise',
        'Overlays': 'Camadas extras', 'Password': 'Senha', 'Charts ▾': 'Cartas ▾', 'Max seas': 'Mar máx.', 'Tomorrow': 'Amanhã',
        'Offset 1': 'Ajuste 1', 'Offset 2': 'Ajuste 2', 'Currents': 'Correntes', 'Salinity': 'Salinidade', 'Sign out': 'Sair da conta',
        'Weedlines': 'Linhas de sargaço', 'Last name': 'Sobrenome', 'Clear all': 'Apagar tudo', 'Temp from': 'Temperatura de',
        'Satellite': 'Satélite', 'Past days': 'Dias anteriores', 'Temp deep': 'Temp. em profundidade', 'From home': 'Desde a marina',
        'Altimetry': 'Altimetria', 'Try again': 'Tentar de novo', 'Loran TDs': 'TD Loran', 'Home port': 'Marina base',
        'Right now': 'Agora', 'Run up to': 'Navegar até', 'Best times': 'Melhores horários', 'Home inlet': 'Barra base',
        'Export GPX': 'Exportar GPX', 'Lat / long': 'Lat / long', 'First name': 'Nome', 'Find water': 'Achar água',
        '62+ (good)': '62+ (bom)', 'Radar +6 h': 'Radar +6 h', 'In a range': 'Numa faixa', 'Water temp': 'Temperatura da água',
        'Import GPX': 'Importar GPX', 'Radar loop': 'Radar animado', 'Home port…': 'Marina base…', 'Photo from': 'Foto de',
        'On a break': 'Numa quebra', 'Pick a date': 'Escolha uma data', 'Hourly temp': 'Temperatura por hora',
        '80+ (great)': '80+ (ótimo)', 'Mixed layer': 'Camada de mistura', 'Sensitivity': 'Sensibilidade', 'Print chart': 'Imprimir carta',
        'Save my day': 'Salvar meu dia', 'Bottom temp': 'Temperatura de fundo', 'Make a crew': 'Criar tripulação',
        'Close spots': 'Fechar pontos', 'Depth level': 'Profundidade', 'Chlorophyll': 'Clorofila', 'Depth units': 'Unidades de profundidade',
        'Use species': 'Usar espécie', 'Saved views': 'Vistas salvas', 'Track my day': 'Registrar meu dia', 'Signed in as': 'Conectado como',
        'Feature idea': 'Ideia', 'Close layers': 'Fechar camadas', 'Rips (shear)': 'Rasgos (cisalhamento)', 'Share picture': 'Compartilhar imagem',
        'Ask Breakline': 'Pergunte ao Breakline', 'Close outlook': 'Fechar previsão', 'Where to fish': 'Onde pescar',
        'Copy write-up': 'Copiar resumo', 'Current speed': 'Velocidade da corrente', 'Close Wrapped': 'Fechar resumo',
        'Close settings': 'Fechar ajustes', 'Start tracking': 'Começar a registrar', 'Ocean analysis': 'Análise do oceano',
        'Privacy Policy': 'Política de privacidade', 'Save this view': 'Salvar esta vista', 'Monthly report': 'Relatório mensal',
        'Chart products': 'Produtos da carta', 'Use my catches': 'Usar minhas capturas', '🔔 Save as alert': '🔔 Salvar como alerta',
        'Find your water': 'Ache sua água', 'Stop navigating': 'Parar de navegar', 'Close home port': 'Fechar marina base',
        'Go to Loran TDs': 'Ir para TD Loran', 'Quarterly report': 'Relatório trimestral', 'Join with a code': 'Entrar com um código',
        'Away from breaks': 'Longe das quebras', 'Share my Wrapped': 'Compartilhar meu resumo', 'Log a catch here': 'Registrar uma captura aqui',
        'Forgot password?': 'Esqueceu a senha?', 'Positions & grid': 'Posições e grade', 'Start a new chat': 'Nova conversa',
        'Create an account': 'Criar uma conta', 'Mixed layer depth': 'Profundidade da camada de mistura', 'Delete my account': 'Excluir minha conta',
        'On a strong break': 'Numa quebra forte', 'Breakline Wrapped': 'Resumo Breakline', 'Your water alerts': 'Seus alertas de água',
        'Satellite (daily)': 'Satélite (diário)', 'Live buoys (NDBC)': 'Boias ao vivo (NDBC)', 'Search home ports': 'Buscar marinas',
        'Temperature breaks': 'Quebras de temperatura', 'What is Breakline?': 'O que é o Breakline?', 'Temp break (front)': 'Quebra de temperatura (frente)',
        '☁ Clear-view alert': '☁ Alerta de céu limpo', 'Your fish patterns': 'Seus padrões de pesca', 'Tap to pick a date': 'Toque para escolher a data',
        'Nearest port to me': 'Marina mais próxima', "Something's broken": 'Algo não funciona', 'On a salinity edge': 'Numa borda de salinidade',
        'Offshore, no signal': 'Em alto-mar, sem sinal', 'Right = more breaks': 'Direita = mais quebras', 'Move over the chart': 'Passe o cursor sobre a carta',
        'Calibrate Loran TDs': 'Calibrar TD Loran', 'Chlorophyll (color)': 'Clorofila (cor)', 'Manage subscription': 'Gerenciar assinatura',
        'Stop & review my day': 'Parar e revisar meu dia', 'Isotherms (every 1°F)': 'Isotermas (a cada 1°F)', 'Bottom relief shading': 'Relevo do fundo',
        'Download for offshore': 'Baixar para alto-mar', 'Find this water again': 'Achar esta água de novo', 'Add a catch on the map': 'Adicionar uma captura no mapa',
        'Low end of color range': 'Início da escala de cor', 'Jump to a fishing zone': 'Ir para uma zona de pesca', 'Loop the last 24 hours': 'Animar as últimas 24 horas',
        'High end of color range': 'Fim da escala de cor', 'Distance willing to run': 'Distância que quer navegar',
        'RTOFS model (newest run)': 'Modelo RTOFS (rodada mais recente)', 'Altimetry rings (eddies)': 'Anéis de altimetria (vórtices)',
        'Weather & fishing scores': 'Tempo e nota de pesca', 'HYCOM model (newest run)': 'Modelo HYCOM (rodada mais recente)',
        'Alerts & reports by email': 'Alertas e relatórios por e-mail', 'Search ports, towns, areas': 'Buscar marinas, cidades, áreas',
        'Oil & gas platforms (Gulf)': 'Plataformas de petróleo (Golfo)', 'Fuel burn, gallons per hour': 'Consumo, galões por hora',
        'Your email, so we can reply': 'Seu e-mail, para respondermos', 'Tap the chart to drop points': 'Toque na carta para marcar pontos',
        "to save the water you're in.": 'para salvar a água onde você está.', 'Your fish patterns & reports': 'Seus padrões e relatórios',
        'Good means a weather score of': 'Bom significa uma nota de tempo de', 'Where should I fish tomorrow?': 'Onde devo pescar amanhã?',
        'Weekly report (Sunday evening)': 'Relatório semanal (domingo à noite)', 'Fathoms offshore, feet inshore': 'Braças em alto-mar, pés na costa',
        'Offshore wind leases + turbines': 'Parques eólicos marinhos + turbinas', 'Fit colors to what is on screen': 'Ajustar cores ao que está na tela',
        'Forecast radar 6 hours from now': 'Radar previsto daqui a 6 horas', 'Start the route at your home port': 'Começar a rota na sua marina base',
        'Keep the screen on while tracking': 'Manter a tela ligada ao registrar', 'Navigate this route with your GPS': 'Navegar esta rota com seu GPS',
        'Wrecks, fish havens, obstructions': 'Naufrágios, recifes artificiais, obstruções', 'Location is blocked for this site': 'A localização está bloqueada para este site',
        'NOAA RTOFS ocean model, newest run': 'Modelo oceânico RTOFS da NOAA, rodada mais recente', 'Animated currents (moving streaks)': 'Correntes animadas',
        'Hide list (spots stay on the chart)': 'Ocultar lista (os pontos ficam na carta)', 'Satellite photo (true color, clouds)': 'Foto de satélite (cor real, nuvens)',
        'Share my boat position with this crew': 'Compartilhar a posição do meu barco com esta tripulação', 'Loading the inlet and the week ahead…': 'Carregando a barra e a semana…',
        'Ask about the water, a spot or a trip…': 'Pergunte sobre a água, um ponto ou uma viagem…', 'How do the seas look tomorrow morning?': 'Como estará o mar amanhã cedo?',
        "My boat's limits (what counts as rough)": 'Limites do meu barco (o que conta como mar grosso)', 'Tell me when a good weather day is coming': 'Me avise quando vier um dia bom',
        'HYCOM ocean model (Navy ESPC), newest run': 'Modelo oceânico HYCOM (Navy ESPC), rodada mais recente', 'Tip: tap any spot on the chart and choose': 'Dica: toque em qualquer ponto da carta e escolha',
        'Place names (canyons, banks, capes, towns)': 'Nomes (cânions, bancos, cabos, cidades)', 'Hide write-up (outlines stay on the chart)': 'Ocultar resumo (os contornos ficam na carta)',
        "Where's the nearest temp break to my inlet?": 'Onde está a quebra de temperatura mais perto da minha barra?',
        'Sign in to get alerts and reports by email.': 'Entre para receber alertas e relatórios por e-mail.',
        'Protected areas that restrict fishing (NOAA)': 'Áreas protegidas com restrição de pesca (NOAA)',
        'Switch home port when I move to another area': 'Trocar a marina base quando eu for para outra área',
        'Drop-offs, zoomed in (orange = steep bottom)': 'Paredões, de perto (laranja = fundo íngreme)',
        'Depth lines (fathoms offshore, feet inshore)': 'Linhas de profundidade (braças em alto-mar, pés na costa)',
        'Sign in to see your account and subscription.': 'Entre para ver sua conta e assinatura.',
        'Fishing spots, artificial reefs + inshore marks': 'Pesqueiros, recifes artificiais + marcas costeiras',
        'Tap the chart to read the water and save a spot.': 'Toque na carta para ler a água e salvar um ponto.',
        'For the depth lines, the readout and your spots.': 'Para as linhas de profundidade, a leitura e seus pontos.',
        'Settings: home inlet, lat/long or Loran, account': 'Ajustes: barra base, lat/long ou Loran, conta',
        'Every satellite pass for this area, as thumbnails': 'Cada passagem do satélite nesta área, em miniaturas',
        "Daily report (evening: today's fishing + tomorrow)": 'Relatório diário (noite: a pesca de hoje + amanhã)',
        'How to use Breakline: tutorials for every feature →': 'Como usar o Breakline: tutoriais de cada função →',
        'Get an email when this water shows up inside your run': 'Receba um e-mail quando esta água aparecer no seu alcance',
        'Range and bearing in the readout are measured from here.': 'A distância e o rumo da leitura são medidos daqui.',
        'How spots, the readout and the chart grid show positions.': 'Como pontos, leitura e grade mostram as posições.',
        "I'm out here and the water doesn't look right. Which way?": 'Estou na água e ela não está boa. Para onde vou?',
        'Satellite altimetry currents, plus HF radar near the coast': 'Correntes por altimetria de satélite, mais radar HF perto da costa',
        'Set temp and depth from the species picked in Where to fish': 'Usar temperatura e profundidade da espécie de Onde pescar',
        "Set the ranges from the fish you've logged with Track my day": 'Usar as faixas dos peixes que você registrou em Registrar meu dia',
        'Ask Breakline: questions about the water, answered from the charts': 'Pergunte ao Breakline: perguntas sobre a água, respondidas com as cartas',
        "Ask about the water and I'll answer from today's charts, then show you on the map.": 'Pergunte sobre a água e eu respondo com as cartas de hoje, e mostro no mapa.',
        "Answers come from Breakline's charts and can be wrong. Always check the NOAA marine forecast before you go.": 'As respostas vêm das cartas do Breakline e podem errar. Confira sempre a previsão marítima antes de sair.',
        'Home port: range, bearing and the run limit are measured from here. Tap to search.': 'Marina base: distância, rumo e limite de navegação são medidos daqui. Toque para buscar.',
        'What would make Breakline better? For a bug: what were you doing and what happened?': 'O que deixaria o Breakline melhor? Se for um erro: o que você fazia e o que aconteceu?',
        'Suggest a feature, report something broken, or ask a question. It comes straight to us and we reply by email.': 'Sugira uma função, relate um erro ou faça uma pergunta. Chega direto para nós e respondemos por e-mail.',
        'Inlet go / no-go, best times to cross, and a score for each fishing day': 'Barra sim / não, melhores horários para cruzar e uma nota para cada dia de pesca',
        'Sign in to share spots and boat positions with the people you fish with.': 'Entre para compartilhar pontos e posições com quem pesca com você.',
        // layer names, legends, readout
        'Water temperature': 'Temperatura da água', 'Sea surface temperature': 'Temperatura da superfície do mar', 'Gap-free': 'Sem falhas',
        'Daily': 'Diário', 'Hourly water temp': 'Temperatura da água por hora', 'Salinity edge': 'Borda de salinidade', 'Eddies': 'Vórtices',
        'Sea level': 'Nível do mar', 'Sea surface height': 'Altura do mar', 'Temp breaks': 'Quebras de temperatura', 'Color edges': 'Bordas de cor',
        'Water clarity': 'Transparência da água', 'Visibility': 'Visibilidade', 'Weather radar': 'Radar meteorológico', 'Map key': 'Legenda do mapa',
        'Zoom in': 'Aproximar', 'Zoom out': 'Afastar', 'Show my location': 'Mostrar minha localização', 'Plan a route or measure distance': 'Planejar uma rota ou medir distância',
        'About this layer': 'Sobre esta camada', 'Loading…': 'Carregando…', 'no data': 'sem dados', 'Now': 'Agora', 'Today': 'Hoje', 'Yesterday': 'Ontem',
        'Warm eddy': 'Vórtice quente', 'Cold eddy': 'Vórtice frio', 'Depth lines': 'Linhas de profundidade', 'Place names': 'Nomes',
        // toasts
        'This device has no location service.': 'Este aparelho não tem serviço de localização.', 'Trying the data servers again…': 'Tentando os servidores de dados de novo…',
        'The browser blocked copying.': 'O navegador bloqueou a cópia.', 'Tap the chart where you caught it.': 'Toque na carta onde você pegou.',
        'Sign in to share spots with a crew.': 'Entre para compartilhar pontos com uma tripulação.', 'Password updated.': 'Senha atualizada.',
        'Not enough saved hours here to play.': 'Não há horas salvas suficientes aqui para animar.', 'No track to share yet.': 'Ainda não há trajeto para compartilhar.',
        'No signal: showing your saved charts. Weather, tides and HF radar need a connection.': 'Sem sinal: mostrando suas cartas salvas. Tempo, marés e radar HF precisam de conexão.',
        'Make or join a crew first (Spots > Crew).': 'Primeiro crie ou entre numa tripulação (Pontos > Tripulação).',
        'MOB needs a GPS fix: turn on your location and wait for the arrow.': 'Homem ao mar precisa de GPS: ligue a localização e espere a seta.',
        'Loading weedlines from NOAA AOML…': 'Carregando linhas de sargaço…', 'Loading overlays…': 'Carregando camadas…', 'Go to Now first, then play.': 'Vá para Agora primeiro e depois anime.',
        'Forecast radar is not answering right now.': 'O radar previsto não está respondendo agora.', 'Finding your location…': 'Buscando sua localização…',
        'Day saved. Your catches now help pick where to fish.': 'Dia salvo. Suas capturas agora ajudam a escolher onde pescar.',
        'Working out where to fish for the next 12 hours…': 'Calculando onde pescar nas próximas 12 horas…',
        'Clouds: GOES has had almost no clear view here in the last 24 hours. Use daily Temp.': 'Nuvens: o GOES quase não teve vista limpa aqui em 24 horas. Use a Temperatura diária.',
        'No saved water readings at that spot yet (clouds or outside the saved areas).': 'Ainda não há leituras salvas nesse ponto (nuvens ou fora das áreas salvas).',
        "You're offline: showing the charts saved on this device.": 'Você está offline: mostrando as cartas salvas neste aparelho.',
        "You're offline, and this chart isn't saved on this device. It loads when you have signal.": 'Você está offline e esta carta não está salva neste aparelho. Ela carrega quando houver sinal.',
        'Delete': 'Excluir', 'Saved area:': 'Área salva:', 'Low data': 'Poucos dados', 'Saved charts deleted.': 'Cartas salvas excluídas.',
        'Delete the saved charts from this device?': 'Excluir as cartas salvas deste aparelho?',
        'Skip hourly frames and loops on cellular': 'Pular quadros por hora e animações no celular',
        'Home area': 'Área base', 'This map view': 'Esta vista do mapa', 'Save for': 'Salvar para',
        'Show the inlet go / no-go call': 'Mostrar o aviso de barra sim / não',
        "A Go, Caution or No-go for crossing your home inlet, from the wind, seas and tide against your boat's limits. The Outlook's weather and fishing scores show either way.": 'Um Sim, Cuidado ou Não para cruzar sua barra base, pelo vento, mar e maré comparados aos limites do seu barco. As notas de tempo e pesca da Previsão aparecem de qualquer jeito.',
        'weather': 'tempo', '· fishing': '· pesca',
      },
      PAT: [
        [/^Some data didn't load \((.+)\)\. (Showing the last good chart\. )?Tap here to try again\.$/, (m, a, b) => `Alguns dados não carregaram (${a}). ${b ? 'Mostrando a última carta boa. ' : ''}Toque aqui para tentar de novo.`],
        [/^Ranges and bearings are still from (.+)\. Tap here to measure from (.+) instead\.$/, (m, a, b) => `A distância e o rumo ainda são medidos de ${a}. Toque aqui para medir de ${b}.`],
        [/^Ranges and bearings are now from (.+)\.$/, (m, a) => `A distância e o rumo agora são medidos de ${a}.`],
        [/^Ranges and bearings stay from (.+)\.$/, (m, a) => `A distância e o rumo continuam de ${a}.`],
        [/^Saved "(.+)" to your spots\.$/, (m, a) => `"${a}" salvo nos seus pontos.`],
        [/^Saved route "(.+)" \(Spots > Routes\)\.$/, (m, a) => `Rota "${a}" salva (Pontos > Rotas).`],
        [/^Renamed to "(.+)"\.$/, (m, a) => `Renomeado para "${a}".`],
        [/^Deleted "(.+)"\. Tap here to undo\.$/, (m, a) => `"${a}" excluído. Toque aqui para desfazer.`],
        [/^"(.+)" is back\.$/, (m, a) => `"${a}" voltou.`],
        [/^Logged: (.+)\.$/, (m, a) => `Registrado: ${a}.`],
        [/^Imported (\d+) spots?\.?$/, (m, n) => `${n} ${n === '1' ? 'ponto importado' : 'pontos importados'}.`],
        [/^Loading (.+)…$/, (m, a) => `Carregando ${tr(a).toLowerCase()}…`],
        [/^(\d+)% clear this hour · rest filled from the last 24 h$/, (m, n) => `${n}% limpo nesta hora · o resto foi completado com as últimas 24 h`],
        [/^Working out where to fish for the next 12 hours… (\d+) of (\d+)$/, (m, a, b) => `Calculando onde pescar nas próximas 12 horas… ${a} de ${b}`],
        [/^Updating picks for (.+)…$/, (m, a) => `Atualizando sugestões para ${a}…`],
        [/^Best times · (.+)$/, (m, a) => `Melhores horários · ${a}`],
        [/^Home port: (.+)\. Tap to change\.$/, (m, a) => `Marina base: ${a}. Toque para mudar.`],
        [/^Inlet: (Go|Caution|No-go) · Tomorrow$/, (m, a) => `Barra: ${({ Go: 'Sim', Caution: 'Cuidado', 'No-go': 'Não' })[a]} · Amanhã`],
        [/^Outlook(?:: tomorrow's weather scores (\d+)(?:, fishing scores (\d+))?)?\. Tap for the outlook\.$/, (m, a, b) => `Previsão${a ? `: tempo de amanhã ${a}${b ? `, pesca ${b}` : ''}` : ''}. Toque para ver a previsão.`],
        [/^(\d+) nm @ (\d+)°T from (.+)$/, (m, a, b, c) => `${a} mn @ ${b}°V de ${c}`],
        [/^You're offline · showing charts saved (.+)$/, (m, a) => `Você está offline · mostrando cartas salvas em ${a}`],
        [/^You're offline · nothing saved for offline yet$/, () => 'Você está offline · nada salvo para offline ainda'],
      ],
    },
  };
  // never translated: pricing and free-trial copy stays exactly as written
  const KEEP = /\$\d|free trial|Free through|days free|a year|Subscribe|I already paid|Pro \+ AI/i;
  let LANG = 'en';
  try {
    const saved = localStorage.getItem('breakline.lang');
    LANG = saved && (saved === 'en' || I18N[saved]) ? saved : (/^es\b/i.test(navigator.language || '') ? 'es' : /^pt\b/i.test(navigator.language || '') ? 'pt' : 'en');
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
