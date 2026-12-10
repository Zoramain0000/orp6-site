# ORPHAN KNOWLEDGE

A working full-stack starter for a global knowledge-sharing social network and invite-code chat application.

## Included in this build

- Responsive HTML/CSS/JavaScript interface for mobile, tablet, and desktop
- Account registration and login with bcrypt password hashing
- Server-side sessions using HttpOnly cookies
- One-active-device enforcement: a new login replaces the previous session
- Shared username/display-name search across accounts on the same deployed server
- Public and private text posts (up to 100,000 characters)
- Likes
- Invite-code rooms (participants do not need to exchange IP addresses or ports)
- Realtime room messages using Socket.IO
- File upload endpoint with MIME filtering and configurable size cap
- Profile display-name and biography editing
- Basic security headers, rate limits, and input validation

## Requirements

- Node.js 20+
- A persistent writable disk for SQLite and uploaded files
- HTTPS in production

## Run locally for development

```bash
npm install
cp .env.example .env
```

Edit `.env` and set a long random `SESSION_SECRET`. Then:

```bash
npm run dev
```

Open `http://localhost:3000`.

Local development is not a public deployment. Deploy the Node server to a host that supports persistent storage and WebSockets, and attach a persistent disk for `data/` and `uploads/`.

## Environment configuration

The core app does not need third-party API keys. Its own API is served from the same origin under `/api`. A public deployment still needs a domain/host and a server process; a secret key cannot replace the server address or database/storage infrastructure.

- `PORT`: server port supplied by host
- `SESSION_SECRET`: required long random session signing secret
- `DATABASE_FILE`: SQLite file path
- `UPLOAD_DIR`: uploaded file directory
- `MAX_UPLOAD_MB`: maximum upload size per file (default 100 MB)
- `PUBLIC_ORIGIN`: canonical public origin for future email/link workflows
- `SMTP_*`: optional email transport configuration for recovery mail (not implemented/enabled in this starter)

## Important production gaps

This is a functional starter, not a finished 1,000-feature social network. Before opening registration to the public, add and test:

1. Verified email signup, password reset, and email-change confirmation.
2. Account deletion, data export, consent, retention, and privacy workflows.
3. Moderation queue, abuse reporting, blocking, spam prevention, and administrator audit logs.
4. Production object storage (S3-compatible) and malware scanning; do not rely on local disk for large-scale media.
5. PostgreSQL or another managed database for multi-instance/high-availability deployments. SQLite is suitable for a single persistent server instance, not horizontally scaled app instances.
6. WebRTC signaling plus STUN/TURN infrastructure for voice/video calls.
7. A reviewed end-to-end encryption protocol and key lifecycle. Messages in this starter are not end-to-end encrypted.
8. Automated tests, backups, monitoring, logging, and disaster recovery.
9. Pagination, search indexing, quotas, upload transcoding, and content delivery network.
10. Country/language localization and translation management.

## API routes

- `POST /api/auth/signup`
- `POST /api/auth/login`
- `POST /api/auth/logout`
- `GET /api/me`
- `GET /api/users?q=...`
- `PATCH /api/profile`
- `GET /api/posts`
- `POST /api/posts`
- `POST /api/posts/:id/like`
- `POST /api/upload` (multipart form field: `file`)
- `POST /api/rooms`
- `POST /api/rooms/join`
- `GET /api/rooms/:code/messages`
- Socket.IO events: `room:join`, `room:message`, `feed:changed`

## Security notes

- Never put session secrets, database credentials, SMTP passwords, or private API keys in `public/` or browser JavaScript.
- Use HTTPS and set `NODE_ENV=production`.
- The one-device rule is enforced by checking the active session record on authenticated HTTP requests and socket connections.
- Email recovery is deliberately not represented as complete until a real verified email delivery workflow is configured.
- The file-upload route should be supplemented with antivirus scanning, quotas, content-disposition controls, and object storage before production.
- Add CSRF protection and a strict Content Security Policy before production.

## License

Choose and add a license before distributing this project. Do not claim this starter is affiliated with Wikipedia, Logic Museum, Ome.gg, or IPChat.
