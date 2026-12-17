<p align="center">
  <img src="public/logo.svg" width="72" height="72" alt="">
</p>

<h1 align="center">multiuse-webchat</h1>

<p align="center">
  <a href="#english">English</a> ·
  <a href="#español">Español</a> ·
  <a href="#català">Català</a>
</p>

![Alex and Jamie planning a hike in General, with the meeting time pinned](docs/chat.png)

## English

**multiuse-webchat** is a chat app you can host on your own server for a group of friends, a club or a small team. It runs in a browser on desktop and mobile. A single Node.js process handles the chat and keeps the message history in SQLite.

The conversation in the screenshot is an example. A fresh install starts with one admin account and four empty channels.

### Run it locally

Download or clone the repository and open a terminal in the project folder. Pick one way to start the server.

**Docker Compose**

```sh
docker compose up -d --build
```

**Node.js** (22.9 or later in the 22.x series, or 24.x, with npm)

```sh
npm ci
npm start
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000) on the same machine. Both options keep the port local by default.

### First sign-in

| Username | Temporary password |
| --- | --- |
| `admin` | `ChangeMe-Now!` |

> [!WARNING]
> This password is public. Change it locally **before sharing the link**. If you’re setting up a remote server, use an [SSH tunnel](SECURITY.md#first-start) or set a private `BOOTSTRAP_PASSWORD` in `.env` **before the first start**. Use HTTPS for remote access.

Sign in, enter the temporary password again and choose a new one to unlock the chat. The server creates this account only when the user list is empty. Changing `BOOTSTRAP_PASSWORD` later won’t reset it. If you set an override, remove it after changing the password and recreate the container or restart Node.js.

### Invite your group

Registration is open by default. For a private group, set `INVITE_CODE` to a shared code or set `ALLOW_REGISTER=false` before you share the link. If you turn registration off, you can add people from the terminal after the first start.

```sh
docker compose exec --user node chat node scripts/adduser.js sam
```

With Node.js, run `npm run adduser -- sam`. Replace `sam` with the username and enter the password when prompted. **If the account exists, this changes its password and revokes its sessions.** Restart the service to close any live connections.

New members start in **General**. Open **Admin → Members and channel access** to give someone access to **Announcements**, **Projects** or **Off-topic**. Anyone with access can post in Announcements, too.

### Everyday use

- Type `@` and choose a name, or write `@"sam"`. Use `@everyone` to mention the whole channel.
- Open the three-dot menu to reply or react. Admins can also pin messages. Click the pin in the header to see them all.
- Share images, see who’s online or typing, and use the bell to choose alerts for channels and mentions while the app is open. Click your avatar to edit your profile or change your password.
- Deleting your own message leaves a marker. Admins can remove messages permanently, suspend accounts and reset passwords.

### Settings

Copy [`.env.example`](.env.example) to `.env` and keep it out of Git. After editing it, run `docker compose up -d --build` or restart Node.js.

| Setting | Default | What it controls |
| --- | --- | --- |
| `APP_NAME` | `multiuse-webchat` | Name on the sign-in page, in the sidebar and in the browser tab |
| `PORT` | `3000` | Port on the host |
| `ALLOW_REGISTER` | `true` | Whether visitors can create accounts |
| `INVITE_CODE` | Empty | Reusable registration code |
| `BOOTSTRAP_PASSWORD` | `ChangeMe-Now!` | Initial admin password on a fresh install |
| `MAX_UPLOAD_MB` | `10` | Size limit per chat image, in MB |
| `MAX_PROFILE_IMAGE_MB` | `5` | Size limit per avatar, in MB |
| `GIPHY_API_KEY` | Empty | Optional [GIPHY browser key](https://developers.giphy.com/docs/api/) visible to signed-in users |
| `TRUST_PROXY` | `false` | Number of trusted proxy hops, if any |

To change the look, replace the [logo](public/logo.svg) or edit the colors in [style.css](public/style.css). The interface has light and dark themes.

Edit [rooms.json](rooms.json) before the first start. After that, manage channels in **Admin**. Disabling a channel keeps its history but clears access grants. Deleting it erases the history. If General is unavailable, new members join the first active channel, if there is one.

List administrator usernames in [admins.json](admins.json) and restart the service. Check who owns each username first. The first entry sets the initial admin name on a fresh install. All listed names are reserved during registration.

### Backups and development

Run one server per `data/` directory. Before upgrading, stop it and back up the entire directory, including SQLite, sessions, images and avatars, along with your private settings. Keep backups outside the repository and test restores separately. See [SECURITY.md](SECURITY.md) before connecting a reverse proxy. Check the server at `/healthz`.

Run `npm ci` and `npm test` to test with temporary databases. To check desktop and mobile layouts, set `BROWSER_PATH` to a Chromium-based browser executable and run `npm run test:browser`. Add `-- --preview` to refresh the screenshot.

[GitHub Actions](.github/workflows/checks.yml) runs the tests on Node.js 22 and 24 and starts the Docker container. The emoji picker uses [Unicode Emoji 17.0](https://unicode.org/Public/17.0.0/emoji/emoji-test.txt) under the [Unicode license](src/UNICODE-LICENSE.txt). Your device determines how the emoji look.

[English](#english) · [Español](#español) · [Català](#català)

---

## Español

**multiuse-webchat** es un chat que puedes alojar en tu propio servidor para hablar con tu grupo de amigos, tu asociación o tu equipo de trabajo. Funciona en el navegador, tanto en el móvil como en el ordenador. Todo el chat se ejecuta en un único proceso de Node.js y el historial se guarda en SQLite.

La conversación de la captura es ficticia. Al instalar el chat tendrás una cuenta de administrador y cuatro canales vacíos.

### Cómo ponerlo en marcha

Descarga o clona el repositorio y abre una terminal en la carpeta del proyecto. Elige una de estas dos opciones.

**Docker Compose**

```sh
docker compose up -d --build
```

**Node.js** (22.x a partir de la versión 22.9 o 24.x, con npm)

```sh
npm ci
npm start
```

Abre [http://127.0.0.1:3000](http://127.0.0.1:3000) en el mismo equipo. Por defecto, solo se puede acceder al chat desde ese equipo.

### Primer inicio de sesión

| Usuario | Contraseña temporal |
| --- | --- |
| `admin` | `ChangeMe-Now!` |

> [!WARNING]
> Esta contraseña es pública. Cámbiala desde el propio equipo **antes de compartir el enlace**. Si vas a instalar el chat en un servidor remoto, usa un [túnel SSH](SECURITY.md#first-start) o define una contraseña privada en `BOOTSTRAP_PASSWORD` dentro de `.env` **antes del primer arranque**. Usa HTTPS para el acceso remoto.

Inicia sesión, vuelve a escribir la contraseña temporal y elige una nueva para entrar en el chat. El servidor solo crea la cuenta inicial si aún no hay usuarios. Cambiar `BOOTSTRAP_PASSWORD` más adelante no restablece la contraseña. Si has usado esa variable, quítala tras cambiar la contraseña y vuelve a crear el contenedor o reinicia Node.js.

### Cómo invitar a tu grupo

El registro está abierto por defecto. Si el grupo es privado, configura un código compartido en `INVITE_CODE` o desactiva el registro con `ALLOW_REGISTER=false` antes de pasar el enlace. Si desactivas el registro, puedes crear cuentas desde la terminal una vez que hayas arrancado el servidor por primera vez.

```sh
docker compose exec --user node chat node scripts/adduser.js sam
```

Con Node.js, ejecuta `npm run adduser -- sam`. Sustituye `sam` por el nombre de usuario y escribe la contraseña cuando te la pida. **Si la cuenta ya existe, el comando cambia la contraseña y revoca las sesiones.** Reinicia el servicio para cerrar las conexiones que sigan abiertas.

Al registrarse, cada persona entra en **General**. En **Admin → Members and channel access** puedes darle acceso a **Announcements**, **Projects** u **Off-topic**. En Announcements puede escribir cualquier miembro que tenga acceso al canal.

### Uso diario

- Escribe `@` y elige un nombre o escribe directamente `@"sam"`. Con `@everyone` mencionas a todo el canal.
- Abre el menú de los tres puntos para responder o reaccionar. Los administradores también pueden fijar mensajes. El icono de la chincheta abre la lista de mensajes fijados en ese canal.
- Puedes compartir imágenes y ver quién está en línea o escribiendo. Pulsa la campana para elegir qué avisos quieres recibir por canal o por mención mientras tengas el chat abierto. Desde tu avatar puedes editar el perfil o cambiar la contraseña.
- Al borrar un mensaje propio queda una marca. Los administradores pueden eliminar mensajes de forma permanente, suspender cuentas y restablecer contraseñas.

### Configuración

Guarda una copia de [`.env.example`](.env.example) como `.env` y déjala fuera de Git. Después de editarla, ejecuta `docker compose up -d --build` o reinicia Node.js.

| Variable | Valor por defecto | Para qué sirve |
| --- | --- | --- |
| `APP_NAME` | `multiuse-webchat` | Nombre que aparece al iniciar sesión, en la barra lateral y en la pestaña del navegador |
| `PORT` | `3000` | Puerto del equipo anfitrión |
| `ALLOW_REGISTER` | `true` | Permite que los visitantes creen cuentas |
| `INVITE_CODE` | Vacío | Código reutilizable para registrarse |
| `BOOTSTRAP_PASSWORD` | `ChangeMe-Now!` | Contraseña inicial del administrador en una instalación nueva |
| `MAX_UPLOAD_MB` | `10` | Tamaño máximo de cada imagen del chat, en MB |
| `MAX_PROFILE_IMAGE_MB` | `5` | Tamaño máximo de cada avatar, en MB |
| `GIPHY_API_KEY` | Vacío | [Clave de GIPHY para el navegador](https://developers.giphy.com/docs/api/), opcional y visible para quienes hayan iniciado sesión |
| `TRUST_PROXY` | `false` | Número de proxies de confianza por los que pasa cada petición |

Para personalizar la interfaz, sustituye el [logotipo](public/logo.svg) o edita los colores en [style.css](public/style.css). Hay un tema claro y otro oscuro.

Puedes editar [rooms.json](rooms.json) antes del primer arranque. A partir de entonces, gestiona los canales desde **Admin**. Desactivar un canal conserva el historial y retira los permisos de acceso. Eliminarlo borra el historial. Si General no está disponible, los nuevos miembros entran en el primer canal activo, si lo hay.

Para dar permisos de administrador, comprueba a quién pertenece cada cuenta, añade los nombres de usuario en [admins.json](admins.json) y reinicia el servicio. En una instalación nueva, el primer nombre de la lista será el del administrador inicial. Nadie puede registrarse con un nombre de la lista.

### Copias de seguridad y desarrollo

Usa una sola instancia del servidor por cada carpeta `data/`. Antes de actualizar, detén el servicio y guarda una copia de la configuración privada y de toda la carpeta `data/`. Ahí se guardan la base de datos SQLite, las sesiones, las imágenes y los avatares. Guarda las copias fuera del repositorio y prueba a restaurarlas en otra carpeta. Consulta [SECURITY.md](SECURITY.md) antes de configurar un proxy inverso. Puedes comprobar el estado del servidor en `/healthz`.

Ejecuta `npm ci` y `npm test` para hacer las pruebas con bases de datos temporales. Para revisar la interfaz en ordenador y móvil, indica en `BROWSER_PATH` la ruta al ejecutable de un navegador basado en Chromium y ejecuta `npm run test:browser`. Añade `-- --preview` para actualizar la captura.

[GitHub Actions](.github/workflows/checks.yml) ejecuta las pruebas con Node.js 22 y 24 y arranca el contenedor de Docker. El selector de emojis usa [Unicode Emoji 17.0](https://unicode.org/Public/17.0.0/emoji/emoji-test.txt) bajo la [licencia de Unicode](src/UNICODE-LICENSE.txt). El aspecto de los emojis depende del dispositivo.

[English](#english) · [Español](#español) · [Català](#català)

---

## Català

**multiuse-webchat** és un xat que pots allotjar al teu servidor per parlar amb la colla, amb la gent de l’associació o amb l’equip de feina. Funciona al navegador, tant al mòbil com a l’ordinador. Un sol procés de Node.js gestiona el xat i desa l’historial a SQLite.

La conversa de la captura és un exemple. Quan instal·lis el xat, hi trobaràs un compte d’administrador i quatre canals buits.

### Com posar-lo en marxa

Descarrega o clona el repositori i obre un terminal a la carpeta del projecte. Tria una de les dues opcions.

**Docker Compose**

```sh
docker compose up -d --build
```

**Node.js** (22.x a partir de la versió 22.9 o 24.x, amb npm)

```sh
npm ci
npm start
```

Obre [http://127.0.0.1:3000](http://127.0.0.1:3000) al mateix ordinador. Per defecte, només es pot accedir al xat des d’aquest equip.

### Primer inici de sessió

| Nom d’usuari | Contrasenya temporal |
| --- | --- |
| `admin` | `ChangeMe-Now!` |

> [!WARNING]
> Aquesta contrasenya és pública. Canvia-la des del mateix ordinador **abans de compartir l’enllaç**. Si instal·les el xat en un servidor remot, fes servir un [túnel SSH](SECURITY.md#first-start) o defineix una contrasenya privada amb la variable `BOOTSTRAP_PASSWORD` del fitxer `.env` **abans de la primera arrencada**. Fes servir HTTPS per a l’accés remot.

Inicia la sessió, torna a escriure la contrasenya temporal i tria’n una de nova per entrar al xat. El servidor només crea el compte inicial si encara no hi ha usuaris. Canviar `BOOTSTRAP_PASSWORD` més endavant no restableix la contrasenya. Si has fet servir aquesta variable, treu-la un cop hagis canviat la contrasenya i torna a crear el contenidor o reinicia Node.js.

### Com convidar el teu grup

El registre és obert per defecte. Si el grup és privat, configura un codi compartit a `INVITE_CODE` o desactiva el registre amb `ALLOW_REGISTER=false` abans de passar l’enllaç. Si desactives el registre, pots crear comptes des del terminal un cop hagis engegat el servidor per primera vegada.

```sh
docker compose exec --user node chat node scripts/adduser.js sam
```

Amb Node.js, executa `npm run adduser -- sam`. Substitueix `sam` pel nom d’usuari i escriu la contrasenya quan te la demani. **Si el compte ja existeix, l’ordre canvia la contrasenya i revoca les sessions.** Reinicia el servei per tancar les connexions que quedin obertes.

Quan algú es registra, entra a **General**. Des d’**Admin → Members and channel access** li pots donar accés a **Announcements**, **Projects** o **Off-topic**. Tothom qui tingui accés a Announcements hi pot escriure.

### Ús diari

- Escriu `@` i tria un nom o escriu directament `@"sam"`. Amb `@everyone` menciones tothom del canal.
- Obre el menú dels tres punts per respondre o reaccionar a un missatge. Els administradors també poden fixar missatges. La icona de la xinxeta obre la llista de missatges fixats al canal.
- Pots compartir imatges i veure qui està en línia o qui està escrivint. Prem la campana per triar quins avisos vols rebre per canal o per menció mentre tinguis el xat obert. Des del teu avatar pots editar el perfil o canviar la contrasenya.
- Quan esborres un missatge teu, en queda una marca. Els administradors poden suprimir missatges definitivament, suspendre comptes i restablir contrasenyes.

### Configuració

Fes una còpia de [`.env.example`](.env.example) amb el nom `.env` i deixa-la fora de Git. Després d’editar-la, executa `docker compose up -d --build` o reinicia Node.js.

| Variable | Valor per defecte | Per a què serveix |
| --- | --- | --- |
| `APP_NAME` | `multiuse-webchat` | Nom que es mostra en iniciar la sessió, a la barra lateral i a la pestanya del navegador |
| `PORT` | `3000` | Port de l’equip amfitrió |
| `ALLOW_REGISTER` | `true` | Permet que els visitants creïn comptes |
| `INVITE_CODE` | Buit | Codi reutilitzable per registrar-se |
| `BOOTSTRAP_PASSWORD` | `ChangeMe-Now!` | Contrasenya inicial de l’administrador en una instal·lació nova |
| `MAX_UPLOAD_MB` | `10` | Mida màxima de cada imatge del xat, en MB |
| `MAX_PROFILE_IMAGE_MB` | `5` | Mida màxima de cada avatar, en MB |
| `GIPHY_API_KEY` | Buit | [Clau de GIPHY per al navegador](https://developers.giphy.com/docs/api/), opcional i visible per a qui hagi iniciat la sessió |
| `TRUST_PROXY` | `false` | Nombre de servidors intermediaris de confiança pels quals passa cada petició |

Pots substituir el [logotip](public/logo.svg) o editar els colors a [style.css](public/style.css). La interfície té un tema clar i un de fosc.

Pots editar [rooms.json](rooms.json) abans de la primera arrencada. A partir d’aleshores, gestiona els canals des d’**Admin**. Si desactives un canal, es conserva l’historial i es retiren els permisos d’accés. Si l’elimines, se n’esborra l’historial. Si General no està disponible, els nous membres entren al primer canal actiu, si n’hi ha algun.

Per afegir administradors, comprova de qui és cada compte, escriu els noms d’usuari a [admins.json](admins.json) i reinicia el servei. En una instal·lació nova, el primer nom de la llista serà el de l’administrador inicial. Els noms de la llista queden reservats i no es poden fer servir per registrar-se.

### Còpies de seguretat i desenvolupament

Fes servir una sola instància del servidor per cada carpeta `data/`. Abans d’actualitzar el xat, atura el servei i fes una còpia de la configuració privada i de tota la carpeta `data/`. Hi trobaràs la base de dades SQLite, les sessions, les imatges i els avatars. Desa les còpies fora del repositori i prova de restaurar-les en una altra carpeta. Consulta [SECURITY.md](SECURITY.md) abans de configurar un servidor intermediari invers. Pots comprovar l’estat del servidor a `/healthz`.

Executa `npm ci` i `npm test` per fer les proves amb bases de dades temporals. Per revisar la interfície a l’ordinador i al mòbil, indica a `BROWSER_PATH` el camí de l’executable d’un navegador basat en Chromium i executa `npm run test:browser`. Afegeix-hi `-- --preview` per actualitzar la captura.

[GitHub Actions](.github/workflows/checks.yml) executa les proves amb Node.js 22 i 24 i engega el contenidor de Docker. El selector d’emojis fa servir [Unicode Emoji 17.0](https://unicode.org/Public/17.0.0/emoji/emoji-test.txt) amb la [llicència d’Unicode](src/UNICODE-LICENSE.txt). L’aspecte dels emojis depèn del dispositiu.

[English](#english) · [Español](#español) · [Català](#català)
