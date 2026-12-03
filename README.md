# Night Call

**Call a phone number and play Mafia against five AI villagers who argue, lie and interrupt — live.**

Built for the Twilio Voice AI Hackathon (Track 2: The Voice-First NPC).

- One caller, five AI villagers with their own voices and personalities
- Talk over them: barge-in is handled by Twilio Conversation Relay
- Vote with the keypad (DTMF), get your secret role and detective results by SMS
- A full game takes about five minutes

## How it works

```
Phone call ──► Twilio number ──► POST /twiml ──► <Connect><ConversationRelay url="wss://…/relay">
                                                    │  speech-to-text, text-to-speech (ElevenLabs), barge-in, DTMF
                                                    ▼
                                    Night Call server (Node.js, WebSocket)
                                    ├─ Session: game flow (day → vote → night → dawn)
                                    ├─ Game engine: roles, votes, win checks (pure, tested)
                                    ├─ LLM router: Gemini → Claude fallback, JSON output
                                    └─ Twilio Messaging: secret role card & investigation results
```

- **Voices:** before each line the server sends a Conversation Relay `config` message with that villager's ElevenLabs voice, then the `text`.
- **Interruptions:** on an `interrupt` message the transcript keeps only what the caller actually heard, so villagers remember being cut off.
- **Keypad:** `*` calls the vote, `1`–`5` votes or investigates.

## Run it

Requires Node.js 22.9+.

```bash
npm install
cp .env.example .env      # fill in keys
npm test                  # engine + server tests (no keys needed)
npm run sim               # play in the terminal (uses the mock LLM if no keys)
npm start                 # start the server on PORT (default 8790)
```

Point your Twilio number's **Voice → A call comes in** webhook to `POST https://<your-host>/twiml`.

### Simulator commands

| Input | Meaning |
|---|---|
| any text | what you say |
| `#3`, `#*` | press keypad 3 / star |
| `!cut some words` | interrupt the last line after "some words" |
| `/quit` | hang up |

Add `--reveal` to print the Mafia's name, `--verbose` to see LLM timings and token usage.

## Configuration

See `.env.example`. Key settings:

| Variable | Purpose |
|---|---|
| `LLM_ORDER` | Provider order, e.g. `gemini,claude`. Falls back on errors or timeouts. |
| `GEMINI_MODEL` / `CLAUDE_MODEL` | Model IDs. Run `npm run models` to list Gemini models for your key. |
| `VOICE_SWITCH_MODE` | `config` (per-villager voice) or `lang` (fallback using English variants) |
| `NARRATOR_VOICE`, `NPC1_VOICE`…`NPC5_VOICE` | ElevenLabs voice IDs |
| `PLAYER_ROLE` | `detective`, `villager` or `random` |

Claude calls use prompt caching on the static rules/persona block; cache read/write tokens are logged per call.

## License

MIT
