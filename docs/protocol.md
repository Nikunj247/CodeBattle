# CodeBattle protocol

The API base ends in `/api`. Send JSON. All endpoints except registration and login require `Authorization: Bearer <session-token>`. Session responses include the signed token, account ID, username, email and rating. Treat the entire response as private. Socket.IO connects to the same origin with `auth.token`. A session is valid for 24 hours when newly issued.

| Method and path | Inputs | Result |
|---|---|---|
| POST /auth/register | username, email, password | 201 session, 400 invalid input, 409 duplicate |
| POST /auth/login | username, password | 200 session or 401 |
| GET /problems | optional summary=1 or ids with 1–3 comma-separated IDs | title, difficulty, topic and identifier. Full mode adds description and starter code |
| GET /users/leaderboard | none | up to 50 username, ID and rating entries |
| GET /users/:userId | own ID | profile, solved IDs, lifetime wins, played and current streak |
| GET /matches/:userId | own ID | latest ten results with usernames and titles |
| GET /matches/:userId/solved | own ID | accepted problem IDs |
| POST /execute | problemId, sourceCode, language cpp or java, isSubmit boolean, mode practice/ranked/private, roomId for games | success, status and output. Accepted results also report time and memory |

Registration uses a 2–32 character username, a valid email and a password of at least eight characters and at most 72 UTF-8 bytes. Both auth routes share 20 attempts per minute per IP. The execute route allows one request per account per five seconds with one in-flight job. JSON is limited to 96 KiB, source to 15,000 characters. A judged wrong answer is an HTTP 200 verdict with success false. Other outcomes include 400 malformed inputs, 401 session failure, 403 forbidden, 404 missing, 409 inactive/finished, 413 oversized, 422 missing judge data, 429 rate limit, 502 upstream failure and 503 judge unconfigured. A message or output describes failures.

## Real-time sequence

```mermaid
sequenceDiagram
    participant A as Player A
    participant B as Player B
    participant S as Node
    participant J as Judge0
    participant M as MongoDB
    A->>S: join_queue
    B->>S: join_queue
    S-->>A: match_found
    S-->>B: match_found
    A->>S: join_room
    S-->>A: match_state
    A->>S: POST /execute with roomId
    S->>J: Submit each configured case
    J-->>S: Verdict
    opt Decisive ranked outcome
      S->>M: Commit match and rating changes
    end
    S-->>A: game_over
    S-->>B: game_over
```

- `join_queue` and `create_private_duel` take topic and questionCount (1–3). `All` is the wildcard. `leave_queue` cancels search.
- `private_duel_created` carries duelId. Use it for `join_private_duel` or host-only `cancel_private_duel`. Waiting invitations expire after ten minutes or when the host leaves.
- `match_found` contains roomId and clock information. Send the room ID string in `join_room` after navigation or reconnect. `match_state` restores problem IDs, solved IDs, start time, duration and private status.
- `send_chat` takes roomId and message (up to 500 characters, three per five seconds). `receive_chat` carries the server-derived sender. `battle_alert` carries status. Only participants can access the room.
- `forfeit_match` takes roomId. A disconnect allows 60 seconds to return. `game_over` carries outcome, changes and temporary review code. `match_error` and `session_expired` signal recovery. The browser cannot assert a win.
- `GET /` on the API host is a liveness response. It does not check upstream judging.
