'use strict';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Keeps the system message and as many of the newest messages as fit.
function trim(messages, max = 12000) {
  if (messages.length < 3) return messages;
  let start = messages.length - 1;
  let size = messages[0].content.length + messages[start].content.length;
  while (start > 1 && size + messages[start - 1].content.length <= max) {
    start -= 1;
    size += messages[start].content.length;
  }
  return [messages[0], ...messages.slice(start)];
}

class Groq {
  constructor({ apiKey, model, maxTokens = 250, fetcher = fetch, minInterval = 2000, backoff = 1000 }) {
    Object.assign(this, { apiKey, model, maxTokens, fetcher, minInterval, backoff });
    this.usage = { requests: 0, failures: 0, promptTokens: 0, completionTokens: 0 };
    this.last = 0;
    this.queue = Promise.resolve();
  }

  // Requests run one at a time.
  generate(messages) {
    const result = this.queue.then(() => this.attempt(messages));
    this.queue = result.catch(() => {});
    return result;
  }

  async attempt(messages) {
    const body = JSON.stringify({
      model: this.model,
      messages: trim(messages),
      max_completion_tokens: this.maxTokens,
      response_format: { type: 'json_object' },
    });
    for (let tries = 0; ; tries += 1) {
      await sleep(Math.max(0, this.minInterval - (Date.now() - this.last)));
      this.last = Date.now();
      this.usage.requests += 1;
      let error;
      let retry = true;
      let wait = this.backoff * 2 ** tries;
      try {
        const res = await this.fetcher('https://api.groq.com/openai/v1/chat/completions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json' },
          body,
          signal: AbortSignal.timeout(30000),
        });
        if (res.ok) {
          const data = await res.json();
          this.usage.promptTokens += data.usage?.prompt_tokens ?? 0;
          this.usage.completionTokens += data.usage?.completion_tokens ?? 0;
          const text = data.choices?.[0]?.message?.content?.trim();
          if (text) return text;
          retry = false;
          error = new Error('groq: respons kosong (coba naikkan GROQ_MAX_TOKENS)');
        } else {
          retry = res.status === 429 || res.status >= 500;
          wait = Math.max(wait, Number(res.headers.get('retry-after') ?? 0) * 1000);
          error = new Error(`groq: HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
        }
      } catch (err) {
        error = new Error(`groq: ${err.message}`);
      }
      this.usage.failures += 1;
      if (!retry || tries >= 2 || wait > 30000) throw error;
      await sleep(wait);
    }
  }
}

module.exports = { Groq, trim };
