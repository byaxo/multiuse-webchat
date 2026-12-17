# Security and deployment

## First start

Start on a trusted machine. The documented administrator password is intentionally public for local setup. Replace it before exposing any port or connecting a reverse proxy. On a shared machine, use a unique `BOOTSTRAP_PASSWORD` from the start. A private override also requires a password change at first sign-in.

The default Node listener and published Compose port are restricted to loopback. Keep that boundary in place. Host and forwarding header checks on the starter password are additional precautions. They cannot authenticate the origin of a connection.

For a remote host, you can keep the port private and use an SSH tunnel from your workstation.

```sh
ssh -N -L 3300:127.0.0.1:3000 user@your-server
```

Visit [http://127.0.0.1:3300](http://127.0.0.1:3300) locally. If setup has already run, changing the bootstrap variable will not reset any account. To recover the initial admin account, use the local account command described in the README and restart the service.

## Deployment checklist

- Keep `data/`, `.env`, logs, private keys, backups and local account lists out of public repositories. Never commit your customized administrator list to a public fork.
- Restrict registration with `INVITE_CODE` or `ALLOW_REGISTER=false` for a closed group. The shared invite code is reusable.
- Use HTTPS and a trusted reverse proxy for remote users. Keep the application port private. Forward WebSocket upgrades and preserve the original host. Overwrite incoming forwarding headers at the trusted boundary. Set `TRUST_PROXY=1` only if every request passes through exactly one trusted proxy. Check the [Express proxy guide](https://expressjs.com/en/guide/behind-proxies/) for other setups.
- Check that the session cookie has the Secure flag on HTTPS. Disable proxy caching for authenticated routes and uploaded media.
- Do not expose the Docker daemon. Limit access to the data directory and use a disk encryption and backup policy appropriate for your group. SQLite and uploaded media are stored on disk without application-level encryption. The server can read messages.
- Use a dedicated browser key for GIF search. Treat it as visible to signed-in members. Leave the key empty to avoid using the external GIF service.
- Keep dependencies current and test upgrades on a separate copy. Rate limits are held in memory and reset on process restart.

## Reporting an issue

Use the repository's private vulnerability reporting option if enabled. Otherwise contact the repository owner privately. Include the affected version, expected behavior and a minimal example using fictional data. Keep passwords, session cookies, API keys, private messages and database files out of public issues.
