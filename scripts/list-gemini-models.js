// Lists Gemini models available to your API key (to pick GEMINI_MODEL).
const key = process.env.GEMINI_API_KEY;
if (!key) {
  console.error('Set GEMINI_API_KEY in .env first');
  process.exit(1);
}
const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
  headers: { 'x-goog-api-key': key },
});
if (!res.ok) {
  console.error(res.status, await res.text());
  process.exit(1);
}
const { models = [] } = await res.json();
for (const m of models) {
  if ((m.supportedGenerationMethods || []).includes('generateContent') && /flash/i.test(m.name)) {
    console.log(m.name.replace('models/', ''), '-', m.displayName);
  }
}
