# SONARA Studio — separador de pistas y notas musicales

App web estática (Netlify) para separar una canción en **voz, batería, bajo y otros instrumentos** (y con IA también **guitarra y piano**), y para ver sus **notas, acordes, tonalidad y tempo**.

## Funciones
- **IA en tu navegador (recomendado):** red neuronal HT‑Demucs (Meta, MIT) ejecutada con ONNX Runtime Web en el dispositivo del usuario. Gratis, privada y sin servidor.
  - 6 pistas: voz, batería, bajo, guitarra, piano y otros (modelo de 136 MB), o 4 pistas (166 MB).
  - Opción **voz de máxima calidad**: añade el modelo especializado *htdemucs_ft vocals* (+166 MB, ~2× tiempo).
  - Los modelos se descargan una sola vez desde Hugging Face (StemSplitio) y quedan guardados en la caché del navegador.
  - Usa la **tarjeta gráfica (WebGPU)** si está disponible (Chrome/Edge): más rápido y sin agotar la memoria del navegador. Si no, usa el procesador en modo de bajo consumo, con reintento automático a un solo hilo.
  - Con los encabezados COOP/COEP de `netlify.toml` el modo procesador usa varios hilos.
- **Más instrumentos:** separar **coros** de la voz principal y dividir la batería en **bombo, caja/toms y platillos** (sobre las pistas limpias de la IA).
- **IA en la nube:** Demucs vía Replicate (funciones de Netlify) para celulares o equipos lentos.
- **Rápido (DSP):** algoritmo clásico sin descargas, para vistas previas.
- **Mezclador:** volumen, paneo, mute/solo, presets (karaoke, solo voz, sin batería…), descarga de cada pista en WAV y de la mezcla actual.
- **Notas:** piano roll con espectro de notas, melodía (YIN) o polifónico, pentagrama proporcional, notas sonando en tiempo real y exportación **MIDI**.
- **Acordes:** detección automática (HMM/Viterbi sobre croma), diagramas de **guitarra** y **piano**, progresión clicable, transposición con sugerencia de cejilla, exportación TXT.
- **Práctica:** bucle A‑B (o arrastrando sobre la onda), velocidad 0.5×–1.5×, atajos de teclado.
- Nomenclatura latina (Do, Re, Mi) o anglosajona (C, D, E).

## Despliegue en Netlify

### Opción A — Netlify CLI (recomendada; incluye las funciones de IA)
```bash
npm install -g netlify-cli
cd sonara
netlify login
netlify deploy --prod
```

### Opción B — Repositorio Git
Sube esta carpeta a GitHub y crea el sitio en Netlify desde el repositorio. No hay comando de build; `netlify.toml` ya define `publish = "."` y la carpeta de funciones.

> Arrastrar la carpeta a *Netlify Drop* publica la app y el **modo local funciona**, pero las funciones de IA no se despliegan así.

### Activar la IA en la nube
1. Crea una cuenta en https://replicate.com y copia tu token (`r8_…`). Replicate cobra por uso (centavos por canción).
2. En Netlify: **Site configuration → Environment variables** → `REPLICATE_API_TOKEN = r8_…`
3. Vuelve a desplegar.

Alternativa: cada usuario puede pegar su propio token en **Ajustes ⚙** (se guarda solo en su navegador).

Variables opcionales: `REPLICATE_MODEL` (por defecto `cjwbw/demucs`) y `REPLICATE_VERSION` (fija una versión concreta).

## Estructura
```
index.html, styles.css, app.js     Interfaz y reproductor
demucs-worker.js                   IA local HT-Demucs (ONNX Runtime Web)
ort/                               ONNX Runtime Web 1.31 (WebGPU + WASM, MIT); el .wasm va en 2 partes (<25 MB) para poder subirlo a GitHub
sep-worker.js                      DSP rápido + división de coros y batería
analysis-worker.js                 Acordes, tonalidad, tempo y notas (Web Worker)
mp3-worker.js + vendor-lame.min.js Compresión MP3 antes de subir a la nube
netlify/functions/                 separate · status · stem (proxy Replicate)
netlify/lib/shared.mjs             Utilidades comunes de las funciones
```

## Rendimiento de la IA local
- Una canción de 4 min se procesa en ~32 bloques de 7.8 s. En un portátil moderno con varios hilos tarda ~1–4 min; con un solo hilo, más.
- Necesita ~1.5–2 GB de RAM libres. En celulares usa «IA en la nube».

## Límites a tener en cuenta
- El modo «Rápido (DSP)» es aproximado: no usa IA y no aísla bien la voz.
- La división de coros usa la imagen estéreo: si la voz está grabada en mono, no hay coros separables.
- Para la nube, la canción se comprime a MP3 para caber en el límite de ~6 MB de las funciones (hasta ~20 min).
- Los acordes y notas polifónicas son estimaciones automáticas; la melodía de la pista de voz es la detección más precisa.
- El cambio de velocidad también cambia el tono (como un vinilo).
