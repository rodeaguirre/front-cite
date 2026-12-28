# Guía en español

> **Probado solo en Windows** (Windows 11 con Edge). En macOS y Linux puede funcionar, pero todavía no se probó. Todavía no está publicado en npm: se instala desde una copia del repositorio.

Frontend Cite sirve para **citar una parte de una interfaz mientras la usás**, como cuando seleccionás un fragmento de una conversación para responderle. Apuntás, mantenés una tecla, decís qué cambiarías y seguís navegando. La herramienta guarda qué estabas viendo cuando dijiste «esto».

## Qué no hace

- No usa extensiones de navegador: abre una ventana aparte de Edge o Chrome.
- No modifica la aplicación que revisás. Alcanza con una URL.
- No necesita cuenta de IA, claves de API ni conexión: todo se procesa en tu equipo.
- No graba de forma continua: solo captura evidencia mientras mantenés una tecla de cita. No registra lo que escribís ni el recorrido del mouse.

## Primeros pasos

Necesitás Node.js 22 o posterior y Edge o Chrome. En Windows 11, Edge ya viene instalado.

```
npm ci
npm run build
npx frontend-cite doctor
npx frontend-cite review --url http://localhost:3000
```

Dentro del repositorio, ejecutá la CLI con `npx frontend-cite …`. Para usarla desde cualquier carpeta:

```
node scripts/pack-cli.mjs dist-pack
npm install -g --ignore-scripts ./dist-pack/frontend-cite-0.2.0.tgz
```

`review` abre el navegador y devuelve un identificador de sesión. La sesión sigue activa aunque el comando termine. Si la aplicación pide iniciar sesión, iniciala vos en esa ventana. Para conservar ese login entre sesiones usá `--profile <nombre>`.

## Gestos

| Gesto | Resultado |
|---|---|
| Mouse solo | Navegar, seleccionar, arrastrar y hacer scroll como siempre |
| Mantener **Espacio** | Fija el elemento bajo el puntero al presionar, graba mientras lo mantenés y guarda al soltar |
| Mantener **V** y arrastrar | La voz empieza con V. Soltar el mouse fija el área; soltar V cierra la nota. Con touchpad podés soltar V antes de arrastrar: la nota sigue abierta y el próximo arrastre marca el área |
| Mantener **Shift + Espacio** | Cita la vista completa, incluidos menús o modales abiertos |
| **Ctrl + Shift + Espacio** | Cita el elemento bajo el puntero aunque estés escribiendo en un campo |
| **Esc** | Cancela la cita en curso |
| **Alt + R** | Panel de notas: editar (se conserva el original), escuchar el audio, ir al lugar citado, borrar, Ctrl + Z para deshacer |
| **Alt + P** | Pausar o reanudar |
| **Alt + Shift + A** | En un sitio que la sesión todavía no cubre (lo avisa un cartel abajo a la izquierda), habilita citar también ahí |

Una sesión cita solo en el sitio donde arrancó. Si navegás a otro, por ejemplo otro subdominio, un cartel lo avisa y no se captura nada hasta que lo habilitás con su botón o Alt + Shift + A. La página no se recarga.

Dentro de campos, editores y composición IME, Espacio y V escriben normalmente. Un toque corto de Espacio o V vuelve a la página, así que el scroll y la activación de botones siguen funcionando.

Mientras hablás podés mover el mouse: la cita queda asociada al elemento y a la vista del momento en que presionaste la tecla.

## Al terminar

```
frontend-cite finish <sesión>
frontend-cite show <sesión>
frontend-cite export <sesión> --ids FR-002
```

La exportación genera `citations.md`, `citations.json` y los recursos con rutas relativas. El audio queda afuera salvo que uses `--audio`. Con `--no-screenshots` y `--no-transcripts` podés excluir más. **Las capturas pueden contener datos personales: revisalas antes de compartir.**

## Si el micrófono no está disponible

La cita se guarda igual, con captura y referencia. Escribí la nota en el panel (Alt + R) o con:

```
frontend-cite edit <sesión> FR-003 --text "Este botón debería ser rojo"
```

## Transcripción local (opcional)

En Windows x64:

```
frontend-cite setup-transcription        # muestra qué descargaría (~157 MB) y se detiene
frontend-cite setup-transcription --yes  # descarga, verifica SHA-256 y configura
```

Instala whisper.cpp (~9 MB) y el modelo multilingüe base (~148 MB), ambos con licencia MIT, en tu carpeta de datos. Para transcribir una sesión anterior: `frontend-cite transcribe <sesión>`. En otras plataformas instalá [whisper.cpp](https://github.com/ggml-org/whisper.cpp) a mano; `frontend-cite doctor` te indica la ruta del modelo. La herramienta nunca descarga nada sin tu confirmación.

## Con Claude Code o Codex

Los dos plugins incluyen el mismo skill y el servidor MCP `frontend-cite mcp`, con el que el agente abre la revisión, lee tus citas y ve las capturas como imágenes.

**Claude Code:**

```
/plugin marketplace add <owner>/<este repositorio>
/plugin install frontend-cite@frontend-cite
```

**Codex:**

```
codex plugin marketplace add <owner>/<este repositorio>
codex plugin add frontend-cite@frontend-cite
```

Después decí «Abrime una revisión del frontend de http://localhost:3000». Citá en el navegador y, cuando termines, decí «listo» en el chat. El agente agrupa las citas por pantalla y componente, te pregunta solo lo que cambia la implementación y propone una ficha por grupo. Los cambios se hacen recién cuando los aprobás. Marcar una cita como validada lo hacés solo vos.

Cualquier otro cliente MCP sirve: registrá un servidor stdio con el comando `frontend-cite` y el argumento `mcp`.

## Datos y borrado

Las sesiones se guardan fuera de tus proyectos:

- **Windows:** `%LOCALAPPDATA%\frontend-cite`
- **macOS:** `~/Library/Application Support/frontend-cite`
- **Linux:** `~/.local/share/frontend-cite`

Borrás una sesión con `frontend-cite delete <sesión> --yes`. No hay telemetría. Más detalles en [PRIVACY.md](../PRIVACY.md).
