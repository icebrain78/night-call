// Small Twilio helpers without the SDK: request signature check and SMS sending.
import crypto from 'node:crypto';
import { config } from './config.js';

/**
 * Twilio signature: base64(HMAC-SHA1(authToken, url + sorted(key+value) of POST params)).
 * https://www.twilio.com/docs/usage/webhooks/webhooks-security
 */
export function computeSignature(authToken, url, params = {}) {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, k) => acc + k + params[k], url);
  return crypto.createHmac('sha1', authToken).update(Buffer.from(data, 'utf-8')).digest('base64');
}

export function isValidSignature({ authToken, signature, url, params }) {
  if (!authToken || !signature) return false;
  const expected = computeSignature(authToken, url, params);
  const a = Buffer.from(expected);
  const b = Buffer.from(String(signature));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Send an SMS. Returns true on success, false when SMS is unavailable (caller gets it by voice instead). */
export async function sendSms(to, body, logger = console) {
  const { accountSid, authToken, phoneNumber, smsEnabled } = config.twilio;
  if (!smsEnabled || !accountSid || !authToken || !phoneNumber) return false;
  if (!/^\+\d{6,15}$/.test(to || '')) return false; // browser/SIP callers have no phone number
  try {
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ To: to, From: phoneNumber, Body: body }),
    });
    if (!res.ok) {
      logger.warn?.(`[sms] failed HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return false;
    }
    return true;
  } catch (err) {
    logger.warn?.(`[sms] error ${err.message}`);
    return false;
  }
}
