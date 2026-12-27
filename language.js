// Translation is opt-in. Only application-owned strings and explicit UI
// controls are eligible. Planner values, form submissions and IDs stay intact.
(() => {
  'use strict';
  const names = Object.freeze({ en: 'English', es: 'Español', hi: 'हिन्दी' });
  const locales = Object.freeze({ en: 'en-US', es: 'es-ES', hi: 'hi-IN' });
  const key = 'dayfold.language';
  const catalog = new Map();
  // English lookup key | Spanish | Hindi
  for (const line of `
Today|Hoy|आज
Inbox|Bandeja de entrada|इनबॉक्स
Upcoming|Próximas|आगामी
Anytime|En cualquier momento|कभी भी
Someday|Algún día|किसी दिन
Logbook|Registro|पूरा किए गए काम
Trash|Papelera|कूड़ेदान
Calendar|Calendario|कैलेंडर
Plan my day|Planificar mi día|मेरे दिन की योजना
Board|Tablero|बोर्ड
Priority matrix|Matriz de prioridades|प्राथमिकता मैट्रिक्स
Focus|Concentración|एकाग्रता
Habits|Hábitos|आदतें
Goals|Objetivos|लक्ष्य
Insights|Estadísticas|आँकड़े
Templates|Plantillas|टेम्पलेट
Smart lists|Listas inteligentes|स्मार्ट सूचियाँ
Workspace|Espacio de trabajo|कार्यस्थल
Projects|Proyectos|प्रोजेक्ट
Tags|Etiquetas|टैग
Lists|Listas|सूचियाँ
Tasks|Tareas|काम
Daytime|Durante el día|दिन में
This Evening|Esta noche|आज शाम
This evening|Esta noche|आज शाम
Evening|Por la noche|शाम
Tomorrow|Mañana|कल
Yesterday|Ayer|बीता कल
Completed|Completadas|पूरे हुए
{done} of {total} completed|{done} de {total} completadas|{total} में से {done} पूरे
{n} task|{n} tarea|{n} काम
{n} tasks|{n} tareas|{n} काम
All clear for today|Todo listo por hoy|आज के सभी काम पूरे हुए
Your inbox is empty|Tu bandeja está vacía|आपका इनबॉक्स खाली है
No completed tasks yet|Aún no has completado tareas|अभी कोई काम पूरा नहीं हुआ
Trash is empty|La papelera está vacía|कूड़ेदान खाली है
Nothing scheduled ahead|No hay tareas programadas|आगे का कोई काम तय नहीं है
No ideas saved for later|No hay ideas para más tarde|बाद के लिए कोई विचार नहीं सहेजा है
No tasks match this tag|No hay tareas con esta etiqueta|इस टैग के साथ कोई काम नहीं मिला
No tasks here yet|Aquí no hay tareas todavía|यहाँ अभी कोई काम नहीं है
Search|Buscar|खोजें
Search tasks|Buscar tareas|काम खोजें
Search tasks and projects|Buscar tareas y proyectos|काम और प्रोजेक्ट खोजें
Tasks, notes, projects or tags…|Tareas, notas, proyectos o etiquetas…|काम, नोट्स, प्रोजेक्ट या टैग…
No matching tasks or projects.|No se encontraron tareas ni proyectos.|कोई काम या प्रोजेक्ट नहीं मिला।
Show more results|Mostrar más resultados|और नतीजे दिखाएँ
New task|Nueva tarea|नया काम
New task (N)|Nueva tarea (N)|नया काम (N)
Quick capture|Captura rápida|जल्दी जोड़ें
Quick capture (Q)|Captura rápida (Q)|जल्दी जोड़ें (Q)
Command palette|Paleta de comandos|कमांड सूची
Commands (Ctrl Shift K)|Comandos (Ctrl Mayús K)|कमांड (Ctrl Shift K)
Find a command|Buscar un comando|कमांड खोजें
Type a command or view…|Escribe un comando o una vista…|कमांड या दृश्य लिखें…
No matching command.|No se encontró el comando.|कोई कमांड नहीं मिली।
New project|Nuevo proyecto|नया प्रोजेक्ट
Edit project|Editar proyecto|प्रोजेक्ट बदलें
Delete project|Eliminar proyecto|प्रोजेक्ट हटाएँ
Create project|Crear proyecto|प्रोजेक्ट बनाएँ
Project name|Nombre del proyecto|प्रोजेक्ट का नाम
Color|Color|रंग
Purple|Morado|बैंगनी
Green|Verde|हरा
Orange|Naranja|नारंगी
Pink|Rosa|गुलाबी
Blue|Azul|नीला
Red|Rojo|लाल
Cyan|Cian|आसमानी
Gray|Gris|स्लेटी
Settings|Ajustes|सेटिंग्स
Keyboard shortcuts|Atajos de teclado|कीबोर्ड शॉर्टकट
Open sidebar|Abrir barra lateral|साइडबार खोलें
Close sidebar|Cerrar barra lateral|साइडबार बंद करें
Toggle sidebar|Mostrar u ocultar barra lateral|साइडबार दिखाएँ या छिपाएँ
View|Vista|दृश्य
View options|Opciones de vista|दृश्य के विकल्प
More options|Más opciones|और विकल्प
Sort by|Ordenar por|क्रम चुनें
Manual order|Orden manual|अपना क्रम
Task name|Nombre de tarea|काम का नाम
Smart priority|Prioridad inteligente|स्मार्ट प्राथमिकता
Save a smart list|Guardar lista inteligente|स्मार्ट सूची सहेजें
Filter by tag|Filtrar por etiqueta|टैग से छाँटें
All tags|Todas las etiquetas|सभी टैग
Clear filter|Quitar filtro|फ़िल्टर हटाएँ
New smart list|Nueva lista inteligente|नई स्मार्ट सूची
Edit smart list|Editar lista inteligente|स्मार्ट सूची बदलें
Delete smart list|Eliminar lista inteligente|स्मार्ट सूची हटाएँ
Save list|Guardar lista|सूची सहेजें
List name|Nombre de la lista|सूची का नाम
Search task, notes or tags|Buscar tareas, notas o etiquetas|काम, नोट्स या टैग खोजें
Tag|Etiqueta|टैग
Any tag|Cualquier etiqueta|कोई भी टैग
Any project|Cualquier proyecto|कोई भी प्रोजेक्ट
Any|Cualquiera|कोई भी
Stage|Etapa|चरण
Availability|Disponibilidad|उपलब्धता
All open tasks|Todas las tareas abiertas|सभी अधूरे काम
Today and overdue|Para hoy y vencidas|आज और लंबित काम
Next seven days|Próximos siete días|अगले सात दिन
Overdue|Vencidas|समय बीत गया
Unscheduled|Sin fecha|बिना तारीख
No open prerequisites|Sin requisitos pendientes|कोई पूर्व शर्त बाकी नहीं
Save as template|Guardar como plantilla|टेम्पलेट सहेजें
Select tasks|Seleccionar tareas|काम चुनें
Select all|Seleccionar todo|सभी चुनें
Clear selection|Borrar selección|चयन हटाएँ
Exit selection|Salir de la selección|चयन बंद करें
Edit|Editar|बदलें
Expand all lists|Expandir todas las listas|सभी सूचियाँ खोलें
Undo|Deshacer|पूर्ववत करें
Redo|Rehacer|फिर से करें
Settings & backups|Ajustes y copias de seguridad|सेटिंग्स और बैकअप
Settings and backups|Ajustes y copias de seguridad|सेटिंग्स और बैकअप
Edit task|Editar tarea|काम बदलें
Add task|Añadir tarea|काम जोड़ें
Save task|Guardar tarea|काम सहेजें
Save changes|Guardar cambios|बदलाव सहेजें
Cancel|Cancelar|रद्द करें
Close|Cerrar|बंद करें
Open|Abrir|खोलें
Save|Guardar|सहेजें
Apply|Aplicar|लागू करें
Review|Revisar|जाँचें
Done|Hecho|पूरा हुआ
Task title|Título de la tarea|काम का शीर्षक
What needs doing?|¿Qué hay que hacer?|क्या करना है?
Add notes…|Añade notas…|नोट्स जोड़ें…
Notes|Notas|नोट्स
Preview Markdown|Vista previa de Markdown|Markdown पूर्वावलोकन
Edit notes|Editar notas|नोट्स बदलें
Attach file|Adjuntar archivo|फ़ाइल जोड़ें
Add checklist item|Añadir elemento a la lista|सूची में आइटम जोड़ें
Checklist item|Elemento de la lista|सूची में आइटम
Checklist item completed|Elemento completado|आइटम पूरा हुआ
List item|Elemento|आइटम
Remove item|Quitar elemento|आइटम हटाएँ
When|Cuándo|कब
Choose date…|Elegir fecha…|तारीख चुनें…
Date|Fecha|तारीख
Project|Proyecto|प्रोजेक्ट
No project|Sin proyecto|कोई प्रोजेक्ट नहीं
Deadline|Fecha límite|अंतिम तारीख
Time|Hora|समय
Repeat|Repetir|दोहराएँ
Never|Nunca|कभी नहीं
Daily|Cada día|रोज़
Weekdays|De lunes a viernes|सोमवार से शुक्रवार
Weekly|Cada semana|हर हफ़्ते
Monthly|Cada mes|हर महीने
Yearly|Cada año|हर साल
Work, errands|Trabajo, recados|काम, खरीदारी
Reminder|Recordatorio|रिमाइंडर
Off|Desactivado|बंद
At task time|A la hora de la tarea|काम के समय
{n} min before|{n} min antes|{n} मिनट पहले
1 hour before|1 hora antes|1 घंटा पहले
2 hours before|2 horas antes|2 घंटे पहले
1 day before|1 día antes|1 दिन पहले
Set a date and time to enable reminders.|Elige fecha y hora para activar los recordatorios.|रिमाइंडर के लिए तारीख और समय चुनें।
Open Dayfold for alerts. More options in Settings.|Abre Dayfold para recibir avisos. Más opciones en Ajustes.|सूचनाओं के लिए Dayfold खोलें। अन्य विकल्प सेटिंग्स में हैं।
Priority, time & prerequisites|Prioridad, tiempo y requisitos|प्राथमिकता, समय और पूर्व शर्तें
Priority|Prioridad|प्राथमिकता
Automatic|Automática|अपने आप
High|Alta|उच्च
Normal|Normal|सामान्य
Low|Baja|कम
Board stage|Etapa del tablero|बोर्ड का चरण
To do|Pendiente|करना है
In progress|En curso|जारी है
Doing|En curso|जारी है
Waiting|En espera|इंतज़ार में
Estimate (min)|Estimación (min)|अनुमान (मिनट)
Tracked (min)|Tiempo registrado (min)|दर्ज समय (मिनट)
Complete these tasks first|Completa estas tareas primero|पहले ये काम पूरे करें
Find a prerequisite|Buscar requisito|पहले का काम खोजें
Find another task…|Buscar otra tarea…|दूसरा काम खोजें…
Blocked|Bloqueada|रुका हुआ
High priority|Prioridad alta|उच्च प्राथमिकता
Reminder set|Recordatorio activado|रिमाइंडर चालू है
Privacy & history|Privacidad e historial|निजता और इतिहास
Today widget|Widget de hoy|आज का विजेट
Sync status|Estado de la sincronización|सिंक की स्थिति
End-to-end encryption|Cifrado de extremo a extremo|एंड-टू-एंड एन्क्रिप्शन
Automatic backups|Copias automáticas|स्वचालित बैकअप
Diagnostics|Diagnóstico|जाँच
Version history|Historial de versiones|संस्करण इतिहास
View report|Ver informe|रिपोर्ट देखें
Export JSON|Exportar JSON|JSON निर्यात करें
Passphrase|Frase de contraseña|पासफ़्रेज़
Confirm passphrase|Confirmar frase de contraseña|पासफ़्रेज़ की पुष्टि करें
Unlock sync|Desbloquear sincronización|सिंक अनलॉक करें
No unscheduled tasks|No hay tareas sin fecha|बिना तारीख के काम नहीं हैं
Start time|Hora de inicio|शुरुआत का समय
Duration in minutes|Duración en minutos|अवधि मिनटों में
Calendar range|Intervalo del calendario|कैलेंडर की अवधि
View {date}|Ver {date}|{date} देखें
Edit habit|Editar hábito|आदत बदलें
Add habit|Añadir hábito|आदत जोड़ें
Habit name|Nombre del hábito|आदत का नाम
Goal name|Nombre del objetivo|लक्ष्य का नाम
Edit goal|Editar objetivo|लक्ष्य बदलें
Add goal|Añadir objetivo|लक्ष्य जोड़ें
Target date|Fecha objetivo|तय तारीख
Milestones|Hitos|पड़ाव
Optional|Opcional|वैकल्पिक
One per line|Uno por línea|हर पंक्ति में एक
One new step per line|Un paso nuevo por línea|हर पंक्ति में एक नया चरण
Add a first step|Añade el primer paso|पहला चरण जोड़ें
Add to checklist|Añadir a la lista|सूची में जोड़ें
Review and edit these suggestions. Existing checklist items will stay.|Revisa y modifica estas sugerencias. Se conservarán los elementos actuales.|सुझाव जाँचें और बदलें। सूची के मौजूदा आइटम बने रहेंगे।
Delete|Eliminar|हटाएँ
Shared projects|Proyectos compartidos|साझा प्रोजेक्ट
New shared project|Nuevo proyecto compartido|नया साझा प्रोजेक्ट
New shared task|Nueva tarea compartida|नया साझा काम
Edit shared task|Editar tarea compartida|साझा काम बदलें
Connections|Conexiones|कनेक्शन
Calendars|Calendarios|कैलेंडर
Editors|Editores|संपादक
Linked tasks|Tareas vinculadas|जुड़े काम
Refresh|Actualizar|रीफ़्रेश करें
Rename|Cambiar nombre|नाम बदलें
Invite an editor|Invitar a un editor|संपादक आमंत्रित करें
Invite|Invitar|आमंत्रित करें
Export|Exportar|निर्यात करें
Download|Descargar|डाउनलोड करें
Remove|Quitar|हटाएँ
Do first|Hacer primero|पहले करें
Schedule|Programar|समय तय करें
Delegate|Delegar|सौंपें
Defer|Aplazar|टालें
Focus on task|Concentrarse en la tarea|काम पर ध्यान दें
Break into steps|Dividir en pasos|चरणों में बाँटें
Move up|Subir|ऊपर ले जाएँ
Move down|Bajar|नीचे ले जाएँ
Duplicate|Duplicar|कॉपी बनाएँ
Move to trash|Mover a la papelera|कूड़ेदान में भेजें
Empty trash|Vaciar papelera|कूड़ेदान खाली करें
Restore|Restaurar|वापस लाएँ
Restore task|Restaurar tarea|काम वापस लाएँ
Delete forever|Eliminar para siempre|हमेशा के लिए हटाएँ
Actions for {title}|Acciones para {title}|{title} के विकल्प
Add task to {title}|Añadir tarea a {title}|{title} में काम जोड़ें
Restore {title}|Restaurar {title}|{title} वापस लाएँ
Task added|Tarea añadida|काम जोड़ा गया
Task completed|Tarea completada|काम पूरा हुआ
Task captured|Tarea añadida|काम जोड़ा गया
Task reopened|Tarea reabierta|काम फिर से खोला गया
Task moved to trash|Tarea enviada a la papelera|काम कूड़ेदान में भेजा गया
Task restored|Tarea restaurada|काम वापस लाया गया
Task duplicated|Tarea duplicada|काम की कॉपी बनाई गई
Task rescheduled|Tarea reprogramada|काम का समय बदला गया
Changes saved|Cambios guardados|बदलाव सहेजे गए
Change undone|Cambio deshecho|बदलाव पूर्ववत हुआ
Change restored|Cambio restaurado|बदलाव फिर से लागू हुआ
Discard your unsaved changes?|¿Descartar los cambios sin guardar?|बिना सहेजे बदलाव हटा दें?
Language on this device|Idioma en este dispositivo|इस डिवाइस की भाषा
Appearance & sidebar|Aspecto y barra lateral|रूप और साइडबार
Customize|Personalizar|अपने अनुसार बदलें
Customize Dayfold|Personalizar Dayfold|Dayfold बदलें
Commands|Comandos|कमांड
Appearance|Aspecto|रूप
Accent|Color de acento|मुख्य रंग
Use system setting|Usar ajustes del sistema|सिस्टम की सेटिंग
Light|Claro|हल्का
Dark|Oscuro|गहरा
Ocean blue|Azul océano|समुद्री नीला
Iris purple|Morado iris|बैंगनी
Evergreen|Verde bosque|गहरा हरा
Wild rose|Rosa silvestre|गुलाबी
Terracotta|Terracota|गेरुआ
Show in sidebar|Mostrar en la barra lateral|साइडबार में दिखाएँ
You can still open hidden views from the command palette.|Puedes abrir las vistas ocultas desde la paleta de comandos.|छिपे हुए दृश्य कमांड सूची से खोल सकते हैं।
Free plan|Plan gratuito|मुफ़्त प्लान
View Premium|Ver Premium|प्रीमियम देखें
Plan on this device for free. Premium adds cloud sync and background alerts.|Planifica gratis en este dispositivo. Premium incluye sincronización y avisos en segundo plano.|इस डिवाइस पर मुफ़्त योजना बनाएँ। प्रीमियम में क्लाउड सिंक और बैकग्राउंड सूचनाएँ हैं।
Reminders|Recordatorios|रिमाइंडर
Allow notifications|Permitir notificaciones|सूचनाओं की अनुमति दें
Connected services|Servicios conectados|जुड़ी सेवाएँ
Calendars & sharing|Calendarios y uso compartido|कैलेंडर और साझाकरण
Membership|Suscripción|सदस्यता
Backups|Copias de seguridad|बैकअप
Export backup|Exportar copia|बैकअप निर्यात करें
Import backup|Importar copia|बैकअप आयात करें
Export the entire planner, including attachments. Import replaces tasks, projects, habits, goals, reports and settings.|Exporta todo el planificador con los archivos adjuntos. La importación sustituye tareas, proyectos, hábitos, objetivos, informes y ajustes.|अटैचमेंट सहित पूरे प्लानर का बैकअप लें। आयात करने पर काम, प्रोजेक्ट, आदतें, लक्ष्य, रिपोर्ट और सेटिंग्स बदल जाएँगी।
Sample planner|Planificador de ejemplo|उदाहरण प्लानर
Remove the example tasks and unused sample projects. Tasks you created or edited will stay.|Elimina las tareas de ejemplo y los proyectos de muestra sin usar. Se conservan las tareas que creaste o editaste.|उदाहरण वाले काम और खाली उदाहरण प्रोजेक्ट हटाएँ। आपके बनाए या बदले हुए काम सुरक्षित रहेंगे।
Clear sample data|Borrar datos de ejemplo|उदाहरण डेटा हटाएँ
Open source · MIT license|Código abierto · Licencia MIT|ओपन सोर्स · MIT लाइसेंस
Account|Cuenta|खाता
Manage sync|Administrar sincronización|सिंक प्रबंधित करें
Sync now|Sincronizar ahora|अभी सिंक करें
Sign in|Iniciar sesión|साइन इन करें
Sign out|Cerrar sesión|साइन आउट करें
Stay free|Seguir gratis|मुफ़्त प्लान रखें
Premium features|Funciones Premium|प्रीमियम सुविधाएँ
Sync across devices|Sincronización entre dispositivos|डिवाइसों के बीच सिंक
Background alerts|Avisos en segundo plano|बैकग्राउंड सूचनाएँ
Email|Correo electrónico|ईमेल
Email address|Correo electrónico|ईमेल पता
Connect a project|Conectar un proyecto|प्रोजेक्ट जोड़ें
Set up sync|Configurar sincronización|सिंक सेट करें
Plan & billing|Plan y facturación|प्लान और बिलिंग
Voice capture|Dictado por voz|बोलकर जोड़ें
Start dictation|Empezar dictado|बोलना शुरू करें
Location reminder|Recordatorio de ubicación|स्थान का रिमाइंडर
Location reminders|Recordatorios de ubicación|स्थान के रिमाइंडर
Remind me|Avisarme|याद दिलाएँ
When I arrive|Al llegar|पहुँचने पर
When I leave|Al salir|निकलने पर
Use current location|Usar ubicación actual|वर्तमान स्थान लें
Latitude|Latitud|अक्षांश
Longitude|Longitud|देशांतर
Radius|Radio|दायरा
Find a free time|Buscar un hueco|खाली समय ढूँढें
Start of day|Inicio del día|दिन की शुरुआत
End of day|Fin del día|दिन का अंत
Weekdays only|Solo de lunes a viernes|केवल सोमवार से शुक्रवार
Find available times|Buscar horas disponibles|उपलब्ध समय ढूँढें
Repeat through|Repetir hasta|इस तारीख तक दोहराएँ
On these days · optional|Estos días · opcional|इन दिनों में · वैकल्पिक
Count from completion instead of the scheduled date|Contar desde la fecha de finalización|तय तारीख की जगह काम पूरा होने की तारीख से गिनें
Snooze 10 min|Posponer 10 min|10 मिनट टालें
Complete|Completar|पूरा करें
Reschedule|Reprogramar|समय बदलें
Day|Día|दिन
Week|Semana|हफ़्ता
Month|Mes|महीना
All day|Todo el día|पूरा दिन
All projects|Todos los proyectos|सभी प्रोजेक्ट
Schedule task|Programar tarea|काम का समय तय करें
Move task|Mover tarea|काम की जगह बदलें
Day, week and month|Día, semana y mes|दिन, हफ़्ता और महीना
Priority and scheduling suggestions|Sugerencias de prioridad y planificación|प्राथमिकता और समय के सुझाव
Move tasks through each stage|Mueve las tareas por cada etapa|काम को अलग-अलग चरणों में ले जाएँ
Sort by urgency and importance|Organiza por urgencia e importancia|ज़रूरत और महत्व के अनुसार बाँटें
One task at a time|Una tarea a la vez|एक बार में एक काम
Build a routine|Crea una rutina|दिनचर्या बनाएँ
Track milestones|Sigue tus avances|पड़ावों पर नज़र रखें
Activity and reports|Actividad e informes|गतिविधि और रिपोर्ट
Reusable projects and checklists|Proyectos y listas reutilizables|दोबारा इस्तेमाल होने वाले प्रोजेक्ट और सूचियाँ
Start|Iniciar|शुरू करें
Pause|Pausar|रोकें
Finish|Finalizar|समाप्त करें
Reset|Restablecer|रीसेट करें
New goal|Nuevo objetivo|नया लक्ष्य
New habit|Nuevo hábito|नई आदत
Use template|Usar plantilla|टेम्पलेट इस्तेमाल करें
Save a project as a template|Guardar un proyecto como plantilla|प्रोजेक्ट को टेम्पलेट के रूप में सहेजें
Task|Tarea|काम
Duration (min)|Duración (min)|अवधि (मिनट)
Skip to tasks|Ir a las tareas|काम पर जाएँ
Reminders appear while Dayfold is open. Import a calendar file for alerts when the app is closed.|Los avisos aparecen con Dayfold abierto. Importa el archivo del calendario para recibirlos cuando esté cerrado.|Dayfold खुला होने पर रिमाइंडर मिलते हैं। बंद होने पर सूचनाओं के लिए कैलेंडर फ़ाइल आयात करें।
Set a date, time and reminder on a task to get started.|Elige una fecha, hora y recordatorio para empezar.|शुरू करने के लिए किसी काम की तारीख, समय और रिमाइंडर तय करें।
Browser notifications are allowed.|Se permiten las notificaciones del navegador.|ब्राउज़र में सूचनाओं की अनुमति है।
Notifications are blocked in browser settings.|Las notificaciones están bloqueadas en los ajustes del navegador.|ब्राउज़र की सेटिंग्स में सूचनाएँ बंद हैं।
Calendar exports include future alerts only and won’t update automatically.|La exportación solo incluye avisos futuros y no se actualizará automáticamente.|निर्यात में केवल आने वाली सूचनाएँ होती हैं और ये अपने आप अपडेट नहीं होंगी।
Background alerts are on for this device.|Los avisos en segundo plano están activos en este dispositivo.|इस डिवाइस पर बैकग्राउंड सूचनाएँ चालू हैं।
Enable background alerts|Activar avisos en segundo plano|बैकग्राउंड सूचनाएँ चालू करें
Turn off background alerts|Desactivar avisos en segundo plano|बैकग्राउंड सूचनाएँ बंद करें
Set aside|Apartar|बाद के लिए रखें
All tasks|Todas las tareas|सभी काम
No tasks|Sin tareas|कोई काम नहीं
No project assigned|Sin proyecto asignado|कोई प्रोजेक्ट तय नहीं है
Higher priority|Prioridad superior|अधिक प्राथमिकता
Schedule a task|Programar una tarea|काम का समय तय करें
Previous week|Semana anterior|पिछला हफ़्ता
Next week|Semana siguiente|अगला हफ़्ता
Previous month|Mes anterior|पिछला महीना
Next month|Mes siguiente|अगला महीना
Previous day|Día anterior|पिछला दिन
Next day|Día siguiente|अगला दिन
Jump to date|Ir a una fecha|तारीख पर जाएँ
Choose a date|Elegir una fecha|तारीख चुनें
Calendar view|Vista de calendario|कैलेंडर दृश्य
Calendar time slots|Franjas horarias del calendario|कैलेंडर के समय
Mon|Lun|सोम
Tue|Mar|मंगल
Wed|Mié|बुध
Thu|Jue|गुरु
Fri|Vie|शुक्र
Sat|Sáb|शनि
Sun|Dom|रवि
Every|Cada|अंतराल
days|días|दिन
weeks|semanas|हफ़्ते
weekdays|días laborables|कार्यदिवस
months|meses|महीने
years|años|साल
Time estimate|Tiempo estimado|अनुमानित समय
Show more|Ver más|और दिखाएँ
Add|Añadir|जोड़ें
Add a task|Añadir una tarea|काम जोड़ें
List|Lista|सूची
Theme|Tema|थीम
Task options|Opciones de tarea|काम के विकल्प
Save project|Guardar proyecto|प्रोजेक्ट सहेजें
New list|Nueva lista|नई सूची
Search tasks, notes or tags|Buscar tareas, notas o etiquetas|काम, नोट्स या टैग खोजें
This device only. Dayfold checks your position while this tab is visible and forgets the coordinates after one alert. Save to enable location access.|Solo en este dispositivo. Dayfold consulta tu ubicación con esta pestaña visible y borra las coordenadas tras un aviso. Guarda para activar el acceso.|केवल इस डिवाइस पर। यह टैब सामने होने पर Dayfold आपका स्थान जाँचता है और एक सूचना के बाद निर्देशांक हटा देता है। पहुँच चालू करने के लिए सहेजें।
Use a place you will visit, or choose Leave to be reminded when you move away. Low accuracy can delay the alert.|Elige el lugar que visitarás o selecciona «Al salir» para recibir el aviso al alejarte. Una precisión baja puede retrasar el aviso.|आने वाली जगह चुनें या दूर जाने पर सूचना के लिए «निकलने पर» चुनें। कम सटीकता से सूचना में देरी हो सकती है।
Your browser may send audio to its speech service. Review the text before adding the task.|Tu navegador puede enviar audio a su servicio de voz. Revisa el texto antes de añadir la tarea.|ब्राउज़र अपनी वाक् सेवा को ऑडियो भेज सकता है। काम जोड़ने से पहले लिखे हुए शब्द जाँच लें।
Speech recognition is unavailable here. You can use keyboard dictation in the task field.|El reconocimiento de voz no está disponible. Puedes usar el dictado del teclado.|यहाँ वाक् पहचान उपलब्ध नहीं है। आप कीबोर्ड से बोलकर लिख सकते हैं।
Snoozes work on this device while Dayfold is open.|Los avisos pospuestos funcionan en este dispositivo con Dayfold abierto.|टाले गए रिमाइंडर इस डिवाइस पर Dayfold खुला रहने पर काम करते हैं।
Call John tomorrow at 5pm|Call John tomorrow at 5pm|Call John tomorrow at 5pm
Try “Review every other Monday at 9am”, #tag, !high or ~30m. Use Review for notes and other options.|Prueba una fecha en inglés como «Review every other Monday at 9am», #tag, !high o ~30m. Pulsa Revisar para añadir notas.|तारीख अंग्रेज़ी में लिखें, जैसे “Review every other Monday at 9am”। #tag, !high या ~30m भी लिख सकते हैं। नोट्स के लिए जाँचें चुनें।
Review sync|Revisar sincronización|सिंक जाँचें
Review conflicts|Revisar conflictos|टकराव जाँचें
Synced|Sincronizado|सिंक पूरा हुआ
Changes pending|Cambios pendientes|बदलाव बाकी हैं
Offline|Sin conexión|ऑफ़लाइन
Sync paused|Sincronización pausada|सिंक रुका है
Syncing…|Sincronizando…|सिंक जारी है…
Premium locked|Premium bloqueado|प्रीमियम लॉक है
Start sync|Iniciar sincronización|सिंक शुरू करें
Check access|Comprobar acceso|पहुँच जाँचें
Sign in with Google|Iniciar sesión con Google|Google से साइन इन करें
Clear|Borrar|साफ़ करें
Save pending edits|Guardar cambios pendientes|बाकी बदलाव सहेजें
Export cloud backup|Exportar copia de la nube|क्लाउड बैकअप निर्यात करें
Export local backup|Exportar copia local|स्थानीय बैकअप निर्यात करें
Connect|Conectar|जोड़ें
Disconnect|Desconectar|कनेक्शन हटाएँ
Focus session|Sesión de concentración|एकाग्रता सत्र
Break down|Dividir en pasos|चरणों में बाँटें
Suggested schedule|Horario sugerido|सुझाया गया समय
Weekly review|Resumen semanal|साप्ताहिक समीक्षा
Apply schedule|Aplicar horario|समय लागू करें
Start focus|Iniciar sesión de concentración|ध्यान लगाएँ
Complete task|Completar tarea|काम पूरा करें
Resume|Continuar|फिर शुरू करें
Stop|Detener|रोकें
Skip|Omitir|छोड़ें
Back|Volver|वापस
Next|Siguiente|अगला
Previous|Anterior|पिछला
Remove the example tasks and unused example projects?|¿Eliminar las tareas de ejemplo y los proyectos de muestra sin usar?|उदाहरण वाले काम और खाली उदाहरण प्रोजेक्ट हटाएँ?
Delete this task permanently?|¿Eliminar esta tarea para siempre?|यह काम हमेशा के लिए हटाएँ?
Permanently delete all tasks in Trash?|¿Eliminar para siempre todas las tareas de la papelera?|कूड़ेदान के सभी काम हमेशा के लिए हटाएँ?
Delete this project? Its tasks will stay in the planner without a project.|¿Eliminar este proyecto? Las tareas se conservarán sin proyecto.|यह प्रोजेक्ट हटाएँ? इसके काम बिना प्रोजेक्ट के प्लानर में रहेंगे।
Discard unsaved edits and move this task to Trash?|¿Descartar los cambios sin guardar y mover la tarea a la papelera?|बिना सहेजे बदलाव हटाकर यह काम कूड़ेदान में भेजें?
Background alerts on this device.|Avisos en segundo plano en este dispositivo.|इस डिवाइस पर बैकग्राउंड सूचनाएँ।
Choose a date to repeat this task|Elige una fecha para repetir esta tarea|काम दोहराने के लिए तारीख चुनें
Edit the next occurrence to change this schedule|Edita la siguiente tarea de la serie para cambiar la fecha|समय बदलने के लिए अगला काम बदलें
Tasks due or scheduled by today are urgent. Drag a task to change its quadrant.|Son urgentes las tareas que vencen o están programadas para hoy o antes. Arrastra una tarea para cambiar su cuadrante.|आज या उससे पहले के काम ज़रूरी हैं। काम को दूसरे खंड में खींचकर ले जाएँ।
Drag tasks between columns. Select a column heading to change the order.|Arrastra las tareas de una columna a otra. Selecciona un encabezado para cambiar su posición.|काम को दूसरे कॉलम में खींचें। क्रम बदलने के लिए कॉलम का शीर्षक चुनें।
Drop a task here|Suelta una tarea aquí|काम यहाँ छोड़ें
Completed tasks appear here|Las tareas completadas aparecen aquí|पूरे हुए काम यहाँ दिखते हैं
Important and urgent|Importante y urgente|महत्वपूर्ण और तुरंत
Important, not urgent|Importante, sin prisa|महत्वपूर्ण, बाद में
Urgent, less important|Urgente y menos importante|तुरंत, कम महत्वपूर्ण
Less important, not urgent|Menos importante y sin prisa|कम महत्वपूर्ण, बाद में
New task on {date} at {time}|Nueva tarea el {date} a las {time}|{date} को {time} पर नया काम
Export schedule (.ics)|Exportar horario (.ics)|समय-सारणी निर्यात करें (.ics)
Reminder · {title}|Recordatorio · {title}|रिमाइंडर · {title}
Saved to {date}|Guardado en {date}|{date} में सहेजा गया
{n} selected|{n} seleccionadas|{n} चुने गए
Completed · Next occurrence scheduled|Completada · Próxima tarea programada|काम पूरा हुआ · अगला समय तय हुआ
Task scheduled|Tarea programada|काम का समय तय हुआ
Syncing|Sincronizando|सिंक जारी है
Keep this device|Conservar este dispositivo|इस डिवाइस का डेटा रखें
Keep cloud version|Conservar la versión en la nube|क्लाउड का डेटा रखें
Save local edits|Guardar cambios locales|स्थानीय बदलाव सहेजें
Create account|Crear cuenta|खाता बनाएँ
Continue|Continuar|आगे बढ़ें
Sign in to Dayfold|Iniciar sesión en Dayfold|Dayfold में साइन इन करें
Send sign-in link|Enviar enlace de acceso|साइन इन लिंक भेजें
Email sign-in|Acceso por correo|ईमेल से साइन इन
Verify code|Verificar código|कोड जाँचें
Email code|Código de correo|ईमेल कोड
Export calendar ({n})|Exportar calendario ({n})|कैलेंडर निर्यात करें ({n})
Last occurrence|Última repetición|अंतिम बार
Next occurrence · {date}|Próxima repetición · {date}|अगली बार · {date}
If completed today, next on {date}|Si terminas hoy, la próxima será el {date}|आज पूरा करने पर अगली तारीख {date}
Overlaps another task.|Coincide con otra tarea.|इस समय पर दूसरा काम है।
This reminder time has passed.|Este recordatorio ya venció.|रिमाइंडर का समय बीत गया।
Set a reminder|Crear recordatorio|रिमाइंडर लगाएँ
Complete the prerequisites first.|Completa primero los requisitos.|पहले ज़रूरी काम पूरे करें।
Enter a task title.|Escribe un título para la tarea.|काम का शीर्षक लिखें।
 `
    .trim()
    .split('\n')) {
    const [label, es, hi] = line.split('|');
    catalog.set(label, { es, hi });
  }
  let language = 'en';
  const valid = (code) => typeof code === 'string' && Object.hasOwn(names, code);
  try {
    const stored = globalThis.localStorage?.getItem(key);
    if (valid(stored)) language = stored;
  } catch {
    /* Storage restrictions should not prevent startup. */
  }
  const locale = () => locales[language];
  function set(code) {
    if (!valid(code)) throw new RangeError('Unsupported language.');
    if (language === code) return;
    try {
      globalThis.localStorage?.setItem(key, code);
    } catch {
      /* still usable in the current window */
    }
    language = code;
    if (globalThis.document) {
      document.documentElement.lang = code;
      window.dispatchEvent(new CustomEvent('dayfold:language'));
    }
  }
  function t(label, values) {
    const line = language === 'en' ? label : (catalog.get(label)?.[language] ?? label);
    return values
      ? line.replace(/\{(\w+)\}/g, (token, name) =>
          Object.hasOwn(values, name) ? String(values[name]) : token,
        )
      : line;
  }
  function time(text) {
    if (language === 'es') return text;
    const hour = Number(text.slice(0, 2));
    return (
      (hour % 12 || 12) +
      text.slice(2) +
      (language === 'hi' ? (hour >= 12 ? ' अपराह्न' : ' पूर्वाह्न') : hour >= 12 ? ' PM' : ' AM')
    );
  }
  const fixedActions = new Set(
    (
      'new search settings account project view section help more-results close new-task empty-trash ' +
      'st-capture st-commands st-appearance st-preview st-attach st-smart st-save-template st-use-template ' +
      'st-bulk-edit select-all st-review add-check bd-today bd-mode bd-plan bd-column bd-more bd-place ' +
      'sc-snooze sc-complete sc-reschedule sc-listen sc-find sc-locate sc-forget export import ' +
      'signout remove-samples permit-alerts enable-push disable-push calendar-export connect membership ' +
      'sync-now backup-pending use-local use-remote check-premium cloud-export connections v4-privacy v4-compact v4-diagnostics v4-history ' +
      'cn-boards cn-view cn-edit cn-rename cn-toggle cn-invite rh-delete ' +
      'rh-start rh-finish rh-reset rh-complete rh-add-habit rh-add-goal ai-steps ai-apply undo redo'
    ).split(' '),
  );
  const fixedFields = new Set([
    'when',
    'repeat',
    'reminder',
    'priority',
    'stage',
    'quadrant',
    'placeMode',
    'rank',
    'period',
    'theme',
    'accent',
    'mode',
  ]);
  const controls = [
    '#modal-title',
    '.modal-head',
    '.shortcut',
    '.caption',
    '.empty h2',
    '.skip',
    '.bd-empty',
    '.bd-key',
    '.bd-head h2',
    '.bd-note',
    '.bd-name',
    '.bd-month > span',
    '.st-bulk > span',
    '[data-module=rh] label',
    '[data-module=rh] .rh-inline',
    '#ai-breakdown-form label',
    '#ai-breakdown-form p',
    '.cn-body h3',
    '#task-form label',
    '#task-form label > span',
    '#task-form summary',
    '#task-form legend',
    '#task-form .st-tip',
    '#task-form .sc-actionbar small',
    '#project-form legend',
    '#project-form label',
    '.st-form label',
    '.st-form legend',
    '.st-form .st-tip',
    '.sc-voice summary',
    '.settings > section > h3',
    '.settings > section > p',
    '.settings .benefits h3',
    '.premium-art > span',
    '.settings label',
    '.bd-schedule label',
    '#results > .muted',
    '#results small',
    'button[type=submit]',
    '.footer > button',
    '#pop button[data-action]:not([data-action=filter])',
    '#pop button[data-action=filter][data-value=""]',
    'button[data-action=go][data-view=today]',
    '.empty [data-action=reset-filter]',
    '#toast button',
    '#sc-days label span',
  ].join(',');
  function line(value) {
    const text = value.trim();
    if (!text) return value;
    let translated = t(text);
    for (const pattern of ['{n} min before', '{n} selected', 'Export calendar ({n})']) {
      const n = text.match(/\d+/)?.[0];
      if (n && pattern.replace('{n}', n) === text) translated = t(pattern, { n });
    }
    if (text.startsWith('Reminders appear while ') || text.startsWith('Background alerts are on ')) {
      translated = text
        .split(/(?<=\.) (?=[A-Z])/)
        .map((sentence) => t(sentence))
        .join(' ');
      const [first, second, ...rest] = text.split(/(?<=\.) (?=[A-Z])/);
      if (second && catalog.has(first + ' ' + second))
        translated = [t(first + ' ' + second), ...rest.map((s) => t(s))].join(' ');
    }
    return translated === text ? value : value.replace(text, () => translated);
  }
  function words(el) {
    for (const child of el.childNodes) {
      if (child.nodeType !== 3) continue;
      const translated = line(child.data);
      if (translated !== child.data) child.data = translated;
    }
  }
  function decorate(root) {
    const choice = root.querySelector('[data-day-language]');
    if (choice) {
      choice.replaceChildren(
        ...Object.entries(names).map(([code, name]) => {
          const item = new Option(name, code, false, code === language);
          item.lang = code;
          return item;
        }),
      );
    }
    if (language === 'en') return;
    for (const el of root.querySelectorAll(controls)) {
      // A shared board uses its user-entered name as the dialog title.
      if (
        el.id === 'modal-title' &&
        root.classList.contains('connections') &&
        root.querySelector('[data-action=cn-rename]')
      )
        continue;
      words(el);
    }
    for (const b of root.querySelectorAll('button[data-action]')) {
      if (fixedActions.has(b.dataset.action)) words(b);
    }
    for (const select of root.querySelectorAll('select')) {
      for (const option of select.options) {
        if (
          option.hasAttribute('value') &&
          (fixedFields.has(select.name) || !option.value || option.value === '~')
        )
          words(option);
      }
    }
    // Checkbox names often *are* task titles. Never translate them. Only
    // developer-provided control text is eligible for attribute translation.
    for (const el of root.querySelectorAll(
      'input, textarea, #side nav, .bd-scroll, .bd-modes, [data-action=view], [data-action=new], [data-action=bd-step], .task-copy [title]',
    )) {
      for (const attr of ['aria-label', 'placeholder', 'title']) {
        const value = el.getAttribute(attr);
        if (value && t(value) !== value) el.setAttribute(attr, t(value));
      }
    }
    if (root.querySelector('[data-bd-jump]')) calendar(root);
  }
  function calendar(root) {
    const jump = root.querySelector('[data-bd-jump]'),
      anchor = new Date(jump.value);
    const mode = root.querySelector('[data-action=bd-mode][aria-pressed=true]')?.dataset.value;
    const format = (options) => new Intl.DateTimeFormat(locale(), { ...options, timeZone: 'UTC' });
    const days = [...root.querySelectorAll('.bd-day-name[data-value]')];
    const range = format({ dateStyle: 'medium' });
    const title =
      mode === 'week' && days.length
        ? range.formatRange(new Date(days[0].dataset.value), new Date(days.at(-1).dataset.value))
        : format(mode === 'month' ? { year: 'numeric', month: 'long' } : { dateStyle: 'full' }).format(
            anchor,
          );
    jump.parentElement.firstChild.data = title;
    const full = format({ dateStyle: 'full' });
    for (const el of root.querySelectorAll('[data-action=bd-day]')) {
      const day = el.dataset.value;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) continue;
      const caption = t('View {date}', { date: full.format(new Date(day)) });
      el.setAttribute('aria-label', caption);
      el.title = caption;
      if (!el.classList.contains('bd-day-name')) continue;
      const date = new Date(day).toLocaleDateString(locale(), {
        weekday: 'short',
        day: 'numeric',
        timeZone: 'UTC',
      });
      const node = [...el.childNodes].find((c) => c.nodeType === 3);
      if (node) node.data = date;
      const column = el.closest('.bd-grid')?.querySelectorAll('.bd-slot[data-day="' + day + '"]');
      for (const slot of column || [])
        slot.setAttribute(
          'aria-label',
          t('New task on {date} at {time}', { date, time: time(slot.dataset.time) }),
        );
    }
    root
      .querySelectorAll('.bd-hours > div')
      .forEach((el, i) => (el.textContent = String(i).padStart(2, '0') + ':00'));
    for (const el of root.querySelectorAll('.bd-block small')) {
      el.textContent = el.textContent.replace(
        /(\d{1,2})(:\d{2}) ([AP])M/g,
        (_, h, m, p) => String((Number(h) % 12) + (p === 'P' ? 12 : 0)).padStart(2, '0') + m,
      );
    }
  }
  if (globalThis.document) {
    document.documentElement.lang = language;
    const skip = document.querySelector('.skip');
    if (skip) words(skip);
    document.addEventListener('change', (e) => {
      if (e.target.matches('select[data-day-language]')) set(e.target.value);
    });
  }
  const api = Object.freeze({ t, time, locale, set, decorate, names, current: () => language });
  globalThis.DayLanguage = api;
  if (typeof module !== 'undefined') module.exports = api;
})();
