# NoteLens

A notebook to study in, inside Obsidian: an infinite page for the stylus, with tables, formulas,
documents and revision built in.
Un cuaderno para estudiar dentro de Obsidian: una página infinita para el lápiz, con tablas,
fórmulas, documentos y repaso.

**[English](#english) · [Español](#español)** · [Changelog](CHANGELOG.md) · [Releases](https://github.com/Veloik/Plugin-Obsidian/releases)

---

## English

[![Watch the video in English](assets/notelens-promo.jpg)](assets/notelens-promo.mp4)

*[Watch the video](assets/notelens-promo.mp4): 79 seconds, filmed from the plugin itself.*

| | |
|---|---|
| ![A page of notes with ink, a table, a chart, a formula and tags](assets/notelens-page.jpg) | ![Choosing a paper](assets/notelens-paper.jpg) |
| ![A tag with a drawing inside](assets/notelens-tag.jpg) | ![Handwriting read as a formula](assets/notelens-formula.jpg) |

### Install

In Obsidian: **Settings › Community plugins › Browse**, search for **NoteLens**, install and
enable it. Then run **Create a new board** from the command palette, or use the ribbon icon.

By hand: download `main.js`, `manifest.json` and `styles.css` from the latest
[release](https://github.com/Veloik/Plugin-Obsidian/releases), put them in
`<your-vault>/.obsidian/plugins/notelens/`, reload Obsidian and enable NoteLens.

It works on Windows, macOS, Linux, iPad, iPhone and Android, in English and Spanish, and needs
Obsidian 1.8.7 or later. It is free, and only translating and web videos need a connection.

### What you can do

**Write by hand.** Five nibs (ballpoint, pencil, fountain pen, marker, brush) and a felt-tip
highlighter, drawn as real pens in the ink they carry. Pressure changes the line, the palm is
ignored, fingers pan and the back of the stylus erases. Five inks stay at hand; the first one
always reads on the paper in use. Draw a circle, a rectangle, a triangle or an arrow, hold still for
a moment, and it becomes the clean shape.

**Erase without surprises.** The eraser is a ring that shows exactly what it covers, and the stroke
that would go turns pale before you touch it. Erase whole strokes, only what you pass over, or the
highlighter alone.

**Turn ink into text and formulas.** Select your handwriting and press **T** for typed text or **Σ**
for LaTeX. Fractions, roots, sums, integrals and exponents are read on your device. You can also
type formulas as on a calculator: `x^2/2 + sqrt(x)`, `int_0^1 x^2 dx`, or plain LaTeX.

**Make tables that do the sums.** `=sum(B2:B6)`, `=avg(B2:B6)`, `=max`, `=min`, `=count` or
`=B2*C2`. Columns are letters and rows are numbers, counting the header. Sort by a column, add its
total, turn the table into a chart or copy it as Markdown.

**Tag what matters.** Important, Question, Key idea, Task and Floating note. Each tag holds text,
images and a drawing of its own, shown when you pass over it. Tasks have steps to tick, typed or
handwritten, and a summary lists everything in the notebook with what is still pending.

**Revise.** Cover an answer with the eye button and the cap button goes through your cards, bringing
each one back after 1, 3, 7, 16, 35 or 80 days, depending on how many times in a row you knew it.

**Record the lesson.** The recorder shrinks to a strip while you write. The sound stays on the page
with its wave, 10 seconds back and up to 2× speed.

**Bring your documents.** PDFs to write on, Word (`.docx`) and PowerPoint (`.pptx`) files edited in
place and saved in their own format, EPUB books, images, videos, code blocks and charts.

**Choose your paper.** Plain, dots, grid, lines, Cornell, isometric or music staves, in any colour.
A blank page offers Cornell notes, a mind map, a week or a problem to start from.

**Keep it all together.** One file holds many pages, with thumbnails to drag into order, bookmarks
and an infinite canvas from 15% to 400%. **Ctrl+K** finds any action by its name and **Ctrl+F** also
searches your handwriting. Export to PDF or PNG, or replay the ink stroke by stroke.

### Shortcuts

| Key | Action | Key | Action |
|---|---|---|---|
| `V` | Select | `Ctrl+K` | Every action, by name |
| `P` | Pen | `Ctrl+F` | Search, handwriting included |
| `H` | Highlighter | `Ctrl+Z` / `Ctrl+Y` | Undo / redo |
| `E` | Eraser | `Ctrl+D` | Duplicate |
| `T` | Text | `Shift` + pen | Straight line |
| `S` | Shapes | `Alt` + drag | Move the page |

### Your files

A board is a `.notelens` file in your vault: plain JSON, readable and easy to keep in Git. It syncs
like any other file, with Obsidian Sync, Syncthing, iCloud Drive, Remotely Save or Self-hosted
LiveSync. If it changes on another device while you have it open, NoteLens merges both versions
element by element. With Obsidian Sync, turn on **Sync all other types**, or the boards will stay on
the device that made them.

### Privacy

Formula recognition and everything drawn on the canvas runs locally. Translation is the one
thing that goes out by default: the text you translate is sent to free public endpoints that
need no key and impose no quota (Google's `translate_a` services, with MyMemory as a last
resort), which is what makes it answer in well under a second. Turning on "translate only on
your computer" sends nothing anywhere — a local model does the work instead, more slowly, and
it talks only to the server you configure, normally Ollama or LM Studio on `127.0.0.1`.
Embedded videos do load from whichever provider you embedded.

A local model is optional, and only used to translate without the web: NoteLens talks to Ollama or
LM Studio on your own machine.

### Handwriting data

Handwritten maths is read by a small neural network that ships inside the
plugin (`src/ink-model.ts`, weights only, about 450 KB) and runs offline in a
few milliseconds. It was trained on handwriting from these public datasets:

- [UJI Pen Characters v2](https://archive.ics.uci.edu/dataset/177) and
  [Pen-Based Recognition of Handwritten Digits](https://archive.ics.uci.edu/dataset/81),
  UCI Machine Learning Repository, CC BY 4.0.
- [Hand-TeX](https://github.com/VoxelCubes/Hand-TeX), which extends the
  [Detexify](https://github.com/kirel/detexify-data) data, and the
  [HWRT database](https://doi.org/10.5281/zenodo.50022) by Martin Thoma, all
  under the [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/).

No sample is distributed, only the fitted numbers, and no code from those
projects is used. It is measured on [MathWriting](https://github.com/google-research/google-research/tree/master/mathwriting)
(CC BY-NC-SA), which is never trained on. `dev-harness/train-ink/` rebuilds the
model and `dev-harness/formula-bench.mjs` scores whole formulas.

### Building

```bash
npm ci
npm run release:check  # types, tests, build, artifacts and dependencies
npm run build          # generates main.js
npm run dev            # watch mode
```

`npm run build` writes nothing outside the repository. To deploy into a development vault,
copy `notelens.dev.example.json` to `notelens.dev.json`, set `pluginDir` and run
`npm run deploy`, or set `NOTELENS_PLUGIN_DIR`.

Releases are tag-driven: bump with `npm version patch|minor|major`, which keeps
`package.json`, `manifest.json` and `versions.json` in step, then push a tag with the exact
number and no prefix (`2.4.0`). The workflow publishes the three standard files and signs
them with a build attestation.

The videos are filmed from the plugin with `node dev-harness/promo-video.mjs en` and `es`.

### Layout

```
src/
  main.ts               plugin entry point: view, commands, ribbon
  types.ts              multi-page model + automatic migration
  view.ts               the canvas view: gestures, tools, layers
  renderer.ts           DPR-aware canvas, pressure ink, smoothing
  history.ts            snapshot undo/redo
  persistence.ts        debounced saving, flush on close
  tools.ts              geometry: hit-testing, eraser cuts
  embeds.ts             PDF, video, audio, images, files
  hover-note.ts         tag editor: checklist, title, drawing, images; tag-ink.ts, its ink on any paper
  ink-math.ts           geometric recognition of handwritten formulas
  ink-equation.ts       the equation dialog, by hand or typed
  math-palette.ts       the symbol palette both editors share
  asciimath.ts          calculator notation to LaTeX
  ink-classifier.ts     the symbol network; ink-features.ts, what it sees
  ink-model.ts          its weights (generated)
  features.ts           what is written but not shipped yet
  dom-raster.ts         typeset formulas to PNG, for the PDF export
  local-intelligence.ts summaries, tasks, outlines, flashcards, no models
  assistant.ts          local actions and the optional local chat
  ui.ts                 bars, pages, bookmarks, context menus
  pen-art.ts            the drawn pens; paper.ts, what each paper prints
  starters.ts           what a blank page offers to start from
  command-palette.ts    every action by its name (Ctrl+K)
  review.ts             when each covered card comes back; review-panel.ts, the session
  table-formulas.ts     cells that work things out, sorting, Markdown
  arrange.ts            aligning, spreading out and stacking a selection
  scene-image.ts        thumbnails and PNG of a page or a selection
  recorder.ts           the recorder; audio-player.ts, sounds on the board
  i18n.ts               translation, Spanish source as the key
  locales/              catalogues, one file per language
```

### License

MIT — see [LICENSE](LICENSE). Third-party data notices: [NOTICE.md](NOTICE.md).

---

## Español

[![Ver el vídeo en español](assets/notelens-promo-es.jpg)](assets/notelens-promo-es.mp4)

*[Ver el vídeo](assets/notelens-promo-es.mp4): 79 segundos, grabados con el propio plugin.*

| | |
|---|---|
| ![Una página de apuntes con tinta, tabla, gráfico, fórmula y etiquetas](assets/notelens-page-es.jpg) | ![Elegir el papel](assets/notelens-paper-es.jpg) |
| ![Una etiqueta con un dibujo dentro](assets/notelens-tag-es.jpg) | ![Letra a mano leída como fórmula](assets/notelens-formula-es.jpg) |

### Instalación

En Obsidian: **Ajustes › Plugins de la comunidad › Explorar**, busca **NoteLens**, instálalo y
actívalo. Después ejecuta **Crear nueva pizarra** desde la paleta de comandos, o usa el icono de la
barra lateral.

A mano: descarga `main.js`, `manifest.json` y `styles.css` de la última
[release](https://github.com/Veloik/Plugin-Obsidian/releases), ponlos en
`<tu-bóveda>/.obsidian/plugins/notelens/`, recarga Obsidian y activa NoteLens.

Funciona en Windows, macOS, Linux, iPad, iPhone y Android, en español e inglés, y necesita Obsidian
1.8.7 o posterior. Es gratis, y solo traducir y los vídeos de internet necesitan conexión.

### Qué puedes hacer

**Escribir a mano.** Cinco puntas (bolígrafo, lápiz, pluma, rotulador y pincel) y un subrayador de
fieltro, dibujados como lápices de verdad con la tinta que llevan. La presión cambia el trazo, la
palma se ignora, los dedos desplazan y la punta trasera del lápiz borra. Hay cinco tintas a mano; la
primera siempre se lee sobre el papel que uses. Dibuja un círculo, un rectángulo, un triángulo o una
flecha, espera un instante sin levantar y se convierte en la forma limpia.

**Borrar sin sorpresas.** La goma es un aro que enseña justo lo que cubre, y el trazo que se iría
palidece antes de tocarlo. Borra trazos enteros, solo por donde pasas o únicamente el subrayador.

**Pasar la tinta a texto y a fórmulas.** Selecciona tu letra y pulsa **T** para texto o **Σ** para
LaTeX. Fracciones, raíces, sumatorios, integrales y exponentes se leen en tu equipo. También puedes
teclear las fórmulas como en una calculadora: `x^2/2 + sqrt(x)`, `int_0^1 x^2 dx`, o LaTeX tal cual.

**Hacer tablas que calculan.** `=suma(B2:B6)`, `=media(B2:B6)`, `=max`, `=min`, `=contar` o `=B2*C2`.
Las columnas son letras y las filas números, contando el encabezado. Ordena por una columna, añade
su total, convierte la tabla en gráfica o cópiala como Markdown.

**Etiquetar lo que importa.** Importante, Duda, Idea clave, Tarea y Nota flotante. Cada etiqueta
guarda texto, imágenes y un dibujo propio, que aparecen al pasar por encima. Las tareas tienen pasos
que marcar, tecleados o a mano, y un resumen reúne todo lo de la libreta con lo que queda pendiente.

**Repasar.** Tapa una respuesta con el botón del ojo y el del birrete recorre tus tarjetas, y
devuelve cada una a los 1, 3, 7, 16, 35 u 80 días según cuántas veces seguidas la hayas sabido.

**Grabar la clase.** La grabadora se encoge a una tira mientras escribes. El audio queda en la página
con su onda, 10 segundos atrás y velocidad hasta 2×.

**Traer tus documentos.** PDF para escribir encima, archivos de Word (`.docx`) y PowerPoint (`.pptx`)
que se editan ahí mismo y se guardan en su formato, libros EPUB, imágenes, vídeos, bloques de código
y gráficas.

**Elegir el papel.** Liso, puntos, rejilla, rayas, Cornell, isométrico o pentagrama, en el color que
quieras. Una página en blanco ofrece apuntes Cornell, un mapa mental, una semana o un problema para
empezar.

**Tenerlo todo junto.** Un archivo guarda muchas páginas, con miniaturas que se ordenan arrastrando,
marcadores y un lienzo infinito del 15 % al 400 %. **Ctrl+K** encuentra cualquier acción por su nombre
y **Ctrl+F** busca también en tu letra. Exporta a PDF o PNG, o reproduce la tinta trazo a trazo.

### Atajos

| Tecla | Acción | Tecla | Acción |
|---|---|---|---|
| `V` | Seleccionar | `Ctrl+K` | Todas las acciones, por su nombre |
| `P` | Lápiz | `Ctrl+F` | Buscar, también en lo escrito a mano |
| `H` | Subrayador | `Ctrl+Z` / `Ctrl+Y` | Deshacer / rehacer |
| `E` | Goma | `Ctrl+D` | Duplicar |
| `T` | Texto | `Shift` + lápiz | Línea recta |
| `S` | Formas | `Alt` + arrastrar | Mover la página |

### Tus archivos

Una pizarra es un archivo `.notelens` de tu bóveda: JSON normal, legible y fácil de guardar en Git.
Se sincroniza como cualquier otro, con Obsidian Sync, Syncthing, iCloud Drive, Remotely Save o
Self-hosted LiveSync. Si cambia en otro dispositivo mientras la tienes abierta, NoteLens fusiona las
dos versiones elemento a elemento. Con Obsidian Sync activa **Sync all other types**; si no, las
pizarras se quedan en el dispositivo que las creó.

### Privacidad

El reconocimiento de fórmulas y todo lo que se dibuja en el lienzo se ejecutan en local. La
traducción es lo único que sale de tu equipo si no cambias nada: el texto que traduces va a
servicios públicos gratuitos, sin clave ni cuota (los `translate_a` de Google y, como último
recurso, MyMemory). Con «Traducir solo en tu ordenador» no sale nada: lo hace un modelo local,
más despacio, hablando únicamente con el servidor que tú configures, normalmente Ollama o LM
Studio en `127.0.0.1`. Los vídeos incrustados sí cargan del proveedor que hayas incrustado.

El modelo local es opcional y solo sirve para traducir sin usar la web: NoteLens habla con Ollama o
LM Studio en tu propio equipo.

### Datos de escritura a mano

Las fórmulas escritas a mano las lee una pequeña red neuronal que va dentro
del plugin (`src/ink-model.ts`, solo los pesos, unos 450 KB) y funciona sin
conexión en pocos milisegundos. Se entrenó con escritura de estas bases de
datos públicas:

- [UJI Pen Characters v2](https://archive.ics.uci.edu/dataset/177) y
  [Pen-Based Recognition of Handwritten Digits](https://archive.ics.uci.edu/dataset/81),
  UCI Machine Learning Repository, CC BY 4.0.
- [Hand-TeX](https://github.com/VoxelCubes/Hand-TeX), que amplía los datos de
  [Detexify](https://github.com/kirel/detexify-data), y la
  [base HWRT](https://doi.org/10.5281/zenodo.50022) de Martin Thoma, todas bajo
  la [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/).

No se distribuye ninguna muestra, solo los números ajustados, y no se usa
código de esos proyectos. Se mide con [MathWriting](https://github.com/google-research/google-research/tree/master/mathwriting)
(CC BY-NC-SA), con la que nunca se entrena. `dev-harness/train-ink/` reconstruye
el modelo y `dev-harness/formula-bench.mjs` puntúa fórmulas completas.

### Compilación

```bash
npm ci
npm run release:check  # tipos, pruebas, build, artefactos y dependencias
npm run build          # genera main.js
npm run dev            # modo watch
```

`npm run build` no escribe fuera del repositorio. Para desplegar en una bóveda de desarrollo,
copia `notelens.dev.example.json` como `notelens.dev.json`, configura `pluginDir` y ejecuta
`npm run deploy`, o define `NOTELENS_PLUGIN_DIR`.

Las releases van por etiqueta: sube la versión con `npm version patch|minor|major`, que
mantiene en línea `package.json`, `manifest.json` y `versions.json`, y luego empuja una
etiqueta con el número exacto y sin prefijo (`2.4.0`). El flujo publica los tres archivos
estándar y los firma con una atestación de compilación.

Los vídeos se graban desde el propio plugin con `node dev-harness/promo-video.mjs es` y `en`.

### Licencia

MIT — consulta [LICENSE](LICENSE). Avisos de terceros: [NOTICE.md](NOTICE.md).
