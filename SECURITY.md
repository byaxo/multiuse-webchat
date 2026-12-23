# Security and deployment

This guide covers v2.0. Follow the [installation guide](README.md) for a new community. Keep the application private until the first administrator has changed the temporary password.

## What the defaults protect

- **Access.** Registration is off. Only an explicit `ALLOW_REGISTER=true` enables it. A nonempty `INVITE_CODE` then requires a shared, reusable code. Rotate it when membership changes. Set `ALLOW_REGISTER=false` again when sign-ups end.
- **First account.** The one-off setup command generates a random temporary password and prints it once. Run it in a private terminal without session recording. Only the bcrypt hash goes into SQLite. A new server without an initialized administrator or a private bootstrap override stops before listening. Repeating setup does not reset a password. Compose does not forward `BOOTSTRAP_PASSWORD`. For unattended native installations only, a private override still works on an empty database. Remove it immediately afterwards.
- **Credentials.** The app requires 15 characters for new passwords and limits them to 72 UTF-8 bytes. Existing private passwords continue to work. A change replaces previous sessions. An administrator reset forces another password change before any channel access. The old public starter password is retired. See [account recovery](#account-recovery).
- **Sessions.** Browsers receive a random HttpOnly, SameSite=Lax cookie. SQLite stores its SHA-256 digest. The Secure attribute depends on the HTTPS connection reported by the trusted proxy. The inactivity window is 30 days, refreshed at most daily on HTTP requests. The server rechecks idle sockets every 30 seconds. Limits on sign-in attempts, registration, password changes, resets, profiles, chat messages and uploads live in memory and reset on restart.
- **Permissions.** Use sign-in names in `admins.json`. Verify each identity before granting administrator rights and keep at least one active administrator. Changes take effect on restart. Admins can read all active channels, manage access and reset other accounts. Anyone added to a channel can read earlier messages. Removing access cannot recall previous downloads or screenshots.
- **Container.** The service runs as a non-root user with all Linux capabilities dropped, privilege escalation disabled, a read-only application filesystem and a temporary directory in memory. The Compose limits are 512 MB of RAM and 128 processes. Logs rotate. The persistent data directory remains writable. Keep at least one working backup before changing permissions.
- **Member visibility.** Every signed-in member can see the names, handles, status and last activity of enabled accounts, including people with no shared channel. Decide whether this is appropriate before opening registration. Channel names are filtered by access. The current channel is held in memory per tab. The last activity timestamp is stored in encrypted SQLite.
- **Voice notes.** Recording requires a compatible browser on HTTPS or localhost. Allow the same origin to use the microphone. If your proxy imposes a body limit, allow at least 3,840,044 bytes on the voice upload route. The server checks the PCM WAV header, size, duration and channel access. Playback also requires channel access. The WAV files in `data/uploads/` are outside SQLite encryption. Restrict filesystem access, include uploads in backups and use volume encryption if the recordings need protection at rest.
- **Push notifications.** Each member opts in per browser. Notifications contain the channel name, the sender and up to 180 characters, and can appear on a locked screen. The content is encrypted for the receiving browser. Its push service (Google, Mozilla, Apple or Microsoft) still sees the server address, the operator contact, the time and the approximate size. The server only contacts those four providers. Channel access is checked for every message. Signing out, a password change or reset and a suspension remove the subscription. Deleting a message does not recall a notification that was already delivered. The VAPID private key is stored in encrypted SQLite.
- **Media.** Authenticated image requests check access. Responses for private media and the API request no browser caching. Image uploads accept JPEG, PNG, GIF and WebP signatures. Four uploads can be buffered at once. Set the chat image limit between 1 and 25 MB and the avatar limit between 1 and 10 MB. File checks do not remove photo metadata. Custom emoji images are visible to every signed-in member, whatever channels they can open, and browsers may cache them. GIF search is optional. Signed-in browsers can see the GIPHY key and send searches to GIPHY. Use a dedicated browser key or leave it empty.

## HTTPS

Keep the published port on `127.0.0.1`. Use a current Docker Engine. [Docker documents a localhost publishing caveat on versions before 28](https://docs.docker.com/engine/network/port-publishing/). Do not expose port 3000 or the Docker socket to the internet.

For a **single HTTPS reverse proxy on the same host**, obtain a trusted TLS certificate, redirect HTTP to HTTPS at the proxy and set these two variables in `.env`. Replace the sample host everywhere with your own hostname.

```dotenv
PUBLIC_ORIGIN=https://chat.example.com
TRUST_PROXY=1
```

The origin includes the scheme and any nonstandard port. Omit the path and trailing slash. The app checks the host and protocol on web requests and live connections. Local health checks remain available at `/healthz`. To return to direct loopback access, clear `PUBLIC_ORIGIN`, set `TRUST_PROXY=false` and recreate the container.

The following Nginx fragment assumes a working TLS virtual host on port 443. Put the `map` in the `http` context and the `location` inside the matching HTTPS `server` block. The example uses a fixed public hostname. Reject unknown hosts at the edge.

```nginx
map $http_upgrade $connection_upgrade {
    default upgrade;
    ''      close;
}

# Inside the HTTPS server block for chat.example.com
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host chat.example.com;
    proxy_set_header X-Forwarded-Host chat.example.com;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $connection_upgrade;
    proxy_read_timeout 90s;
    proxy_cache off;
    client_max_body_size 12m;
}
```

Size the proxy request limit slightly above the largest permitted upload. Run `nginx -t` before reloading Nginx. Apply the app settings with `docker compose up -d --build --wait`. Check sign-in, a live message and the Secure cookie flag via the public HTTPS address. Do not copy the cookie value into logs or bug reports.

For a proxy on a different machine, connect through a private network or an authenticated tunnel to the loopback port. A container has its own loopback interface. With a CDN, VPS or multiple proxies, confirm the actual trusted path and how each hop overwrites forwarded headers before choosing a hop count. Avoid alternate, shorter routes to the application. Never trust arbitrary client-supplied IP headers. Leave `CLIENT_IP_HEADER` unset unless the last trusted hop replaces that exact header. Disable caching for the chat, API, Socket.IO and uploads at every layer. See [Express proxy settings](https://expressjs.com/en/guide/behind-proxies.html) and [Nginx WebSocket forwarding](https://nginx.org/en/docs/http/websocket.html).

## Account recovery

If another administrator is available, use **Admin → Members and channel access → Reset password** and deliver the temporary password privately. Otherwise use a trusted terminal on the server. Confirm the exact sign-in name first. The command creates a new account if you mistype a name that is available.

```sh
docker compose exec chat node scripts/adduser.js admin
docker compose restart chat
```

For a stopped service with an existing database, run `docker compose run --rm --no-deps chat node scripts/adduser.js admin` and then start the service. With native Node.js, use `npm run adduser -- admin` and restart Node.js. The command prompts for a private password, updates its hash and revokes existing sessions. Do not put passwords in shell arguments.

## Database encryption

The app uses [better-sqlite3-multiple-ciphers](https://github.com/m4heshd/better-sqlite3-multiple-ciphers) with [ChaCha20-Poly1305](https://utelle.github.io/SQLite3MultipleCiphers/docs/ciphers/cipher_chacha20/). SQLite database pages and the write-ahead log are encrypted. The server still needs access to plaintext in memory. An operator with control of the host or container can read the key. Uploaded files, avatars, configuration and older copies of the database need their own protection.

Generate one random 32-byte binary key per installation. The Linux Compose helper reads the system random device and refuses to overwrite a file. Compose mounts `./secrets/sqlite.key` at `/run/secrets/sqlite.key` read-only. The file must be readable by the service UID. Use mode 0400 for the key and 0700 for its parent. With native Node.js the default is also `secrets/sqlite.key`. Set `DB_KEY_FILE` for another private path outside the data directory. On Windows, restrict file access to the service account and trusted administrators using NTFS permissions.

Back up the key separately in a secure location. Store the database backup and corresponding key as a matched pair when testing a restore. If the key is missing or incorrect, stop the chat and check the mounts, ownership and original key. Never replace the key to fix an opening error. A new key cannot unlock an existing database. Keep keys out of images, logs, support requests and version control.

## Upgrading

1. Record your current commit, image, port, account list and private configuration. Stop the old service. Copy **all** of `data/`, including any SQLite sidecar files and uploads, together with `.env`, `rooms.json` and `admins.json` to a protected location outside the repository. Verify that a separate copy can be restored.
2. Keep the same data directory and administrator identities. Review the new `.env.example` and merge your own settings without overwriting them. Remove the old bootstrap variable, set `ALLOW_REGISTER=false` explicitly for a closed group and confirm the proxy settings. A previous explicit `true` still enables registration.
3. Check `ls -ldn data data/uploads` and `ls -ln data/chat.db`. Set `CHAT_UID` and `CHAT_GID` to a non-root owner with read and write access to the data. The entrypoint no longer changes ownership. For Dockge, prepare the directory next to the stack's Compose file, check the resolved bind mount and use the same IDs in the stack settings. Resolve any mismatched ownership on the host before startup. Do not use blanket world-write permissions.
4. With an unencrypted database, follow the [offline upgrade steps](README.md#upgrading-an-existing-chat-to-11). Keep all processes that use the database stopped. Allow space for a second copy, its journal and any pending [WAL](https://sqlite.org/wal.html) data. Generate the key once as the service user, save it separately and build the new image before running the migration. For an encrypted installation, restore the original key, skip key creation and start the updated service with `docker compose up -d --build --wait`. Skip the first-run setup command on existing installs. Recover an unchanged public starter password from the server terminal. Existing private passwords and explicit channel grants are retained. For very old databases that predate channel permissions, only General is assigned automatically. Review membership before opening access.
5. Check `/healthz`, history, uploads and channel access with a regular account. To roll back, stop the new service and restore the old code, configuration and complete matching data snapshot together. Keep the failed copy separate until recovery is confirmed.

The offline command lets SQLite checkpoint pending writes, converts a private working copy, reopens it with the key and compares the schema, row IDs and values. It checks integrity and foreign keys before replacing the main file in the same filesystem. An interruption can leave a private `data/.encrypt-*` directory containing sensitive data. Keep it protected and check the original and backup before removing any leftovers. A failed conversion can leave SQLite in rollback journal mode. The chat enables WAL again at startup. Converting a database does not securely erase old disk blocks, snapshots or backups.

## Limits and reporting

Messages are readable by the host operator. SQLite, uploaded media and backups need filesystem protection and disk encryption where appropriate. This app does not provide end-to-end encryption, MFA, antivirus scanning or coordinated limits across replicas. Use a single instance per data directory. Keep backups encrypted and practice restoring them. Keep custom account lists, keys, logs and private settings out of commits. Use `npm audit --omit=dev` during maintenance and keep the base image up to date.

For review criteria, see the OWASP guidance on [Docker](https://cheatsheetseries.owasp.org/cheatsheets/Docker_Security_Cheat_Sheet.html), [authentication](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html) and [password storage](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html).

Report problems privately to the repository owner with the affected version, expected behavior and a minimal example using fictional data. Keep passwords, session identifiers, API keys, private messages and database files out of reports.
