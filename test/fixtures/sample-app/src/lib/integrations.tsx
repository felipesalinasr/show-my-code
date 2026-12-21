// Talks to OpenAI and the Meta Graph API; Zapier webhooks land here too.
const OPENAI_URL = 'https://api.openai.com/v1/chat/completions';
const GRAPH = `https://graph.facebook.com/v19.0`;

export async function send(text: string) {
  const key = process.env.KAPSO_API_KEY;
  const { COMPOSIO_API_KEY, LOG_LEVEL: level } = process.env;
  const base = import.meta.env.VITE_SUPABASE_URL;
  return fetch(OPENAI_URL, { method: 'POST', body: JSON.stringify({ text, key, COMPOSIO_API_KEY, level, base, GRAPH }) });
}
