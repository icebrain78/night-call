const env = process.env;
const num = (v, d) => (v === undefined || v === '' ? d : Number(v));
const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(v));

export const config = {
  port: num(env.PORT, 8790),
  publicBaseUrl: (env.PUBLIC_BASE_URL || '').replace(/\/$/, ''),
  maxSessions: num(env.MAX_SESSIONS, 5),
  maxCallMinutes: num(env.MAX_CALL_MINUTES, 12),

  twilio: {
    accountSid: env.TWILIO_ACCOUNT_SID || '',
    authToken: env.TWILIO_AUTH_TOKEN || '',
    phoneNumber: env.TWILIO_PHONE_NUMBER || '',
    validateSignature: bool(env.VALIDATE_SIGNATURE, true),
    wsSignatureMode: env.WS_SIGNATURE_MODE || 'log',
    smsEnabled: bool(env.SMS_ENABLED, true),
    apiKeySid: env.TWILIO_API_KEY_SID || '',
    apiKeySecret: env.TWILIO_API_KEY_SECRET || '',
    twimlAppSid: env.TWILIO_TWIML_APP_SID || '',
  },

  web: {
    // Optional passcode for the browser phone page (empty = open, e.g. for judges)
    passcode: env.WEB_CALL_PASSCODE || '',
    tokensPerHourPerIp: num(env.WEB_TOKENS_PER_HOUR, 10),
    // Secret for the "type instead of talk" test box on /call?debug=1 (empty = disabled)
    debugKey: env.DEBUG_KEY || '',
  },

  voices: {
    mode: env.VOICE_SWITCH_MODE || 'config',
    narrator: env.NARRATOR_VOICE || 'UgBBYS2sOqTuMpoF3BR0',
    npc: {
      1: env.NPC1_VOICE || '21m00Tcm4TlvDq8ikWAM',
      2: env.NPC2_VOICE || 'pNInz6obpgDQGcFmaJgB',
      3: env.NPC3_VOICE || 'Fahco4VZzobUeiPqni1S',
      4: env.NPC4_VOICE || '9Ft9sm9dzvprPILZmLJl',
      5: env.NPC5_VOICE || 'TxGEqnHWrfWFTfGW9XjX',
    },
    crEvents: env.CR_EVENTS || '',
    nightSoundUrl: env.NIGHT_SOUND_URL || '',
  },

  llm: {
    order: (env.LLM_ORDER || 'gemini,claude').split(',').map((s) => s.trim()).filter(Boolean),
    timeoutMs: num(env.LLM_TIMEOUT_MS, 7000),
    geminiKey: env.GEMINI_API_KEY || '',
    geminiModel: env.GEMINI_MODEL || 'gemini-3.1-flash-lite',
    geminiThinkingLevel: env.GEMINI_THINKING_LEVEL || '',
    anthropicKey: env.ANTHROPIC_API_KEY || '',
    claudeModel: env.CLAUDE_MODEL || 'claude-haiku-5-5',
  },

  // Demo recordings: calls from DEMO_CALLER get a fixed Mafia seat so the story is repeatable.
  demo: { caller: env.DEMO_CALLER || '', mafiaSeat: num(env.DEMO_MAFIA_SEAT, 0) },
  transcriptsDir: env.TRANSCRIPTS_DIR || './transcripts',

  game: {
    playerRole: env.PLAYER_ROLE || 'detective',
    dayMaxExchanges: num(env.DAY_MAX_EXCHANGES, 5),
    maxDays: num(env.MAX_DAYS, 2),
  },
};
