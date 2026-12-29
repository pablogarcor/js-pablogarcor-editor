# js-pablogarcor-editor

Editor de bloques para escribir y publicar posts de [pablogarcor.com](https://www.pablogarcor.com) directamente en su repositorio, [pablogarcor/js-pablogarcor-web](https://github.com/pablogarcor/js-pablogarcor-web).

JavaScript puro con módulos ES. Sin dependencias, sin `package.json`, sin paso de build: se sirve tal cual y los tests corren con el runner que trae Node.

## Estado

| Parte | Estado |
| --- | --- |
| Modelo de documento (bloques, marcas inline, deshacer/rehacer) | Hecho y testeado |
| Markdown ⇄ modelo, con ida y vuelta sin pérdidas | Hecho, probado contra todos los posts reales del blog |
| Convenciones de Hugo (rutas, front matter, slug, traducciones) | Hecho |
| Publicación en GitHub (rama + commit único + PR) | Hecho, testeado con una API falsa |
| Pantalla de publicación: token, comprobaciones contra `main`, plan y PR | Hecho; `preparePublish` y la conexión se testean en Node, la pantalla con una API simulada en el navegador |
| Conversión de imágenes a WebP en el navegador | Hecho (solo navegador, sin test) |
| Servidor local (`serve.js`) con CSP estricta | Hecho y testeado |
| Vista (`index.html`, `src/editor/`) | Hecho; la vista se testea en Node contra los posts reales |
| Edición de texto: escribir, Enter, Backspace/Supr, deshacer, selección entre bloques | Hecho; los comandos y el mapeo de la selección se testean en Node, el resto con `docs/pruebas-manuales.md` |
| Barra de herramientas: negrita, cursiva, código, enlaces, tipo de bloque, insertar y eliminar bloques | Hecho; los comandos se testean en Node |
| Metadatos: título, idioma, fecha, slug, translationKey, etiquetas, descripción, con las comprobaciones de `validatePost` en vivo | Hecho; las reglas se testean en Node |
| Pegar HTML (webs, Google Docs) convertido en bloques; imágenes nuevas (botón, arrastrar o pegar) convertidas a WebP | Hecho; el conversor HTML y el pegado se testean en Node, la conversión a WebP solo en el navegador |
| Borradores locales (IndexedDB), con imágenes, guardados solos, y su copia en un `.zip` | Hecho; el contenido del borrador, su copia y cuándo se guarda se testean en Node, IndexedDB solo en el navegador |

## Estructura

```
src/
├── model/          El documento. No sabe nada de Markdown ni del DOM.
│   ├── inline.js     Texto como lista plana de "runs" con marcas (negrita,
│   │                 cursiva, código, enlace) y las operaciones del editor:
│   │                 insertar, borrar, aplicar o quitar una marca.
│   ├── document.js   Bloques (párrafo, título, lista, cita, código, imagen,
│   │                 separador, raw) y operaciones inmutables sobre ellos.
│   ├── history.js    Deshacer/rehacer agrupando la escritura seguida.
│   ├── editing.js    Qué hacen escribir, Enter, Backspace y Supr: comandos
│   │                 puros sobre el documento y una selección.
│   ├── formatting.js Marcas, enlaces, tipo de bloque, insertar y quitar
│   │                 bloques: los comandos de la barra.
│   ├── from-html.js  HTML pegado → bloques, sin DOM (árbol mínimo).
│   └── clipboard.js  Lo copiado en el editor ⇄ portapapeles.
├── markdown/       Markdown ⇄ modelo.
│   ├── parse.js      Parser de bloques (subconjunto de CommonMark).
│   ├── inline.js     Parser y serializador inline (algoritmo de CommonMark).
│   ├── serialize.js  Modelo → Markdown, con verificación de cada bloque.
│   └── frontmatter.js  El subconjunto de YAML que usan los posts.
├── hugo/
│   └── post.js     Lo único que conoce las convenciones del blog.
├── github/
│   ├── client.js   Cliente REST mínimo sobre fetch.
│   ├── publish.js  Rama + commit con todos los ficheros + PR contra main.
│   └── connection.js  El token (solo en memoria) y el cliente del blog.
├── media/
│   └── webp.js     Imagen → WebP con OffscreenCanvas.
├── storage/
│   ├── draft.js    Qué guarda un borrador y cómo vuelve a ser un post. Sin
│   │               IndexedDB, se prueba en Node.
│   ├── draft-saver.js  Cuándo se guarda, qué falta por guardar y qué hacer si
│   │               falla o si otra pestaña ha cambiado el borrador. Sin DOM.
│   ├── draft-file.js  Un borrador ⇄ el `.zip` que se descarga y se carga.
│   ├── zip.js      Escribir y leer un `.zip` sin comprimir.
│   ├── persistence.js  Pedir al navegador que no borre los borradores.
│   ├── open-drafts.js  Qué borradores están abiertos en otras pestañas.
│   └── drafts.js   Borradores en IndexedDB (solo navegador).
└── editor/         La página.
    ├── view.js       Documento → árbol de objetos planos (vnodes). Sin DOM.
    ├── dom.js        vnodes → elementos.
    ├── selection.js  Puntos del DOM ⇄ posiciones del modelo.
    ├── editor.js     La superficie editable: eventos → comandos → repintado.
    ├── toolbar.js    Barra de herramientas y panel de enlaces.
    ├── meta-form.js  Formulario del front matter y avisos de validatePost.
    ├── publish-panel.js  Pantalla de publicación.
    ├── publish-flow.js  Lo que hace esa pantalla al comprobar y al enviar, sin DOM.
    ├── app.js        Arranque de la página: nuevo, abrir, borradores, imágenes.
    └── editor.css
index.html          La página del editor.
serve.js            Servidor local, solo para 127.0.0.1.
tests/              node --test, sin librerías.
```

Por qué está separado así:

- **`model/` y `markdown/` no tocan el DOM.** Por eso se pueden probar en Node, incluido el test que pasa por todos los posts reales.
- **`hugo/` es la única capa que conoce tu blog.** Rutas, orden del front matter, slug y `translationKey` viven ahí. Si cambias el blog, solo tocas ese módulo.
- **`github/` es lo único que habla con la red y lo único que ve el token.**
- **`editor/view.js` no toca el DOM.** Decide qué se muestra y se prueba en Node; `dom.js` solo lo convierte en elementos.

## Cómo se conserva tu Markdown

Cada bloque que viene de un post existente guarda dos cosas:
- **`raw`**: el texto exacto del que salió.
- **`sep`**: lo que había justo antes de él.

Mientras no tocas un bloque, se vuelve a escribir desde `raw`. Así, abrir un post de 2024, corregir una frase y publicar produce un PR que solo cambia esa frase: los espacios al final y las dobles líneas en blanco de alrededor se quedan como estaban. Al editar un bloque, ese bloque pasa a escribirse desde el modelo con el estilo de la casa (`*` en listas, `**negrita**`, `*cursiva*`, `**_ambas_**`).

Dos listas del mismo tipo que quedan seguidas se leerían como una sola. Para evitarlo, una de ellas se escribe con otro marcador (`-` en lugar de `*`, o `1)` en lugar de `1.`), aunque no la hayas editado.

Cada bloque escrito desde el modelo se verifica: se vuelve a parsear y tiene que dar exactamente el mismo bloque. Si no lo da, se reintenta escapando más. Algunos casos no se pueden expresar con `**` o `_` según CommonMark, como `**"cita"**palabra`, donde la negrita acaba en puntuación pegada a una letra. En esos casos se escribe la letra vecina como entidad (`&#x70;`), que se ve igual. Es la misma solución que usa remark.

Lo que el editor no sabe editar visualmente se queda como bloque `raw`: tablas, HTML, listas anidadas, citas o elementos de lista con varios párrafos, shortcodes y definiciones de enlaces de referencia. El editor lo muestra como Markdown en crudo, que se puede cambiar a mano. Por ejemplo, una tabla. `node --test tests/corpus.test.js` lista los bloques así que hay en el blog.

## Ejecutar en local

```sh
node serve.js
```

Abre http://localhost:8000 y pulsa **Abrir post…**. Elige un `index.md` de tu copia del blog y, si quieres ver sus imágenes, selecciónalas en el mismo diálogo. Las imágenes se muestran desde tu disco con URLs `blob:`; no se sube nada. Otro puerto: `PORT=9000 node serve.js`.

También puedes empezar un **Nuevo post**. Lo que escribes se guarda solo como borrador en este navegador (ver «Borradores»); los ficheros de tu copia del blog no se tocan. El panel **Markdown**, al final de la página, muestra en vivo lo que se publicaría. La barra de estado dice cuántos bloques tiene el post, cuántos se quedan como Markdown sin editar y si hay cambios respecto al fichero abierto.

### Datos del post

Encima del texto está el formulario del front matter. En un post nuevo:
- el slug sigue al título (con `slugify`) hasta que lo escribes a mano, y el translationKey sigue al slug; si vacías el campo, vuelve a seguirlo;
- la fecha es la de hoy en Europe/Madrid y el autor es fijo, «Pablo García Ortega»;
- las etiquetas se escriben separadas por comas y se guardan como lista, sin repetidas;
- la descripción cuenta caracteres hasta 160;
- en inglés, un título de más de 48 caracteres da un aviso, que no impide publicar.

En un post abierto, o en un borrador cuyo PR ya está mergeado, el slug y el translationKey no se pueden cambiar: el slug es la URL publicada. Editar un campo reescribe solo su línea del front matter.

Debajo se listan en vivo los errores y avisos de `validatePost`: lo que impedirá publicar y lo que conviene revisar. Los cambios del formulario se deshacen con Ctrl+Z como los del texto.

### Borradores

Todo lo que escribes se guarda solo, menos de un segundo después de cada cambio, en IndexedDB: el post (como el Markdown que se publicaría), sus datos, el idioma y sus imágenes. La barra de estado dice cuándo se guardó por última vez. Por eso **Nuevo post** y **Abrir post…** no preguntan antes de cambiar de post: el anterior queda en **Borradores**.

Si no se puede guardar (disco lleno, ventana privada sin IndexedDB…), el error se queda debajo de la barra de estado hasta que un guardado termine bien. Se reintenta con cada cambio y al cambiar de post. Si aun así falla, el editor pide confirmación antes de descartar el texto.

Con el mismo borrador abierto en dos pestañas, la segunda lo avisa al abrirlo. Si lo cambias en las dos, ninguna pisa a la otra: la segunda que guarda pasa a su propio borrador, y su barra dice «guardado aparte». Un borrador abierto en otra pestaña no se puede borrar desde la lista.

- La página de inicio lista los borradores; el botón **Borradores** los muestra en cualquier momento. Borrar uno pide dos clics.
- Un post nuevo vacío no crea borrador. Un post publicado sin cambios tampoco, y si deshaces todos los cambios, su borrador se borra.
- Al abrir un post del que ya tienes un borrador, la barra de estado lo avisa.
- No se guarda el historial de deshacer.
- Los borradores son de este navegador y de este origen: con `PORT=9000 node serve.js` verás otra lista, la de `localhost:9000`. Para pasarlos, usa una copia.
- Al guardar el primer borrador, el editor pide al navegador almacenamiento persistente, para que no los borre si le falta espacio. Firefox te pregunta; Chrome decide solo. Si dice que no, todo funciona igual y el panel **Borradores** lo avisa. En ningún caso protege de limpiar los datos del sitio.

#### Copia de un borrador

En **Borradores**, **Descargar** guarda en tu equipo un `.zip` con:
- `index.md`, el post como se publicaría, y sus imágenes. Se pueden usar sin el editor;
- `borrador.json`, lo demás: idioma, fichero original, slug publicado y último PR. El token no está en el borrador ni en la copia.

**Cargar copia…**, en el mismo panel, lo recupera en cualquier navegador o puerto, y admite varios ficheros a la vez. Cada copia se añade como un borrador nuevo: no cambia los que ya tienes, así que cargarla dos veces crea dos. Se comprueba entera antes de guardarla. Carga el `.zip` tal como se descargó: si otro programa lo vuelve a comprimir, el editor no lo lee. No se guarda el historial de deshacer.

Para pasar los borradores a otro puerto: descárgalos en el actual, arranca con `PORT=9000 node serve.js`, abre http://localhost:9000 y cárgalos. Los del puerto anterior siguen allí hasta que los borres.

### Imágenes

Se añaden con el botón **Imagen…**, arrastrándolas sobre el texto o pegándolas (una captura, por ejemplo). Cada imagen:
- se convierte a WebP en el navegador (`media/webp.js`, como mucho 1600 px de ancho);
- recibe un nombre a partir del slug, como hace el blog: `mi-post.webp`, `mi-post-2.webp`…, y nunca el de otra imagen que el post ya cite o citara al abrirlo, tampoco dentro de HTML;
- se inserta después del bloque donde está el cursor o donde se suelta, con el foco en su texto alternativo. Si aún no has puesto el cursor en el texto, va al final del post.

Si cambias de post mientras se convierte una imagen, no se añade a ninguno y la barra de estado lo avisa.

El botón **Estrecha** del bloque de imagen añade o quita `#narrow` al final de la ruta (`foto.webp#narrow`). Es la norma del blog para fotos verticales y capturas de móvil: se ven centradas y más pequeñas, también en el editor. `#narrow` no forma parte del nombre del fichero.

Las imágenes nuevas se guardan con el borrador y se suben al publicar el post. Al pegar HTML, sus imágenes no se copian: la barra de estado dice cuántas faltan para que las añadas como imágenes del post.

### Copiar y pegar

Al copiar o cortar, el editor pone tres formatos en el portapapeles (`model/clipboard.js`): uno propio con los bloques, que no pierde nada, y HTML y texto para otros programas. En estos dos, una imagen es `[Imagen: texto alternativo]`.

Cualquier web puede escribir el formato propio, así que al pegarlo se comprueba entero, y los enlaces pasan por un filtro que quita los no seguros. Además:

| Pegas en | Imágenes | Markdown sin editar y HTML en línea |
| --- | --- | --- |
| El mismo post | Se conservan | Se conservan |
| Otro post, sin recargar la página | Se omiten, con aviso | Se conservan |
| Otra pestaña, o tras recargar | Se omiten, con aviso | Quedan como código o texto, con aviso |

De una web se pierden, con aviso, las imágenes, las tablas (queda su texto, un párrafo por celda), el tachado, los formularios, el contenido incrustado y los enlaces no admitidos. Los iconos SVG se omiten sin decirlo.

### Cómo funciona la edición

Toda la zona de texto es un único `contenteditable`. El navegador nunca modifica el DOM por su cuenta: cada evento `beforeinput` se cancela y se convierte en un comando de `model/editing.js`; después se vuelven a pintar solo los bloques que han cambiado y el cursor se recoloca desde el modelo. Un único elemento editable (en lugar de uno por bloque) da gratis el movimiento del cursor entre bloques, la selección de varios bloques y Ctrl+A.

| Tecla | Qué hace |
| --- | --- |
| Enter | Divide el párrafo o el elemento de lista. Al final de un título o una cita, crea un párrafo. En un elemento de lista vacío, sale de la lista. |
| Shift+Enter | Salto de línea dentro del bloque (no en títulos). |
| Backspace al principio | Une con el bloque anterior. Un título o una cita pasa a párrafo; el primer elemento de una lista sale de ella. Nunca borra una imagen ni un bloque de código. |
| Supr al final | Une con el bloque siguiente si es de texto. |
| Ctrl+Backspace / Ctrl+Supr | Borra una palabra. |
| Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y | Deshacer y rehacer. La escritura seguida en un bloque es un solo paso. |
| Pegar | Con formato (de una web o de Google Docs): párrafos, títulos, listas, citas, código, negrita, cursiva y enlaces seguros; un título no se pega en negrita. Si algo no se puede conservar, la barra de estado lo dice hasta el siguiente cambio. Sin formato: las líneas en blanco separan párrafos. |
| Copiar / Cortar | Conserva todo al pegar en el mismo post (ver «Copiar y pegar»). |
| Ctrl+B / Ctrl+I / Ctrl+E | Negrita, cursiva, código. Sin nada seleccionado, se aplica a lo que escribas a continuación. |
| Ctrl+K | Enlace sobre la selección, o cambiar el enlace en el que está el cursor. Solo admite `https://`, `http://`, `mailto:` y rutas (`/…`, `#…`); un dominio sin protocolo recibe `https://`. |

La barra cambia el tipo de bloque (párrafo, títulos 2 a 4, cita, lista, lista numerada) de todo lo seleccionado; en una lista, solo de los elementos seleccionados. Elegir el tipo que ya tiene lo devuelve a párrafo. Varios párrafos convertidos en lista forman una sola lista, que se une a la lista vecina del mismo tipo.

Los bloques que no son texto se editan con sus propios controles: el lenguaje y el código de un bloque de código, el texto alternativo de una imagen y si es estrecha, el Markdown de un bloque sin editar. Todos tienen un botón × para eliminarlos. La barra inserta separadores y bloques de código después del bloque del cursor. La composición de teclado (teclas muertas, métodos de entrada) no se puede cancelar: mientras dura, el navegador edita el DOM, y al terminar se aplica el texto al modelo y se repinta.

Las pruebas que dependen del navegador están en [`docs/pruebas-manuales.md`](docs/pruebas-manuales.md).

Hace falta un servidor porque los módulos ES no cargan desde `file://`. `serve.js`:
- escucha solo en `127.0.0.1` y rechaza peticiones con un `Host` que no sea local;
- sirve únicamente `index.html` y `src/`;
- envía una Content-Security-Policy estricta: solo scripts y estilos servidos por él, nada inline, y conexiones solo con la API de GitHub. Así ningún script ajeno puede leer el token.

El contenido de los posts llega a la página solo como texto (`textContent`, `setAttribute`), nunca con `innerHTML`.

## Publicar

Desde el editor, con **Publicar…**:

1. **Conectar.** Pega el token (ver «Token» más abajo). El campo se vacía y el token solo queda en la memoria de la pestaña: al recargarla hay que pegarlo otra vez. Antes de aceptarlo se comprueba que puede escribir en el repo, creando un blob suelto que no está en ninguna rama ni commit. El permiso Pull requests no se puede comprobar sin abrir un PR: si falta, el error sale al publicar. Si el token no es *fine-grained*, conecta, pero avisa.
2. **Comprobar.** El editor guarda el borrador, lee los posts de `main` y llama a `preparePublish`, que junta:
   - los errores y avisos de `validatePost` (título, fecha, slug, imágenes, texto alternativo…);
   - los de `checkIdentity` contra los posts de `main` (slug repetido, translationKey repetido, traducción enlazada);
   - en un post publicado: que esté en `main` tal como lo abriste (si no, toca `git pull` en tu copia del blog), que tenga cambios, y su ruta e idioma, que salen del repo. No se añade ni se cambia `lastmod`: la fecha de modificación sale de git;
   - un aviso si hay un shortcode escrito como texto o código: Hugo lo ejecutaría igualmente, o no podría construir la web. El aviso dice cómo escribirlo para que se lea tal cual;
   - un aviso si el Markdown que se va a enviar, vuelto a leer, no da los mismos bloques que muestra el editor. Pasa, por ejemplo, con un comentario HTML sin cerrar en un bloque sin editar;
   - solo se suben las imágenes nuevas que el post sigue usando, y ninguna puede llamarse como un fichero que ya esté en `main`: sería sobrescribirlo.
3. **Plan.** Si no hay errores, se muestra exactamente qué se enviará: rama, ficheros con su tamaño, mensaje del commit y título del PR. Si cambias el post después, hay que comprobar otra vez.
4. **Crear la rama y abrir el PR.** Al terminar aparece el enlace al PR. Si sigues editando y vuelves a publicar, se actualiza la misma rama y el mismo PR.

### Volver a publicar

El borrador recuerda qué ficheros envió a cada PR y el hash de cada uno. Con eso, al comprobar:
- **Lo que sobra se borra.** Si cambias la fecha o una imagen, el PR se queda solo con los ficheros de la última versión. Solo se borra lo que ese borrador envió a ese mismo PR y que no esté en `main`; el plan lo muestra antes.
- **Los cambios hechos a mano se avisan.** Si un fichero del post ha cambiado en la rama, el aviso lo nombra antes de sobrescribirlo o borrarlo. Si copias el cambio al editor, el aviso desaparece. Los cambios en otros ficheros se conservan.
- **Un PR cerrado o mergeado no se continúa.** El post vuelve a partir de `main`, en otro PR (ver «Seguir editando después del merge», más abajo). Si la rama antigua sigue en el repo, no se toca y se usa `post/<idioma>/<slug>.2` (o `.3`…).
- **Con otro slug o idioma, el PR es otro.** El anterior sigue abierto y hay que cerrarlo en GitHub: la comprobación lo avisa mientras siga abierto.

**Seguir editando después del merge.** Si el PR del borrador ya está mergeado, no hace falta volver a abrir el post. El editor lo mira al comprobar y, con GitHub conectado, al abrir el borrador:
- **Si `main` tiene el post tal como se envió**, esa versión pasa a ser el original del borrador. El PR nuevo cambia el post existente y solo lleva lo editado después del envío. Las imágenes que ya están en `main` no se vuelven a subir.
- **Si el post ha cambiado en `main`**, no se sobrescribe: la comprobación lo dice y explica cómo pasar los cambios al fichero nuevo. El borrador se conserva.
- **El slug, el translationKey y el idioma quedan fijados** a los publicados. Si los habías cambiado después de enviar el post, vuelven a su valor y la barra de estado lo avisa. Deshacer tampoco los cambia.

Los borradores que no saben qué enviaron (ver más abajo) siguen como antes: hay que hacer `git pull` y abrir el post.

Cambiar el idioma o las imágenes después de comprobar también obliga a comprobar otra vez. Si la rama o el PR cambian en GitHub entre la comprobación y el envío, no se escribe nada y se pide comprobar otra vez.

Los borradores publicados con una versión anterior del editor no saben qué enviaron. En ese caso no se borra nada, y el aviso lista los ficheros del PR que se quedan.

El borrador recuerda el PR y lo que se envió. En la lista aparece como «publicado en el PR #n», o «cambios sin publicar después del PR #n» si lo has seguido editando. Con GitHub conectado, al mostrar la lista se consultan esos PR: los borradores cuyo PR ya está mergeado y que no tienen cambios posteriores se borran solos, porque su contenido ya está en `main`. Los que tienen cambios posteriores se conservan y se pueden seguir publicando.

Por debajo:

1. El editor crea la rama `post/<idioma>/<slug>` a partir de `main`, o sigue en ella si tiene un PR abierto.
2. Sube el `.md` y las imágenes, y borra lo que sobra, en **un solo commit**, usando la API de Git Data.
3. Abre un PR contra `main` o reutiliza el que ya exista.
4. Azure Static Web Apps genera la vista previa del PR, y al hacer merge el post queda publicado.

`publishFiles` se niega a escribir directamente en `main`.

Para no hacer commits en `main` por error, `postLocation` decide dónde va un post nuevo:
- Sin imágenes: `dd/<slug>.md`.
- Con imágenes: `dd/<slug>/index.md` (un bundle de Hugo), aunque sea el único post del día: puede haber otro del mismo día en un PR abierto, y en `main` no se ve.
- Sin imágenes, si ese día ya hay un `dd/index.md` (posts antiguos): `dd/<slug>/index.md`.

Dos posts sin imágenes del mismo día van sueltos en la misma carpeta (`dd/a.md` y `dd/b.md`).

El caso del mismo día importa. Si en una carpeta con `index.md` metes otro `.md`, Hugo lo trata como un recurso del bundle y no lo publica, sin avisar.

### Token

Un *fine-grained personal access token* con lo mínimo:

- Repositorio: solo `pablogarcor/js-pablogarcor-web`.
- Permisos: **Contents: Read and write** y **Pull requests: Read and write**. Metadata: Read se añade solo.
- Caducidad corta: 90 días como mucho. Es lo que limita el daño si alguien se hace con él.

**Riesgo:** quien tenga ese token puede:
- crear, cambiar o borrar cualquier fichero del repo en las ramas sin proteger, y borrar esas ramas;
- abrir, cambiar y cerrar PR;
- mergear un PR en `main`, es decir, publicar en la web. La regla de `main` no lo impide, porque no pide aprobaciones. Sale de la documentación de GitHub; no se ha probado.

No puede tocar `.github/workflows` porque no tiene el permiso Workflows, ni otros repos. Si crees que alguien lo ha visto, revócalo en GitHub.

La regla de rama sobre `main` solo evita que se escriba en ella sin pasar por un PR. Usa estas opciones:
- *Require a pull request before merging*, sin aprobaciones obligatorias (no puedes aprobar tus propios PR).
- Nadie en la lista de *bypass*.
- Bloqueo de force push y de borrado.

En el editor, el token vive solo en memoria, nunca en `localStorage` ni en `sessionStorage`: el navegador escribe los dos en disco sin cifrar. Además, el editor debe ejecutarse en local: cualquier fallo XSS en una página publicada podría leer el token.

## Tests

```sh
node --test
```

Requiere Node 20.11 o superior. El test de ida y vuelta busca una copia del blog en `../js-pablogarcor-web`. Si la tienes en otro sitio:

```sh
BLOG_DIR=/ruta/al/blog node --test
```

Si no encuentra el blog, ese test se salta y el resto se ejecuta igual.

Qué se comprueba:
- **`corpus.test.js`**, para cada post real:
  - escribirlo sin tocar devuelve el mismo fichero byte a byte;
  - cada bloque escrito desde el modelo se verifica;
  - el post entero escrito desde el modelo da los mismos bloques y el mismo front matter;
  - el estilo de la casa es estable;
  - con una edición mínima se puede volver a publicar, y sus imágenes conservan la ruta, con `#narrow` incluido.

  Ningún post pierde nada. Además, el test muestra cuántos posts y bloques salen idénticos escritos desde el modelo, y falla si no lo hace más del 95 % de los bloques. Los demás se ven igual y casi todos difieren solo en espacios al final de línea, dobles líneas en blanco y `_cursiva_` frente a `*cursiva*`. En unos pocos cambian también la sangría o las líneas en blanco dentro de una lista, un escape, o el orden de negrita y enlace.
- **`fuzz.test.js`**: 3000 bloques aleatorios con marcas mezcladas y los caracteres que suelen romper Markdown. Con semilla fija, así que un fallo se puede reproducir. En desarrollo se pasó con 150.000 casos sin fallos.
- **El resto de tests** cubren el modelo, el parser de bloques, el front matter, las reglas de Hugo y la publicación contra una API de GitHub falsa en memoria.

El workflow también comprueba los tipos JSDoc de `src/` con `tsc -p jsconfig.json`. El código sigue siendo JavaScript: `tsc` solo lo lee. Se descarga con `npx`, así que no hace falta `package.json`. En local, igual que en el CI: `npx --yes --package typescript@5.9.3 tsc -p jsconfig.json`.

El workflow `.github/workflows/test.yml` ejecuta los tests contra el blog en cada PR, en cada push a `main` y todos los lunes. Así, si un post nuevo usa algo que el parser no entiende, te enteras.

## Límites conocidos

- El parser de verificación sigue CommonMark 0.31, que trata los emojis como puntuación. Goldmark, el parser de Hugo, podría diferir en casos muy rebuscados de emoji pegado a `**`.
- Las extensiones de Hugo se tratan de forma conservadora:
  - las tablas quedan como `raw`;
  - `~~` se escapa;
  - `: ` al principio de línea se escapa, para no crear una lista de definiciones.
- Los enlaces de referencia (`[texto][id]`) no se interpretan.
- `src/media/webp.js` depende de `OffscreenCanvas` y de que el navegador sepa codificar WebP. Chrome y Firefox pueden; si el navegador no puede, lo avisa con un error.

## Ideas pendientes

- Atajos de Markdown al escribir (`## ` al principio de un párrafo lo convierte en título, `* ` en lista, `> ` en cita).
- Seleccionar con el ratón, o con «Seleccionar todo» del menú del navegador, no alcanza una imagen o un bloque de código que esté antes del primer texto. Ctrl+A sí.
- Añadir imágenes a un post publicado de un solo fichero (`dd/<slug>.md`) exige convertirlo antes en bundle; ahora la comprobación lo impide con un aviso.
- Abrir para editar un post directamente desde `main`, sin la copia local.
