// Transport that speaks over a Conversation Relay WebSocket.
import { config } from '../config.js';
import { voiceFor, langFor } from './voices.js';
import { sendSms } from '../twilio.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function createRelayTransport(ws, { callerNumber, logger = console } = {}) {
  let currentVoice = config.voices.narrator; // matches the TwiML voice attribute
  // Conversation Relay rate-limits update messages (we hit "CONFIG count 6, limit 5").
  // Keep voice switches under CONFIG_MAX per CONFIG_WINDOW_MS by delaying the next line a little;
  // earlier lines are still playing, so the caller rarely notices.
  const maxConfigs = Number(process.env.CONFIG_MAX || 4);
  const windowMs = Number(process.env.CONFIG_WINDOW_MS || 5000);
  const configTimes = [];
  async function throttleConfig() {
    for (;;) {
      const now = Date.now();
      while (configTimes.length && now - configTimes[0] >= windowMs) configTimes.shift();
      if (configTimes.length < maxConfigs) {
        configTimes.push(now);
        return;
      }
      const wait = windowMs - (now - configTimes[0]) + 20;
      logger.info?.(`[relay] voice switch throttled ${wait}ms`);
      await sleep(wait);
    }
  }
  const send = (msg) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };

  return {
    async say(speaker, text, { whisper = false } = {}) {
      if (config.voices.mode === 'lang') {
        send({ type: 'text', token: text, last: true, lang: langFor(speaker) });
        return;
      }
      const voice = voiceFor(speaker);
      if (voice !== currentVoice) {
        await throttleConfig();
        // Synthesis settings apply to the next text we send, so order matters: config first, then text.
        send({ type: 'config', language: { ttsProvider: 'ElevenLabs', voice } });
        currentVoice = voice;
      }
      // Audio tags like [whispering] only work on ElevenLabs v3/v4 models; enable when using those.
      const token = whisper && process.env.WHISPER_TAG === 'true' ? `[whispering] ${text}` : text;
      send({ type: 'text', token, last: true });
    },
    async play(url) {
      send({ type: 'play', source: url, loop: 1, interruptible: true });
    },
    async sms(body) {
      return sendSms(callerNumber, body, logger);
    },
    async end() {
      // Give the final line a moment to play before hanging up.
      setTimeout(() => send({ type: 'end', handoffData: JSON.stringify({ reason: 'game-over' }) }), 9000);
    },
  };
}
