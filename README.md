# CodeBattle

Practise a data structures and algorithms problem on your own, challenge a friend with a six-character code, or enter a rated one-on-one contest. Both players get the same problems and deadline. The server evaluates submissions through Judge0 and records decisive ranked results.

[Live application](https://mycodebattle.dev) · [Source](https://github.com/Nikunj247/CodeBattle) · [HTTP and socket contract](docs/protocol.md)

![CodeBattle practice arena with the problem explorer, C++ editor and execution console](docs/images/arena.png)

## How a match works

1. Choose a topic and one, two or three questions. Ranked search checks both players' rating ranges every two seconds. Each starts at 50 points and grows by five per second up to 400.
2. The server samples shared problems and starts a 30-minute clock per question. Private duels skip the rating check and leave ratings unchanged.
3. Run a sample or submit against all configured cases in C++ or Java. The server counts each accepted problem once. At the deadline, points for difficulty decide the winner, followed by the earlier last solve.
4. Compare the latest code each player ran or submitted. Review is temporary. A decisive ranked game stores the participants, problems and Elo changes.

## Design

```mermaid
flowchart LR
  UI[React client and Monaco] -->|Bearer HTTP| API[Express API]
  UI <-->|Authenticated events| WS[Socket.IO rooms]
  API -->|C++ or Java| J[Judge0 via RapidAPI]
  API -->|Accepted verdict| WS
  WS -->|Ranked transaction| DB[(MongoDB replica set)]
  API -->|Mongoose| DB
```

One Node process owns the queue, invitations, timers and rooms. That keeps a small deployment understandable. Restarting it ends live games. Running multiple independent replicas would split the queue. User, Problem and Match documents persist independently of the room process.

| Directory | Responsibility |
| --- | --- |
| `frontend/src` | React 19, React Router, Vite, Tailwind, Axios, Socket.IO client and lazily loaded Monaco |
| `backend/controllers`, `routes`, `middleware` | Express 4 handlers, session validation, judging and access checks |
| `backend/socket`, `services` | Live state, matchmaking rules, Elo and result transactions |
| `backend/models`, `data`, `scripts` | Mongoose 9 schemas, problem fixtures and local seed helper |
| `backend/test`, `tests` | Node tests and a local Chrome walkthrough |

User stores a password hash, rating and accepted problem references. Match references two users and the sampled problems. Its sparse unique room ID keeps older records readable. A player-history index supports newest-first queries. Lifetime statistics come from the full history, while the UI shows ten recent results.

## Run locally

Use Node 22.18 and npm 11.6.2 (tested), Chrome for the browser suite, and MongoDB 8 with replica set support. Run from the repository root. The two tiers have independent locks. Root dependencies support the browser test only.

```sh
npm ci
npm ci --prefix backend
npm ci --prefix frontend
```

Create a **fresh local** database directory and start a single-member replica set. For example, on Windows PowerShell with MongoDB tools on PATH, run these in separate terminals. Keep the database directory outside the repository.

```powershell
New-Item -ItemType Directory -Path "$HOME/codebattle-dev-db"
mongod --dbpath "$HOME/codebattle-dev-db" --replSet rs0 --bind_ip 127.0.0.1 --port 27019
```

```powershell
mongosh "mongodb://127.0.0.1:27019/?directConnection=true" --eval 'rs.initiate({_id:"rs0",members:[{_id:0,host:"127.0.0.1:27019"}]})'
Copy-Item backend/.env.example backend/.env
```

Initialise only once. Use an unused port and a new directory. Set the connection port in `backend/.env` to 27019 if following this example. Supply a private, randomly generated JWT secret. Never commit this file. The frontend defaults to `http://localhost:5000/api`. Copy `frontend/.env.example` to `frontend/.env.local` only to change that URL.

| Variable | Purpose |
| --- | --- |
| `MONGO_URI` | Required MongoDB connection. Local seed accepts only 127.0.0.1 and database codebattle_local |
| `JWT_SECRET` | Required backend signing secret, shared by HTTP and sockets |
| `HOST` | Optional listener address. The example binds loopback for development |
| `PORT` | HTTP and socket listener, default 5000 |
| `CLIENT_ORIGINS` | Comma-separated exact browser origins. Set explicitly for hosted use |
| `TRUST_PROXY_HOPS` | Optional, only for a verified, fixed reverse proxy chain |
| `JUDGE0_HOST`, `JUDGE0_API_KEY` | RapidAPI hostname without scheme and private key. Both needed to judge code |
| `VITE_API_URL` | Public absolute HTTP API base including /api, compiled at build time |

```sh
npm run seed:local --prefix backend
npm start
```

In another terminal run `npm run dev --prefix frontend -- --port 5173 --strictPort` and open [localhost:5173](http://localhost:5173). Register two fictitious users in separate browser profiles. The local seed validates the season fixture and inserts missing titles only. A clean test inserted 131 entries from 166 rows. Duplicate or invalid records are skipped. Fixture quality still needs manual review.

Without Judge0, you can browse, edit, chat, queue, forfeit and review. Run and Submit show a configuration error. With credentials, source code and test data go to an external service and may incur charges. Never paste secrets into the editor. In a duel, opponents can see the last code run or submitted after the match.

## Verification

```sh
npm test
npm run lint
npm run build
npm run test:integration
npm run test:browser
```

The last two commands launch a temporary loopback MongoDB process. Set `MONGOD_BIN` to the absolute executable path if `mongod` is outside PATH. Set `CHROME_BIN` to a Chrome executable if it is outside the default Windows location. Use free ports 5000 and 5173 and a default local frontend build. The browser test stores screenshots in ignored `test-results/`. Integration tests substitute Judge0 responses. The browser test uses no judge key. CI runs the rules, frontend lint and build. There is no separate TypeScript configuration.

![Dashboard with a synthetic profile and private duel controls](docs/images/dashboard.png)

## Deployment and limits

Build from `frontend/` with `npm ci` then `npm run build`. Serve `dist/` only. The Vercel rewrite supports deep links. Set the public API base before building. Run `npm ci --omit=dev` and `npm start` from `backend/` with a transaction-capable MongoDB deployment, HTTPS, WebSocket upgrades and a single long-lived Node instance. Configure exact client origins, judge credentials and proxy policy. Verify indexes and database compatibility on staging. Release server and browser together because both now use a token-based socket handshake.

The historical seed data is public. Withholding cases from API responses does not ensure contest secrecy. Account sessions use browser storage and expire after 24 hours. There is no server-side token revocation list. Full history scans and sequential judge calls are scaling limits. A durable room service, independent test corpus and incremental statistics would need separate design and measurement.

**Author** · Nikunj Madaan
