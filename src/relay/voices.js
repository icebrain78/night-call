// Voice routing for Conversation Relay.
// mode "config": one ElevenLabs voice per speaker, switched with a `config` message before each line.
// mode "lang":   fallback, each speaker mapped to an English variant whose <Language> has its own voice.
import { config } from '../config.js';

export const LANG_VOICES = {
  // Default ElevenLabs voices that Twilio documents for these English variants.
  'en-US': 'UgBBYS2sOqTuMpoF3BR0',
  'en-GB': 'Fahco4VZzobUeiPqni1S',
  'en-AU': '9Ft9sm9dzvprPILZmLJl',
  'en-IN': 'mCQMfsqGDT6IDkEKR20a',
};
const LANG_BY_SPEAKER = { narrator: 'en-US', 1: 'en-GB', 2: 'en-AU', 3: 'en-IN', 4: 'en-GB', 5: 'en-AU' };

export function voiceFor(speaker) {
  return speaker === 'narrator' ? config.voices.narrator : config.voices.npc[speaker] || config.voices.narrator;
}
export function langFor(speaker) {
  return LANG_BY_SPEAKER[speaker] || 'en-US';
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');

export function buildTwiml({ wsUrl, welcome }) {
  const attrs = {
    url: wsUrl,
    welcomeGreeting: welcome,
    welcomeGreetingInterruptible: 'none',
    ttsProvider: 'ElevenLabs',
    voice: config.voices.narrator,
    dtmfDetection: 'true',
    interruptible: 'any',
  };
  if (config.voices.crEvents) attrs.events = config.voices.crEvents;
  const attrStr = Object.entries(attrs)
    .map(([k, v]) => `${k}="${esc(v)}"`)
    .join(' ');
  const langs =
    config.voices.mode === 'lang'
      ? Object.entries(LANG_VOICES)
          .map(([code, voice]) => `<Language code="${code}" ttsProvider="ElevenLabs" voice="${voice}"/>`)
          .join('')
      : '';
  return `<?xml version="1.0" encoding="UTF-8"?><Response><Connect><ConversationRelay ${attrStr}>${langs}</ConversationRelay></Connect></Response>`;
}
