// Twilio Access Token (JWT) with a Voice grant, signed with an API Key secret. No SDK needed.
// Format: https://www.twilio.com/docs/iam/access-tokens
import crypto from 'node:crypto';

const b64url = (buf) => Buffer.from(buf).toString('base64').replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');

export function createVoiceToken({ accountSid, apiKeySid, apiKeySecret, appSid, identity, ttl = 3600, now = Math.floor(Date.now() / 1000) }) {
  const header = { alg: 'HS256', typ: 'JWT', cty: 'twilio-fpa;v=1' };
  const payload = {
    jti: `${apiKeySid}-${now}`,
    iss: apiKeySid,
    sub: accountSid,
    iat: now,
    exp: now + ttl,
    grants: {
      identity,
      voice: { outgoing: { application_sid: appSid } },
    },
  };
  const data = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const sig = crypto.createHmac('sha256', apiKeySecret).update(data).digest();
  return `${data}.${b64url(sig)}`;
}
