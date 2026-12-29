# Pruebas manuales del editor

Lo que depende del navegador y no cubren los tests de Node: eventos de teclado reales, cursor, composición y portapapeles. Pásalas en **Chrome y Firefox** antes de mergear cambios en `src/editor/editor.js`, `src/editor/selection.js` o `src/editor/view.js`. Si cambias `src/editor/app.js` o `src/storage/`, pasa al menos «Imágenes» y «Borradores».

Arranca con `node serve.js`, abre http://localhost:8000 y despliega el panel **Markdown** al final de la página: ahí se comprueba el resultado de cada prueba.

## Abrir y no tocar

- [ ] Abre un post con imágenes (`index.md` + sus `.webp`). Se ven las imágenes y la barra dice «sin cambios».
- [ ] Haz clic en varios sitios sin escribir. Sigue «sin cambios».
- [ ] Recarga sin haber cambiado nada: no pregunta si quieres salir.

## Escribir

- [ ] Escribe en medio de un párrafo. El texto aparece donde está el cursor y el cursor avanza.
- [ ] Escribe justo después de una palabra en **negrita**: lo nuevo sale en negrita. Después de un `código` o un enlace, no.
- [ ] Selecciona una palabra y escribe: la sustituye.
- [ ] Tildes con tecla muerta (´ y luego a → á), la ñ y la diéresis (¨ y u → ü). Salen bien, una sola vez y el cursor queda detrás.
- [ ] Un emoji (Super+. o el selector del sistema). Backspace lo borra entero de una vez, también 👍🏽.

## Enter y Shift+Enter

- [ ] Enter en medio de un párrafo lo divide en dos; el cursor queda al principio del segundo.
- [ ] Enter al final de un título crea un párrafo debajo. Al principio de un título, crea un párrafo encima.
- [ ] Enter en un elemento de lista crea otro elemento. Enter otra vez (elemento vacío) sale de la lista a un párrafo.
- [ ] En una lista numerada, sal de la lista desde un elemento del medio: quedan dos listas y la segunda conserva su numeración.
- [ ] Shift+Enter en un párrafo hace un salto de línea (en el Markdown, `\` al final de la línea). En un título no hace nada.

## Borrar

- [ ] Backspace al principio de un párrafo lo une al anterior, y el cursor queda en el punto de unión.
- [ ] Backspace al principio de un título o una cita lo convierte en párrafo.
- [ ] Backspace al principio del segundo elemento de una lista lo une al primero. En el primero, lo saca de la lista.
- [ ] Backspace justo después de una imagen no la borra. Si el párrafo está vacío, desaparece el párrafo.
- [ ] Supr al final de un párrafo une el siguiente.
- [ ] Ctrl+Backspace y Ctrl+Supr borran palabra a palabra.
- [ ] Selecciona desde la mitad de un párrafo hasta la mitad de otro, con una imagen en medio, y pulsa Backspace: se borra todo lo seleccionado, imagen incluida, y los dos trozos quedan unidos.
- [ ] En un post que empieza por texto, Ctrl+A y Backspace: queda el primer bloque, vacío, y se puede escribir en él.
- [ ] En un post que empieza por una imagen, Ctrl+A y Backspace: no queda nada, tampoco la imagen, y se puede escribir. Ctrl+Z lo recupera todo. Límite conocido: al seleccionar con el ratón, o con «Seleccionar todo» del menú del navegador, no se llega a los bloques que hay antes del primer texto.

## Deshacer

- [ ] Escribe una frase y pulsa Ctrl+Z: se deshace entera de una vez.
- [ ] Ctrl+Z varias veces hasta el principio: la barra vuelve a «sin cambios».
- [ ] Ctrl+Shift+Z y Ctrl+Y rehacen. El cursor vuelve a donde estaba.

## Copiar y cortar

- [ ] Corta un párrafo con enlace, negrita, cursiva y código (triple clic y Ctrl+X) y pégalo en otro sitio: el Markdown es el mismo.
- [ ] Triple clic y Ctrl+X en un párrafo que tiene debajo una imagen, y en otro que tiene debajo un título: lo de debajo se queda como estaba.
- [ ] Selecciona desde la mitad de un párrafo hasta la mitad de otro, con una imagen, un bloque de código, un separador y una tabla en medio. Ctrl+X y Ctrl+V: el post queda como estaba.
- [ ] En un post que empieza por una imagen, Ctrl+A la selecciona junto con el resto. Ctrl+X deja el post vacío y Ctrl+V lo recupera igual. Repítelo empezando por un bloque de código, un separador y una tabla.
- [ ] Ctrl+A dentro del texto alternativo de una imagen o de un bloque de código: solo selecciona ese campo.
- [ ] Mueve dos elementos dentro de una lista: siguen siendo elementos de esa lista.
- [ ] Pega lo copiado en un editor de texto y en Google Docs: se lee bien y, en Docs, conserva los enlaces.
- [ ] Copia un trozo con una imagen y pégalo en otro post: la imagen no entra y la barra de estado lo dice.

## Pegar

- [ ] Pega texto con líneas en blanco desde otro programa: cada bloque de texto es un párrafo.
- [ ] Copia un trozo de una web con títulos, listas, negritas y enlaces, y pégalo en medio de un párrafo: el primer párrafo pegado se une al texto anterior y el último al posterior; el formato se conserva.
- [ ] Pega desde Google Docs: lo que no es negrita no sale en negrita.
- [ ] Copia de una web un título que no tenga palabras en negrita: en el Markdown sale sin `**`.
- [ ] Pega algo con imágenes, una tabla, texto tachado o un vídeo incrustado: la barra de estado dice qué falta, y sigue diciéndolo hasta el siguiente cambio.
- [ ] Ctrl+Shift+V pega sin formato.
- [ ] Arrastra texto dentro del editor: no pasa nada.

## Imágenes

- [ ] Con un slug puesto, **Imagen…** con una foto JPEG grande: se convierte (la consola muestra el tamaño), se llama `<slug>.webp`, aparece después del bloque del cursor y el foco está en su texto alternativo.
- [ ] Arrastra una imagen PNG sobre un párrafo: queda después de ese párrafo y se llama `<slug>-2.webp`.
- [ ] Pega una captura de pantalla (Impr Pant y Ctrl+V): se añade igual.
- [ ] Sin texto alternativo, la lista de avisos lo dice; al escribirlo, el aviso desaparece.
- [ ] En Firefox, las imágenes también se convierten (si el navegador no sabe codificar WebP, lo dice la barra de estado).
- [ ] **Nuevo post**, escribe el título y, sin hacer clic en el texto, **Imagen…**: la imagen aparece en el post. En un borrador recién abierto, aparece al final.
- [ ] Añade una foto muy grande y pulsa **Nuevo post** antes de que termine: no aparece en ninguno de los dos posts y la barra lo avisa.

- [ ] Abre un post con una imagen `#narrow` (por ejemplo, `es/blog/2026/06/18`) junto con su `.webp`: la imagen se ve, centrada y más pequeña, y su botón **Estrecha** está marcado.
- [ ] Pulsa **Estrecha**: la imagen cambia de tamaño, en el Markdown aparece o desaparece `#narrow` y el foco sigue en el botón. ↶ lo deshace.
- [ ] En ese mismo post, añade otra imagen: se llama `<slug>-2.webp`, no `<slug>.webp`.

## Barra de herramientas

- [ ] Selecciona texto y pulsa N (o Ctrl+B): queda en negrita y el botón se marca. Otra vez: se quita. Igual con K (Ctrl+I) y `</>` (Ctrl+E).
- [ ] Sin seleccionar nada, Ctrl+B, escribe, Ctrl+B, escribe: solo lo de en medio sale en negrita.
- [ ] Selecciona texto de dos párrafos y ponlo en cursiva: se aplica a las dos partes.
- [ ] Ctrl+K con texto seleccionado abre el panel de enlace. `javascript:alert(1)` da error; `ejemplo.com` se guarda como `https://ejemplo.com`. Enter aplica, Escape cancela y devuelve el cursor al texto.
- [ ] Con el cursor dentro de un enlace, Ctrl+K muestra su dirección y permite cambiarla o quitarla.
- [ ] Ctrl+K sin selección y fuera de un enlace avisa en la barra de estado.
- [ ] El selector de tipo refleja el bloque del cursor. Cambiar a Título 2, Cita, Lista y Lista numerada funciona; elegir el mismo tipo otra vez lo devuelve a párrafo.
- [ ] Selecciona tres párrafos y elige Lista: queda una sola lista de tres elementos.
- [ ] En una lista de cuatro elementos, selecciona el segundo y el tercero y elige Párrafo: la lista se parte en dos y la segunda mantiene su numeración.
- [ ] Separador y Bloque de código se insertan después del bloque del cursor; el bloque de código recibe el foco.
- [ ] En un bloque de código, escribe varias líneas (Enter hace salto de línea, no un bloque nuevo) y un lenguaje. El Markdown lo refleja y el foco no salta.
- [ ] En una imagen, cambia el texto alternativo. Ctrl+Z dentro del campo deshace en el campo; fuera, deshace el cambio entero.
- [ ] El botón × elimina imágenes, separadores, bloques de código y bloques sin editar. Ctrl+Z los recupera.
- [ ] Los botones ↶ ↷ deshacen y rehacen, y se desactivan cuando no hay nada que deshacer o rehacer.

## Datos del post

- [ ] **Nuevo post**: el foco está en el título, la fecha es la de hoy y la lista de avisos dice que falta el título y que el post está vacío.
- [ ] Escribe un título con tildes y signos (`¿Qué es Hugo?`): el slug y el translationKey se rellenan solos (`que-es-hugo`).
- [ ] Escribe el slug a mano: deja de seguir al título; el translationKey sigue al slug. Vacía el slug: vuelve a seguir al título.
- [ ] Etiquetas `a, b, A,`: mientras escribes no se borra la coma; al salir del campo quedan `a, b`.
- [ ] La descripción muestra el contador y se pone en rojo pasados 160 caracteres (aviso en la lista).
- [ ] En un post nuevo en inglés, escribe un título de más de 48 caracteres: aparece un aviso en la lista. Cambia el idioma a español: desaparece.
- [ ] Ctrl+Z en el texto deshace también los cambios del formulario, y los campos se actualizan.
- [ ] Abre un post publicado: slug y translationKey son de solo lectura y no aparece el idioma. Cambia el título: en el panel Markdown solo cambia la línea `title:`.

## Borradores

- [ ] Empieza un post nuevo, escribe título, texto y añade una imagen. La barra dice «borrador guardado» en menos de un segundo.
- [ ] Recarga: la página de inicio lista el borrador con su título, «post nuevo», cuándo y «1 imagen nueva». **Abrir** lo recupera todo, imagen incluida.
- [ ] **Nuevo post** con un post a medias no pregunta: el anterior aparece en **Borradores**.
- [ ] Un post nuevo sin escribir nada no crea borrador.
- [ ] Abre un post publicado y cambia algo: aparece su borrador («cambios en <slug>»). Deshaz el cambio: el borrador desaparece.
- [ ] Abre otra vez el mismo fichero teniendo un borrador suyo: la barra avisa de que está en Borradores.
- [ ] **Borrar** pide un segundo clic y lo quita de la lista.
- [ ] Abre el mismo borrador en dos pestañas: la segunda avisa. Escribe en las dos: la segunda que guarda dice «guardado aparte» y en **Borradores** están las dos versiones.
- [ ] Con un borrador abierto en otra pestaña, **Borrar** no lo borra y lo avisa. Cierra esa pestaña: ya se puede.
- [ ] Fallo al guardar: en la consola, `IDBObjectStore.prototype.put = () => { throw new Error('prueba'); }`. Escribe: el error aparece debajo de la barra y sigue ahí al escribir más. **Nuevo post**, **Abrir post…** y **Abrir** un borrador piden confirmación; al cancelar, el texto sigue. Recarga: el navegador avisa antes de salir.
- [ ] **Descargar** un borrador con título, texto con tildes y una imagen: baja un `.zip` que se abre con el gestor de archivos y contiene `index.md`, `borrador.json` y la imagen.
- [ ] Carga ese `.zip` con **Cargar copia…** en otro navegador, y en otro puerto (`PORT=9000 node serve.js`): aparece en la lista y, al abrirlo, están el texto, los datos del post y la imagen. Cargarlo otra vez añade otro borrador y no toca el primero.
- [ ] Descarga el borrador abierto justo después de escribir: la copia lleva lo último.
- [ ] **Cargar copia…** con otro `.zip` cualquiera: dice por qué no se puede y la lista no cambia.
- [ ] En Firefox, al guardarse el primer borrador, pregunta si permites el almacenamiento persistente. Al negarlo, el editor sigue guardando y el panel **Borradores** avisa de que conviene descargar copias.
- [ ] En un navegador sin IndexedDB el editor funciona, con el error de guardado a la vista desde el primer cambio. Un post nuevo vacío se puede cambiar sin que pregunte.

## Publicar

Usa tu token real en un post de prueba y cierra el PR sin hacer merge al terminar (y borra su rama).

- [ ] Tras actualizar `serve.js`, reinicia `node serve.js`: la CSP nueva permite conectar con `api.github.com`. Sin reiniciar, conectar dice «No se puede conectar con GitHub».
- [ ] **Publicar…** con un token mal copiado: «GitHub no acepta el token». El campo queda vacío.
- [ ] Con un token *fine-grained* de solo lectura (Contents: Read-only): «El token es válido, pero no puede escribir en…». No conecta. En la consola solo sale el 403 de GitHub.
- [ ] Con un token clásico (`ghp_…`) que pueda escribir: conecta y avisa de que no es *fine-grained*. Al desconectar y conectar con el bueno, el aviso desaparece. Borra el clásico en GitHub al terminar.
- [ ] Con el token bueno, conecta sin avisos y no crea ninguna rama ni commit en el repo. Recarga: pide el token otra vez. No hay opción de recordarlo.
- [ ] Post nuevo sin título: la comprobación lo dice y no ofrece publicar.
- [ ] Post nuevo con el slug de uno existente: error de slug repetido.
- [ ] Post nuevo: en el panel **Markdown**, el autor es «Pablo García Ortega», con tildes.
- [ ] Post nuevo completo con una imagen: el plan muestra la rama `post/es/<slug>`, el `index.md` y la imagen en la carpeta del día. **Crear la rama y abrir el PR** da el enlace; en GitHub, el PR tiene un solo commit con los dos ficheros y la vista previa de Azure muestra el post con su imagen.
- [ ] Cambia el post después de comprobar y pulsa publicar: pide comprobar otra vez. Comprueba y publica: el mismo PR recibe un segundo commit.
- [ ] Comprueba y, sin publicar, cambia el idioma: al pulsar publicar pide comprobar otra vez. Igual al añadir una imagen.
- [ ] Con el PR abierto, cambia la fecha y la imagen y comprueba: el plan dice «Se borrará del PR» con los ficheros anteriores, y el botón dice «Actualizar el PR #n». Publica: en GitHub, el PR solo tiene los ficheros nuevos.
- [ ] Edita el `.md` en la rama del PR desde GitHub y comprueba en el editor: un aviso nombra el fichero antes de sobrescribirlo.
- [ ] Cambia el slug y comprueba: avisa de que el PR anterior sigue abierto. Vuelve a poner el de antes.
- [ ] Cierra el PR sin borrar su rama y publica otra vez: el plan crea la rama `post/es/<slug>.2` a partir de `main`, y se abre otro PR.
- [ ] Pulsa publicar y, antes de que termine, abre otro post: el PR aparece en **Borradores** en el post enviado, no en el que has abierto.
- [ ] Abre un post publicado de tu copia del blog, cambia una frase y publica: el PR solo cambia esa frase, sin añadir ni cambiar `lastmod`.
- [ ] Con tu copia del blog desactualizada respecto a `main`, abrir y publicar un post dice que hagas `git pull`.
- [ ] Tras publicar, el borrador aparece en la lista como «publicado en el PR #n». Edita algo: pasa a «cambios sin publicar después del PR #n».
- [ ] Haz merge de un PR de prueba sin haber editado después. Con GitHub conectado, abre **Borradores** desde otro post: ese borrador desaparece y la barra lo dice. Uno con cambios posteriores se queda.
- [ ] Haz merge del PR de un post nuevo de prueba y edita su borrador. **Comprobar** ofrece un PR nuevo que cambia el post existente; en GitHub, solo lleva esa edición, sin `lastmod`. El slug y el translationKey pasan a solo lectura, el idioma desaparece y Ctrl+Z no los cambia.
- [ ] Repítelo con un post abierto de tu copia, sin volver a abrirlo tras el merge.
- [ ] Envía un post, cambia su título y su slug en el borrador, haz merge del PR y comprueba: el slug vuelve a ser el publicado, el título nuevo se queda y la barra lo avisa.
- [ ] Tras el merge, cambia el `.md` en `main` y comprueba desde el borrador: dice que no lo sobrescribe y qué hacer, y no ofrece publicar.
- [ ] **Desconectar** vacía el token; recargar no lo recupera.
- [ ] En DevTools → Application: el token no está en Local Storage, Session Storage ni IndexedDB. Tampoco aparece en la consola.

## Resto

- [ ] Si recargas justo después de escribir (antes de que diga «borrador guardado»), el navegador avisa antes de salir.
- [ ] En la consola del navegador no hay errores, tampoco de CSP. Los únicos esperables son el 401 del token mal copiado y el 403 del de solo lectura.
