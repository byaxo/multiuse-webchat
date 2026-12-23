<p align="center">
  <img src="public/logo.svg" width="72" height="72" alt="">
</p>

<h1 align="center">multiuse-chat</h1>

<p align="center">
  <a href="#english">English</a> ·
  <a href="#español">Español</a> ·
  <a href="#català">Català</a>
</p>

![Alex and Jamie planning a hike in General, with the meeting time pinned](docs/chat.png)

## English

**multiuse-chat** is a chat app you can host on your own server for a group of friends, a club or a small team. It runs in a browser on desktop and mobile. A single Node.js process handles the chat and keeps the message history in SQLite.

The conversation in the screenshot is an example. A fresh install starts with one admin account and four empty channels.

### Install with Docker Compose

These steps cover a **new installation from the main branch** on Linux, including a Raspberry Pi with a 64-bit OS. Use a current Docker Engine (28 or newer), Compose v2 and a regular user with Docker access. For an existing installation, read [Upgrading](SECURITY.md#upgrading) first. The original v1.0.0 tag used different defaults.

**1. Get the code.** If you already have the project, open the folder that contains `compose.yaml`. Otherwise, clone it with a GitHub account that has access.

```sh
git clone https://github.com/byaxo/multiuse-webchat.git
cd multiuse-webchat
```

**2. Prepare storage.** Run the following in the project folder. Use a new directory for the chat. The commands create private storage and show your numeric user and group IDs.

```sh
umask 077
cp .env.example .env
mkdir -p data
chmod 700 data
sh scripts/create-key.sh
id -u
id -g
```

**Keep a separate, secure backup of `secrets/sqlite.key`.** Losing it can make the database unreadable. Compose mounts the key read-only. SQLite and its write-ahead log are encrypted. Uploaded files, avatars, configuration and older backups need separate protection. The server can read messages.

Edit `.env`. Set `CHAT_UID` to the result of `id -u` and `CHAT_GID` to the result of `id -g`. Both must be nonzero. The container runs as this user and needs write access to `data/`. Keep `ALLOW_REGISTER=false`. If you want different starting channels or a different admin name, edit `rooms.json` and `admins.json` now.

**3. Build the image and create the administrator.**

```sh
docker compose config --quiet
docker compose build
docker compose run --rm --no-deps chat node scripts/setup.js
```

Run the setup command in a private terminal. It displays the username (`admin` by default) and a unique temporary password **once**. Copy it to a password manager. Running setup again leaves existing accounts untouched. If you lose the password, see [account recovery](SECURITY.md#account-recovery).

**4. Start the chat and check its status.**

```sh
docker compose up -d --wait
docker compose ps
curl -fsS http://127.0.0.1:3000/healthz
```

Expect `healthy` in the status and `ok` from the last command. If you changed `PORT`, use that port instead. If startup fails, check `docker compose logs --tail=50 chat` and confirm that the owner of `data/` matches the IDs in `.env`. Never make this directory world-writable.

**5. Sign in privately.** Open [the local chat](http://127.0.0.1:3000) on the Docker host. For a remote server, run the following on your own computer, replacing `user@server` with your SSH login. Keep the terminal open and visit [the forwarded port](http://127.0.0.1:3300).

```sh
ssh -N -L 3300:127.0.0.1:3000 user@server
```

Enter the temporary password, then enter it again and choose a new one. New passwords need at least 15 characters and must fit in 72 UTF-8 bytes. Accented letters and emoji can take several bytes.

**6. Choose who can join.** Keep the port local. Before sharing the chat over the internet, configure [HTTPS and a reverse proxy](SECURITY.md#https). For one trusted proxy on the same host, set `TRUST_PROXY=1` and `PUBLIC_ORIGIN=https://chat.example.com` with your real domain and no trailing slash. Apply changes with `docker compose up -d --build --wait`.

### Run directly with Node.js

With Node.js 22.9+ in the 22.x series or Node.js 24 and npm, start in a fresh project folder and run the commands below as a regular user. Use the same first sign-in steps. Pick one runtime per data directory.

```sh
npm ci
npm run db:key
npm run setup
npm start
```

### Upgrading an existing chat to 1.1

**Do not run setup on an existing community.** With the old version still installed, stop the chat with `docker compose stop chat`. Back up all of `data/` (including uploads and SQLite sidecars), `.env`, `admins.json` and `rooms.json` outside the repository. Check that you can restore them. Then update the code, keep your private configuration and check [ownership and access](SECURITY.md#upgrading).

If you already use an encrypted database, keep the original key and run `docker compose up -d --build --wait` after updating the code. The app adds any missing columns and tables on startup, including those for voice notes, custom emoji and read positions. Older messages start as read. Skip the conversion below.

For an **unencrypted** database, run these steps as the non-root owner of `data/`. Stop at the first error. Create the key only once. If you already have the key, skip the first command.

```sh
sh scripts/create-key.sh
docker compose build
docker compose run --rm --no-deps chat node scripts/encrypt-db.js
docker compose up -d --wait
```

For a native install, stop Node.js and run `npm ci`, `npm run db:key`, `npm run db:encrypt` and `npm start` in order. With an already encrypted database, keep its original key and skip key generation and conversion. Check sign-in, permissions and message history before reopening the chat.

### Invite your group

Registration is closed by default. To require a shared invitation code, set `ALLOW_REGISTER=true` and choose a long, random value for `INVITE_CODE`, then recreate the container. Leaving the code empty with registration enabled allows anyone who can reach the site to register. To keep registration closed, add each account from the terminal.

```sh
docker compose exec chat node scripts/adduser.js sam
```

With Node.js, run `npm run adduser -- sam`. Replace `sam` with the username and enter the password when prompted. **If the account exists, this changes its password and revokes its sessions.** Restart the service to close any live connections.

New members start in **General**. Open **Admin → Members and channel access** to give someone access to **Announcements**, **Projects** or **Off-topic**. Anyone with access can post in Announcements, too.

### Everyday use

- Type `@` and choose a name, or write `@"sam"`. Use `@everyone` to mention the whole channel.
- Open the three-dot menu to reply or react. Admins can also pin messages. Click the pin in the header to see them all.
- Share images, see who’s online or typing, and use the bell to choose alerts for channels and mentions. Select **Turn on notifications** in each browser to get them even when the chat is closed. See [push notifications](#push-notifications). Click your avatar to edit your profile or change your password.
- Select the smiley beside **GIF** to search for emoji and add them to your message. Admins can upload their own in **Admin → Custom emoji** (JPG, PNG, GIF or WebP up to 512 KB, animated or still, 200 at most). Everyone can use them in messages and reactions. While you type, they look like `:party_cat:`.
- Each channel shows how many messages you have not read. The count stays after a reload and is shared across your devices. When you open the channel, a **New messages** line marks where you left off.
- Open **Members** in the header to search by name or @username. Signed-in users can see who is online, away or offline and when each person was last active. You only see the current channel if you have access to it.
- Tap the microphone, record for up to two minutes, then select **Stop** to listen before sending. You can discard the recording. Recording requires HTTPS or localhost and microphone permission. WAV files in `data/uploads/` are outside the encrypted database. Protect this folder and its backups.
- Deleting your own message leaves a marker. Admins can remove messages permanently, suspend accounts and reset passwords.

### Settings

The [example configuration](.env.example) lists the available settings. Keep `.env` out of Git. After editing it, run `docker compose up -d --build` or restart Node.js.

| Setting | Default | What it controls |
| --- | --- | --- |
| `APP_NAME` | `multiuse-chat` | Name on the sign-in page, in the sidebar and in the browser tab |
| `PORT` | `3000` | Port on the host |
| `ALLOW_REGISTER` | `false` | Whether visitors can create accounts |
| `INVITE_CODE` | Empty | Reusable registration code |
| `CHAT_UID` / `CHAT_GID` | `1000` / `1000` | Non-root Linux user and group that own the data directory |
| `PUBLIC_ORIGIN` | Unset | Exact HTTPS site address when using a reverse proxy |
| `PUSH_CONTACT` | `PUBLIC_ORIGIN` | Operator contact for push services, as `mailto:you@example.com` or an HTTPS URL |
| `MAX_UPLOAD_MB` | `10` | Size limit per chat image, in MB |
| `MAX_PROFILE_IMAGE_MB` | `5` | Size limit per avatar, in MB |
| `GIPHY_API_KEY` | Empty | Optional [GIPHY browser key](https://developers.giphy.com/docs/api/) visible to signed-in users |
| `TRUST_PROXY` | `false` | Number of trusted proxy hops, if any |

To change the look, replace the [logo](public/logo.svg) or edit the colors in [style.css](public/style.css). Frosted Glass UI takes inspiration from Apple’s Liquid Glass. Use the sliders icon beside the light and dark mode switch to adjust the background blur from 0 to 40 px. Your browser remembers the setting. **Reset** brings it back to 16 px.

Choose one of five presets or **Plain**. **Add image** saves a copy of a JPG, PNG or WebP (up to 8 MB) in this browser for your account. You can keep up to 12 photos. **Remove selected** deletes the local copy of a photo or hides a preset. **Restore presets** brings back hidden presets. Photos stay on this device and disappear if you clear the site’s storage.

Edit [rooms.json](rooms.json) before the first start. After that, manage channels in **Admin**. Disabling a channel keeps its history but clears access grants. Deleting it erases the history. If General is unavailable, new members join the first active channel, if there is one.

List administrator usernames in [admins.json](admins.json) and restart the service. Check who owns each username first. The first entry sets the initial admin name on a fresh install. All listed names are reserved during registration.

### Push notifications

Members can get notifications with the chat closed. The server needs:

- **HTTPS.** Browsers only allow push on a trusted HTTPS address (or localhost). See [SECURITY.md](SECURITY.md#https).
- **A contact.** Push services ask who runs the server. `PUBLIC_ORIGIN` is used if it is set. Otherwise set `PUSH_CONTACT`. With neither, notifications only work while the chat is open.
- **Outgoing HTTPS** (port 443) to `fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com` and `*.notify.windows.com`.

There are no keys to create. The server generates its VAPID key pair on the first start and keeps it in the encrypted database, so your normal backup covers it.

Each person opens the bell, selects **Turn on notifications** and chooses channels. Mentions are on by default. The same button turns them off for that browser. On iPhone and iPad (16.4 or later), first use **Share → Add to Home Screen** and open the chat from the new icon. Signing out stops notifications in that browser until the same person signs in again. They also stop after 30 days without opening the chat.

### Backups and development

Run one server per `data/` directory. Before upgrading, stop it and back up the entire directory, including SQLite, sessions, images and avatars, along with your private settings. Keep backups outside the repository and test restores separately. See [SECURITY.md](SECURITY.md) before connecting a reverse proxy. Check the server at `/healthz`.

Run `npm ci` and `npm test` to test with temporary databases. To check desktop and mobile layouts, set `BROWSER_PATH` to a Chromium-based browser executable and run `npm run test:browser`. Add `-- --preview` to refresh the screenshot.

[GitHub Actions](.github/workflows/checks.yml) runs the tests on Node.js 22 and 24 and starts the Docker container. The emoji picker uses [Unicode Emoji 17.0](https://unicode.org/Public/17.0.0/emoji/emoji-test.txt) under the [Unicode license](src/UNICODE-LICENSE.txt). Your device determines how the emoji look.

[English](#english) · [Español](#español) · [Català](#català)

---

## Español

**multiuse-chat** es un chat que puedes alojar en tu propio servidor para hablar con tu grupo de amigos, tu asociación o tu equipo de trabajo. Funciona en el navegador, tanto en el móvil como en el ordenador. Todo el chat se ejecuta en un único proceso de Node.js y el historial se guarda en SQLite.

La conversación de la captura es ficticia. Al instalar el chat tendrás una cuenta de administrador y cuatro canales vacíos.

### Instalación con Docker Compose

Estos pasos son para una **instalación nueva desde la rama principal** en Linux, incluida una Raspberry Pi con sistema de 64 bits. Necesitas Docker Engine 28 o posterior, Compose v2 y una cuenta sin privilegios de administrador que pueda usar Docker. Si ya tienes datos, consulta primero la [guía de actualización](SECURITY.md#upgrading). La etiqueta original v1.0.0 tiene otros valores por defecto.

**1. Descarga el proyecto.** Si ya tienes el código, abre una terminal en la carpeta donde está `compose.yaml`. Si lo vas a clonar, usa una cuenta de GitHub con acceso al repositorio.

```sh
git clone https://github.com/byaxo/multiuse-webchat.git
cd multiuse-webchat
```

**2. Prepara la carpeta de datos.** Ejecuta estos comandos en la carpeta del proyecto. Crean un directorio privado y muestran los identificadores numéricos de tu usuario y tu grupo.

```sh
umask 077
cp .env.example .env
mkdir -p data
chmod 700 data
sh scripts/create-key.sh
id -u
id -g
```

**Guarda una copia segura de `secrets/sqlite.key` por separado.** Si pierdes la clave, podrías perder el acceso a la base de datos. Compose la monta en modo de solo lectura. Se cifran SQLite y su registro de escritura anticipada (WAL). Los adjuntos, los avatares, la configuración y las copias anteriores requieren protección aparte. El servidor puede leer los mensajes.

Edita `.env`. Pon el resultado de `id -u` en `CHAT_UID` y el de `id -g` en `CHAT_GID`. Ambos deben ser distintos de cero. El contenedor se ejecutará con esos permisos y necesita poder escribir en `data/`. Deja `ALLOW_REGISTER=false`. Si quieres cambiar los canales iniciales o el nombre del administrador, edita ahora `rooms.json` y `admins.json`.

**3. Construye la imagen y crea el administrador.**

```sh
docker compose config --quiet
docker compose build
docker compose run --rm --no-deps chat node scripts/setup.js
```

Ejecuta la preparación en una terminal privada. Verás el usuario (`admin` por defecto) y una contraseña temporal aleatoria que se muestra **una sola vez**. Guárdala en un gestor de contraseñas. Si repites el comando, se respetan las cuentas existentes. Si la pierdes, consulta cómo [recuperar la cuenta](SECURITY.md#account-recovery).

**4. Arranca el chat y comprueba su estado.**

```sh
docker compose up -d --wait
docker compose ps
curl -fsS http://127.0.0.1:3000/healthz
```

El estado debería indicar `healthy` y el último comando debería devolver `ok`. Si has cambiado `PORT`, usa ese puerto. Si no arranca, consulta `docker compose logs --tail=50 chat` y comprueba que el propietario de `data/` coincida con los identificadores de `.env`. Evita dar permisos de escritura a todo el mundo.

**5. Inicia sesión en privado.** Abre [el chat local](http://127.0.0.1:3000) en el equipo donde se ejecuta Docker. Si lo has instalado en un servidor remoto, ejecuta el siguiente comando en tu ordenador. Sustituye `user@server` por tu usuario y servidor SSH. Deja la terminal abierta y entra por [el puerto del túnel](http://127.0.0.1:3300).

```sh
ssh -N -L 3300:127.0.0.1:3000 user@server
```

Inicia sesión con la contraseña temporal. Vuelve a escribirla y elige una nueva de al menos 15 caracteres y un máximo de 72 bytes en UTF-8. Las letras con tilde y los emojis pueden ocupar varios bytes.

**6. Decide quién puede entrar.** Mantén el puerto limitado al equipo local. Antes de compartir el chat por internet, configura [HTTPS y el proxy inverso](SECURITY.md#https). Si hay un único proxy de confianza en el mismo equipo, usa `TRUST_PROXY=1` y `PUBLIC_ORIGIN=https://chat.example.com` con tu dominio real, sin barra al final. Aplica los cambios con `docker compose up -d --build --wait`.

### Instalación directa con Node.js

Con Node.js 22.x a partir de la versión 22.9 o Node.js 24 y npm, ejecuta estos comandos en una copia nueva del proyecto con un usuario sin privilegios de administrador. Sigue los mismos pasos para iniciar sesión. Usa un único proceso por carpeta de datos.

```sh
npm ci
npm run db:key
npm run setup
npm start
```

### Actualizar un chat existente a la versión 1.1

**Si ya tienes una comunidad, omite la creación del administrador.** Antes de cambiar de versión, para el chat con `docker compose stop chat`. Guarda fuera del repositorio toda la carpeta `data/` (incluidos los adjuntos y los archivos auxiliares de SQLite), `.env`, `admins.json` y `rooms.json`. Comprueba que puedes restaurarlos. Después actualiza el código, conserva tu configuración privada y revisa [los permisos y el acceso](SECURITY.md#upgrading).

Si la base de datos ya está cifrada, conserva la clave original y ejecuta `docker compose up -d --build --wait` tras actualizar el código. Al arrancar, la aplicación añade las columnas y tablas que falten, incluidas las de notas de voz, emojis propios y mensajes leídos. Los mensajes anteriores aparecen como leídos. Omite la conversión que se describe a continuación.

Si la base está **sin cifrar**, ejecuta estos pasos con el usuario sin privilegios que sea propietario de `data/`. Detente si falla alguna orden. La clave se crea una sola vez. Si ya la tienes, omite la primera orden.

```sh
sh scripts/create-key.sh
docker compose build
docker compose run --rm --no-deps chat node scripts/encrypt-db.js
docker compose up -d --wait
```

Si usas Node.js directamente, para el servidor y ejecuta `npm ci`, `npm run db:key`, `npm run db:encrypt` y `npm start`, en ese orden. Si la base ya está cifrada, conserva la clave original y omite la generación de la clave y la conversión. Comprueba el inicio de sesión, los permisos y el historial antes de abrir el chat.

### Cómo invitar a tu grupo

El registro está cerrado por defecto. Si prefieres usar invitaciones, configura `ALLOW_REGISTER=true`, asigna un código largo y aleatorio a `INVITE_CODE` y vuelve a crear el contenedor. Si activas el registro y dejas el código vacío, cualquiera que pueda abrir la web podrá registrarse. Para mantenerlo cerrado, crea las cuentas desde la terminal.

```sh
docker compose exec chat node scripts/adduser.js sam
```

Con Node.js, ejecuta `npm run adduser -- sam`. Sustituye `sam` por el nombre de usuario y escribe la contraseña cuando te la pida. **Si la cuenta ya existe, el comando cambia la contraseña y revoca las sesiones.** Reinicia el servicio para cerrar las conexiones que sigan abiertas.

Al registrarse, cada persona entra en **General**. En **Admin → Members and channel access** puedes darle acceso a **Announcements**, **Projects** u **Off-topic**. En Announcements puede escribir cualquier miembro que tenga acceso al canal.

### Uso diario

- Escribe `@` y elige un nombre o escribe directamente `@"sam"`. Con `@everyone` mencionas a todo el canal.
- Abre el menú de los tres puntos para responder o reaccionar. Los administradores también pueden fijar mensajes. El icono de la chincheta abre la lista de mensajes fijados en ese canal.
- Puedes compartir imágenes y ver quién está en línea o escribiendo. Pulsa la campana para elegir qué avisos quieres recibir por canal o por mención. Pulsa **Turn on notifications** en cada navegador para recibirlos también con el chat cerrado. Consulta [avisos push](#avisos-push). Desde tu avatar puedes editar el perfil o cambiar la contraseña.
- Pulsa la carita que hay junto a **GIF** para buscar emojis y añadirlos al mensaje. Los administradores pueden subir los suyos en **Admin → Custom emoji** (JPG, PNG, GIF o WebP de hasta 512 KB, fijos o animados, con un máximo de 200). Todo el mundo puede usarlos en mensajes y reacciones. Mientras escribes se ven como `:party_cat:`.
- Cada canal muestra cuántos mensajes te quedan por leer. El contador se mantiene al recargar y es el mismo en todos tus dispositivos. Al abrir el canal, la línea **New messages** indica dónde lo dejaste.
- Abre **Members** en la cabecera y busca por nombre o @usuario. Quienes hayan iniciado sesión pueden ver quién está en línea, ausente o desconectado y cuándo estuvo activo por última vez. Solo verás el canal actual si tienes acceso a él.
- Pulsa el micrófono, graba hasta dos minutos y pulsa **Stop** para escuchar la grabación antes de enviarla. También puedes descartarla. Para grabar necesitas HTTPS o localhost y permiso para usar el micrófono. Los archivos WAV se guardan en `data/uploads/`, fuera de la base de datos cifrada. Protege esa carpeta y sus copias de seguridad.
- Al borrar un mensaje propio queda una marca. Los administradores pueden eliminar mensajes de forma permanente, suspender cuentas y restablecer contraseñas.

### Configuración

El [archivo de ejemplo](.env.example) recoge los ajustes disponibles. Mantén `.env` fuera de Git. Después de editarlo, ejecuta `docker compose up -d --build` o reinicia Node.js.

| Variable | Valor por defecto | Para qué sirve |
| --- | --- | --- |
| `APP_NAME` | `multiuse-chat` | Nombre que aparece al iniciar sesión, en la barra lateral y en la pestaña del navegador |
| `PORT` | `3000` | Puerto del equipo anfitrión |
| `ALLOW_REGISTER` | `false` | Permite que los visitantes creen cuentas |
| `INVITE_CODE` | Vacío | Código reutilizable para registrarse |
| `CHAT_UID` / `CHAT_GID` | `1000` / `1000` | Usuario y grupo de Linux propietarios de los datos, sin privilegios de root |
| `PUBLIC_ORIGIN` | Vacío | Dirección HTTPS exacta de la web si usas un proxy inverso |
| `PUSH_CONTACT` | `PUBLIC_ORIGIN` | Contacto del responsable para los servicios push, como `mailto:tu@example.com` o una URL HTTPS |
| `MAX_UPLOAD_MB` | `10` | Tamaño máximo de cada imagen del chat, en MB |
| `MAX_PROFILE_IMAGE_MB` | `5` | Tamaño máximo de cada avatar, en MB |
| `GIPHY_API_KEY` | Vacío | [Clave de GIPHY para el navegador](https://developers.giphy.com/docs/api/), opcional y visible para quienes hayan iniciado sesión |
| `TRUST_PROXY` | `false` | Número de proxies de confianza por los que pasa cada petición |

Para personalizar la interfaz, sustituye el [logotipo](public/logo.svg) o edita los colores en [style.css](public/style.css). Frosted Glass UI se inspira en Liquid Glass de Apple. Pulsa el icono de los deslizadores junto al interruptor de tema claro y oscuro para ajustar el desenfoque del fondo entre 0 y 40 px. El navegador recuerda tu elección. Con **Reset** vuelves a los 16 px iniciales.

Elige uno de los cinco fondos predeterminados o **Plain** para un fondo liso. **Add image** guarda una copia de una imagen JPG, PNG o WebP de hasta 8 MB en este navegador para tu cuenta. Puedes guardar hasta 12 fotos. **Remove selected** elimina la copia local de la foto u oculta el fondo predeterminado. **Restore presets** recupera los fondos ocultos. Las fotos se quedan en este dispositivo y se pierden si borras los datos del sitio.

Puedes editar [rooms.json](rooms.json) antes del primer arranque. A partir de entonces, gestiona los canales desde **Admin**. Desactivar un canal conserva el historial y retira los permisos de acceso. Eliminarlo borra el historial. Si General no está disponible, los nuevos miembros entran en el primer canal activo, si lo hay.

Para dar permisos de administrador, comprueba a quién pertenece cada cuenta, añade los nombres de usuario en [admins.json](admins.json) y reinicia el servicio. En una instalación nueva, el primer nombre de la lista será el del administrador inicial. Nadie puede registrarse con un nombre de la lista.

### Avisos push

Los miembros pueden recibir avisos con el chat cerrado. El servidor necesita:

- **HTTPS.** Los navegadores solo permiten avisos push en una dirección HTTPS de confianza (o en localhost). Consulta [SECURITY.md](SECURITY.md#https).
- **Un contacto.** Los servicios push piden saber quién gestiona el servidor. Si has definido `PUBLIC_ORIGIN`, se usa esa dirección. Si no, define `PUSH_CONTACT`. Sin ninguno de los dos, los avisos solo funcionan con el chat abierto.
- **Salida HTTPS** (puerto 443) hacia `fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com` y `*.notify.windows.com`.

No tienes que crear ninguna clave. El servidor genera su par de claves VAPID en el primer arranque y lo guarda en la base de datos cifrada, así que tu copia de seguridad habitual ya lo incluye.

Cada persona abre la campana, pulsa **Turn on notifications** y elige canales. Las menciones vienen activadas. El mismo botón desactiva los avisos en ese navegador. En iPhone y iPad (16.4 o posterior), primero hay que usar **Compartir → Añadir a pantalla de inicio** y abrir el chat desde el nuevo icono. Al cerrar sesión, los avisos se detienen en ese navegador hasta que la misma persona vuelva a entrar. También se detienen tras 30 días sin abrir el chat.

### Copias de seguridad y desarrollo

Usa una sola instancia del servidor por cada carpeta `data/`. Antes de actualizar, detén el servicio y guarda una copia de la configuración privada y de toda la carpeta `data/`. Ahí se guardan la base de datos SQLite, las sesiones, las imágenes y los avatares. Guarda las copias fuera del repositorio y prueba a restaurarlas en otra carpeta. Consulta [SECURITY.md](SECURITY.md) antes de configurar un proxy inverso. Puedes comprobar el estado del servidor en `/healthz`.

Ejecuta `npm ci` y `npm test` para hacer las pruebas con bases de datos temporales. Para revisar la interfaz en ordenador y móvil, indica en `BROWSER_PATH` la ruta al ejecutable de un navegador basado en Chromium y ejecuta `npm run test:browser`. Añade `-- --preview` para actualizar la captura.

[GitHub Actions](.github/workflows/checks.yml) ejecuta las pruebas con Node.js 22 y 24 y arranca el contenedor de Docker. El selector de emojis usa [Unicode Emoji 17.0](https://unicode.org/Public/17.0.0/emoji/emoji-test.txt) bajo la [licencia de Unicode](src/UNICODE-LICENSE.txt). El aspecto de los emojis depende del dispositivo.

[English](#english) · [Español](#español) · [Català](#català)

---

## Català

**multiuse-chat** és un xat que pots allotjar al teu servidor per parlar amb la colla, amb la gent de l’associació o amb l’equip de feina. Funciona al navegador, tant al mòbil com a l’ordinador. Un sol procés de Node.js gestiona el xat i desa l’historial a SQLite.

La conversa de la captura és un exemple. Quan instal·lis el xat, hi trobaràs un compte d’administrador i quatre canals buits.

### Instal·lació amb Docker Compose

Aquests passos són per a una **instal·lació nova des de la branca principal** en Linux, també en una Raspberry Pi amb sistema de 64 bits. Necessites Docker Engine 28 o posterior, Compose v2 i un compte sense privilegis d’administrador que pugui fer servir Docker. Si ja tens dades, consulta primer la [guia d’actualització](SECURITY.md#upgrading). L’etiqueta original v1.0.0 té uns altres valors per defecte.

**1. Descarrega el projecte.** Si ja tens el codi, obre un terminal a la carpeta on hi ha `compose.yaml`. Si el vols clonar, fes servir un compte de GitHub amb accés al repositori.

```sh
git clone https://github.com/byaxo/multiuse-webchat.git
cd multiuse-webchat
```

**2. Prepara la carpeta de dades.** Executa aquestes ordres a la carpeta del projecte. Creen un directori privat i mostren els identificadors numèrics del teu usuari i del teu grup.

```sh
umask 077
cp .env.example .env
mkdir -p data
chmod 700 data
sh scripts/create-key.sh
id -u
id -g
```

**Desa una còpia segura de `secrets/sqlite.key` per separat.** Si perds la clau, pots perdre l’accés a la base de dades. Compose la munta en mode de només lectura. Es xifren SQLite i el registre d’escriptura anticipada (WAL). Els fitxers adjunts, els avatars, la configuració i les còpies anteriors necessiten protecció a part. El servidor pot llegir els missatges.

Edita `.env`. Posa el resultat d’`id -u` a `CHAT_UID` i el d’`id -g` a `CHAT_GID`. Cap dels dos pot ser zero. El contenidor s’executarà amb aquests permisos i ha de poder escriure a `data/`. Deixa `ALLOW_REGISTER=false`. Si vols canviar els canals inicials o el nom de l’administrador, edita ara `rooms.json` i `admins.json`.

**3. Construeix la imatge i crea l’administrador.**

```sh
docker compose config --quiet
docker compose build
docker compose run --rm --no-deps chat node scripts/setup.js
```

Fes la preparació en un terminal privat. Hi veuràs el nom d’usuari (`admin` per defecte) i una contrasenya temporal aleatòria que es mostra **una sola vegada**. Desa-la en un gestor de contrasenyes. Si repeteixes l’ordre, es respecten els comptes existents. Si la perds, consulta com pots [recuperar el compte](SECURITY.md#account-recovery).

**4. Engega el xat i comprova’n l’estat.**

```sh
docker compose up -d --wait
docker compose ps
curl -fsS http://127.0.0.1:3000/healthz
```

L’estat hauria d’indicar `healthy` i l’última ordre hauria de retornar `ok`. Si has canviat `PORT`, fes servir el port que hagis triat. Si no arrenca, consulta `docker compose logs --tail=50 chat` i comprova que el propietari de `data/` coincideixi amb els identificadors de `.env`. Evita donar permisos d’escriptura a tothom.

**5. Inicia la sessió en privat.** Obre [el xat local](http://127.0.0.1:3000) a l’equip on s’executa Docker. Si l’has instal·lat en un servidor remot, executa l’ordre següent al teu ordinador. Substitueix `user@server` pel teu usuari i servidor SSH. Deixa el terminal obert i entra pel [port del túnel](http://127.0.0.1:3300).

```sh
ssh -N -L 3300:127.0.0.1:3000 user@server
```

Inicia la sessió amb la contrasenya temporal. Torna a escriure-la i tria’n una de nova d’almenys 15 caràcters i un màxim de 72 bytes en UTF-8. Les lletres accentuades i els emojis poden ocupar diversos bytes.

**6. Decideix qui hi pot entrar.** Mantén el port restringit a l’equip local. Abans de compartir el xat per internet, configura [HTTPS i el servidor intermediari invers](SECURITY.md#https). Si només tens un intermediari de confiança al mateix equip, fes servir `TRUST_PROXY=1` i `PUBLIC_ORIGIN=https://chat.example.com` amb el teu domini real, sense barra al final. Aplica els canvis amb `docker compose up -d --build --wait`.

### Instal·lació directa amb Node.js

Amb Node.js 22.x a partir de la versió 22.9 o Node.js 24 i npm, executa aquestes ordres en una còpia nova del projecte amb un usuari sense privilegis d’administrador. Segueix els mateixos passos per iniciar la sessió. Fes servir un sol procés per carpeta de dades.

```sh
npm ci
npm run db:key
npm run setup
npm start
```

### Actualitzar un xat existent a la versió 1.1

**Si ja tens una comunitat, omet la creació de l’administrador.** Abans de canviar de versió, atura el xat amb `docker compose stop chat`. Desa fora del repositori tota la carpeta `data/` (inclosos els fitxers adjunts i els auxiliars de SQLite), `.env`, `admins.json` i `rooms.json`. Comprova que els pots restaurar. Després actualitza el codi, conserva la configuració privada i revisa [els permisos i l’accés](SECURITY.md#upgrading).

Si la base de dades ja està xifrada, conserva la clau original i executa `docker compose up -d --build --wait` després d’actualitzar el codi. En arrencar, l’aplicació afegeix les columnes i taules que faltin, incloses les de notes de veu, emojis propis i missatges llegits. Els missatges anteriors apareixen com a llegits. Omet la conversió que es descriu a continuació.

Si la base de dades està **sense xifrar**, executa aquestes ordres amb l’usuari sense privilegis que sigui propietari de `data/`. Atura’t si falla cap ordre. La clau es crea una sola vegada. Si ja la tens, omet la primera ordre.

```sh
sh scripts/create-key.sh
docker compose build
docker compose run --rm --no-deps chat node scripts/encrypt-db.js
docker compose up -d --wait
```

Si fas servir Node.js directament, atura el servidor i executa `npm ci`, `npm run db:key`, `npm run db:encrypt` i `npm start`, en aquest ordre. Si la base de dades ja està xifrada, conserva la clau original i omet la generació de la clau i la conversió. Comprova l’inici de sessió, els permisos i l’historial abans d’obrir el xat.

### Com convidar el teu grup

El registre és tancat per defecte. Si prefereixes fer servir invitacions, configura `ALLOW_REGISTER=true`, assigna un codi llarg i aleatori a `INVITE_CODE` i torna a crear el contenidor. Si actives el registre i deixes el codi buit, tothom qui pugui obrir el web es podrà registrar. Per mantenir-lo tancat, crea els comptes des del terminal.

```sh
docker compose exec chat node scripts/adduser.js sam
```

Amb Node.js, executa `npm run adduser -- sam`. Substitueix `sam` pel nom d’usuari i escriu la contrasenya quan te la demani. **Si el compte ja existeix, l’ordre canvia la contrasenya i revoca les sessions.** Reinicia el servei per tancar les connexions que quedin obertes.

Quan algú es registra, entra a **General**. Des d’**Admin → Members and channel access** li pots donar accés a **Announcements**, **Projects** o **Off-topic**. Tothom qui tingui accés a Announcements hi pot escriure.

### Ús diari

- Escriu `@` i tria un nom o escriu directament `@"sam"`. Amb `@everyone` menciones tothom del canal.
- Obre el menú dels tres punts per respondre o reaccionar a un missatge. Els administradors també poden fixar missatges. La icona de la xinxeta obre la llista de missatges fixats al canal.
- Pots compartir imatges i veure qui està en línia o qui està escrivint. Prem la campana per triar quins avisos vols rebre per canal o per menció. Prem **Turn on notifications** a cada navegador per rebre’ls també amb el xat tancat. Consulta [avisos push](#avisos-push-1). Des del teu avatar pots editar el perfil o canviar la contrasenya.
- Prem la careta que hi ha al costat de **GIF** per cercar emojis i afegir-los al missatge. Els administradors poden pujar els seus a **Admin → Custom emoji** (JPG, PNG, GIF o WebP de fins a 512 KB, fixos o animats, amb un màxim de 200). Tothom els pot fer servir en missatges i reaccions. Mentre escrius es veuen com a `:party_cat:`.
- Cada canal mostra quants missatges et queden per llegir. El comptador es manté quan recarregues la pàgina i és el mateix a tots els teus dispositius. Quan obres el canal, la línia **New messages** indica on ho vas deixar.
- Obre **Members** a la capçalera i cerca per nom o @usuari. Les persones que han iniciat sessió poden veure qui està en línia, absent o desconnectat i quan ha estat actiu cada membre per darrera vegada. Només veuràs el canal actual si hi tens accés.
- Prem el micròfon, grava fins a dos minuts i prem **Stop** per escoltar la gravació abans d’enviar-la. També la pots descartar. Per gravar cal HTTPS o localhost i permís per fer servir el micròfon. Els fitxers WAV es desen a `data/uploads/`, fora de la base de dades xifrada. Protegeix aquesta carpeta i les còpies de seguretat.
- Quan esborres un missatge teu, en queda una marca. Els administradors poden suprimir missatges definitivament, suspendre comptes i restablir contrasenyes.

### Configuració

El [fitxer d’exemple](.env.example) recull els paràmetres disponibles. Mantén `.env` fora de Git. Després d’editar-lo, executa `docker compose up -d --build` o reinicia Node.js.

| Variable | Valor per defecte | Per a què serveix |
| --- | --- | --- |
| `APP_NAME` | `multiuse-chat` | Nom que es mostra en iniciar la sessió, a la barra lateral i a la pestanya del navegador |
| `PORT` | `3000` | Port de l’equip amfitrió |
| `ALLOW_REGISTER` | `false` | Permet que els visitants creïn comptes |
| `INVITE_CODE` | Buit | Codi reutilitzable per registrar-se |
| `CHAT_UID` / `CHAT_GID` | `1000` / `1000` | Usuari i grup de Linux propietaris de les dades, sense privilegis de root |
| `PUBLIC_ORIGIN` | Buit | Adreça HTTPS exacta del web si fas servir un servidor intermediari invers |
| `PUSH_CONTACT` | `PUBLIC_ORIGIN` | Contacte del responsable per als serveis push, com ara `mailto:tu@example.com` o un URL HTTPS |
| `MAX_UPLOAD_MB` | `10` | Mida màxima de cada imatge del xat, en MB |
| `MAX_PROFILE_IMAGE_MB` | `5` | Mida màxima de cada avatar, en MB |
| `GIPHY_API_KEY` | Buit | [Clau de GIPHY per al navegador](https://developers.giphy.com/docs/api/), opcional i visible per a qui hagi iniciat la sessió |
| `TRUST_PROXY` | `false` | Nombre de servidors intermediaris de confiança pels quals passa cada petició |

Pots substituir el [logotip](public/logo.svg) o editar els colors a [style.css](public/style.css). La interfície Frosted Glass UI s’inspira en el disseny Liquid Glass d’Apple. Prem la icona dels controls lliscants al costat de l’interruptor del tema clar i fosc per ajustar el desenfocament del fons entre 0 i 40 px. El navegador recorda la teva tria. Amb **Reset** tornes als 16 px inicials.

Tria un dels cinc fons predeterminats o **Plain** per tenir un fons llis. **Add image** desa una còpia d’una imatge JPG, PNG o WebP de fins a 8 MB en aquest navegador per al teu compte. Hi pots desar fins a 12 fotos. **Remove selected** elimina la còpia local de la foto o amaga el fons predeterminat. **Restore presets** recupera els fons amagats. Les fotos es queden en aquest dispositiu i es perden si esborres les dades del lloc.

Pots editar [rooms.json](rooms.json) abans de la primera arrencada. A partir d’aleshores, gestiona els canals des d’**Admin**. Si desactives un canal, es conserva l’historial i es retiren els permisos d’accés. Si l’elimines, se n’esborra l’historial. Si General no està disponible, els nous membres entren al primer canal actiu, si n’hi ha algun.

Per afegir administradors, comprova de qui és cada compte, escriu els noms d’usuari a [admins.json](admins.json) i reinicia el servei. En una instal·lació nova, el primer nom de la llista serà el de l’administrador inicial. Els noms de la llista queden reservats i no es poden fer servir per registrar-se.

### Avisos push

Els membres poden rebre avisos amb el xat tancat. El servidor necessita:

- **HTTPS.** Els navegadors només permeten avisos push en una adreça HTTPS de confiança (o a localhost). Consulta [SECURITY.md](SECURITY.md#https).
- **Un contacte.** Els serveis push demanen saber qui gestiona el servidor. Si has definit `PUBLIC_ORIGIN`, es fa servir aquesta adreça. Si no, defineix `PUSH_CONTACT`. Sense cap dels dos, els avisos només funcionen amb el xat obert.
- **Sortida HTTPS** (port 443) cap a `fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com` i `*.notify.windows.com`.

No cal crear cap clau. El servidor genera el seu parell de claus VAPID en la primera arrencada i el desa a la base de dades xifrada, de manera que la còpia de seguretat habitual ja l’inclou.

Cada persona obre la campana, prem **Turn on notifications** i tria canals. Les mencions estan activades per defecte. El mateix botó desactiva els avisos en aquell navegador. A l’iPhone i l’iPad (16.4 o posterior), primer cal fer servir **Compartir → Afegir a la pantalla d’inici** i obrir el xat des de la icona nova. En tancar la sessió, els avisos s’aturen en aquell navegador fins que la mateixa persona hi torni a entrar. També s’aturen després de 30 dies sense obrir el xat.

### Còpies de seguretat i desenvolupament

Fes servir una sola instància del servidor per cada carpeta `data/`. Abans d’actualitzar el xat, atura el servei i fes una còpia de la configuració privada i de tota la carpeta `data/`. Hi trobaràs la base de dades SQLite, les sessions, les imatges i els avatars. Desa les còpies fora del repositori i prova de restaurar-les en una altra carpeta. Consulta [SECURITY.md](SECURITY.md) abans de configurar un servidor intermediari invers. Pots comprovar l’estat del servidor a `/healthz`.

Executa `npm ci` i `npm test` per fer les proves amb bases de dades temporals. Per revisar la interfície a l’ordinador i al mòbil, indica a `BROWSER_PATH` el camí de l’executable d’un navegador basat en Chromium i executa `npm run test:browser`. Afegeix-hi `-- --preview` per actualitzar la captura.

[GitHub Actions](.github/workflows/checks.yml) executa les proves amb Node.js 22 i 24 i engega el contenidor de Docker. El selector d’emojis fa servir [Unicode Emoji 17.0](https://unicode.org/Public/17.0.0/emoji/emoji-test.txt) amb la [llicència d’Unicode](src/UNICODE-LICENSE.txt). L’aspecte dels emojis depèn del dispositiu.

[English](#english) · [Español](#español) · [Català](#català)
