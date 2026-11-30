# SONARA Studio — separador de pistas y notas musicales

App web estática (Netlify) para separar una canción en **voz, batería, bajo y otros instrumentos** (y con IA también **guitarra y piano**), y para ver sus **notas, acordes, tonalidad y tempo**.

## Funciones
- **Separación local (gratis y privada):** DSP en el navegador (HPSS armónico/percusivo + máscara de canal central estéreo + bandas). 4 pistas. El audio no sale del dispositivo.
- **Separación con IA (calidad tipo Moises):** Demucs (Hybrid Transformer) vía Replicate, a través de funciones de Netlify. 4 o 6 pistas.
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
sep-worker.js                      Separación local (Web Worker)
analysis-worker.js                 Acordes, tonalidad, tempo y notas (Web Worker)
mp3-worker.js + vendor-lame.min.js Compresión MP3 antes de subir a la nube
netlify/functions/                 separate · status · stem (proxy Replicate)
netlify/lib/shared.mjs             Utilidades comunes de las funciones
```

## Límites a tener en cuenta
- La separación local es aproximada: funciona mejor con voz centrada en mezclas estéreo; en archivos mono no puede aislar la voz.
- Para la nube, la canción se comprime a MP3 para caber en el límite de ~6 MB de las funciones (hasta ~20 min).
- Los acordes y notas polifónicas son estimaciones automáticas; la melodía de la pista de voz es la detección más precisa.
- El cambio de velocidad también cambia el tono (como un vinilo).
