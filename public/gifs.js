(() => {
  'use strict';
  // Direct browser calls, no local storage of results/media URLs.
  // https://developers.giphy.com/docs/api/
  const API_ROOT = 'https://api.giphy.com/v1/gifs';
  let settings = { enabled: false, apiKey: '' };
  const isId = (id) => typeof id === 'string' && /^[A-Za-z0-9]{1,64}$/.test(id);

  function configure(config) {
    settings = { enabled: !!config?.enabled && typeof config.apiKey === 'string' && !!config.apiKey, apiKey: typeof config?.apiKey === 'string' ? config.apiKey : '' };
  }

  function mediaUrl(value) {
    if (typeof value !== 'string' || value.length > 4096) throw new Error('GIPHY returned an invalid image');
    let url;
    try { url = new URL(value); } catch { throw new Error('GIPHY returned an invalid image'); }
    const host = url.hostname.toLowerCase();
    if (url.protocol !== 'https:' || url.username || url.password || url.port ||
        !(host === 'giphy.com' || host.endsWith('.giphy.com') || host === 'giphyusercontent.com' || host.endsWith('.giphyusercontent.com'))) {
      throw new Error('GIPHY returned an invalid image');
    }
    return value; // Preserve query parameters exactly as returned by the provider.
  }

  function gifResult(value) {
    if (!value || !isId(value.id) || !value.images) throw new Error('GIPHY returned an invalid GIF');
    // GIPHY sometimes returns an empty object for a rendition; use the next
    // available image rather than treating that empty object as a valid URL.
    const choose = (names) => {
      for (const name of names) {
        const candidate = value.images[name];
        if (!candidate?.url) continue;
        mediaUrl(candidate.url);
        return candidate;
      }
      throw new Error('GIPHY returned an invalid image');
    };
    const full = choose(['downsized', 'original', 'fixed_width', 'fixed_height']);
    const preview = choose(['fixed_width_small', 'fixed_width', 'fixed_height_small', 'downsized', 'original']);
    const dimension = (number) => Math.min(8192, Math.max(1, Number(number) || 200));
    return {
      id: value.id,
      title: typeof value.title === 'string' ? value.title.slice(0, 160) : 'GIF',
      url: mediaUrl(full?.url), preview: mediaUrl(preview?.url),
      width: dimension(full?.width), height: dimension(full?.height),
    };
  }

  async function request(endpoint, params = {}) {
    if (!settings.enabled) throw new Error('GIF search is not configured');
    const url = new URL(`${API_ROOT}${endpoint}`);
    url.searchParams.set('api_key', settings.apiKey);
    url.searchParams.set('rating', 'g');
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, String(value));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(url.href, { signal: controller.signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
      if (response.status === 429) throw new Error('GIPHY rate limit reached. Try again later.');
      if (response.status === 401 || response.status === 403) throw new Error('The GIPHY key does not allow this request');
      if (!response.ok) throw new Error('Could not reach GIPHY');
      if (Number(response.headers.get('Content-Length')) > 3 * 1024 * 1024) throw new Error('The GIPHY response is too large');
      let raw = '';
      if (response.body?.getReader) {
        const reader = response.body.getReader(), decoder = new TextDecoder();
        let length = 0;
        while (true) {
          const part = await reader.read();
          if (part.done) break;
          length += part.value.byteLength;
          if (length > 3 * 1024 * 1024) { await reader.cancel(); throw new Error('The GIPHY response is too large'); }
          raw += decoder.decode(part.value, { stream: true });
        }
        raw += decoder.decode();
      } else {
        raw = await response.text();
        if (raw.length > 3 * 1024 * 1024) throw new Error('The GIPHY response is too large');
      }
      const body = JSON.parse(raw);
      if (body.meta?.status && Number(body.meta.status) !== 200) throw new Error('Could not reach GIPHY');
      return body;
    } catch (error) {
      if (error.name === 'AbortError') throw new Error('GIPHY timed out. Try again.');
      if (error instanceof SyntaxError) throw new Error('GIPHY returned an invalid response');
      throw error;
    } finally { clearTimeout(timer); }
  }

  async function search(query = '', offset = 0) {
    if (typeof query !== 'string' || [...query].length > 50) throw new Error('Search terms can contain up to 50 characters');
    const trending = !query.trim();
    const maxOffset = trending ? 499 : 4999;
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > maxOffset) throw new Error('Invalid GIF page');
    const params = { offset, limit: 24 };
    if (!trending) { params.q = query; params.lang = 'en'; }
    const body = await request(trending ? '/trending' : '/search', params);
    if (!Array.isArray(body.data)) throw new Error('GIPHY returned an invalid list');
    const results = body.data.map(gifResult);
    const count = Number(body.pagination?.count) || results.length;
    const next = offset + count;
    const total = Number(body.pagination?.total_count);
    const hasMore = count > 0 && next <= maxOffset && (Number.isFinite(total) ? next < total : count >= 24);
    return { results, nextOffset: hasMore ? next : null };
  }

  async function resolve(id) {
    if (!isId(id)) throw new Error('Invalid GIF ID');
    const body = await request(`/${encodeURIComponent(id)}`);
    return gifResult(body.data);
  }

  async function resolveMany(ids) {
    if (!Array.isArray(ids) || ids.length > 100 || ids.some((id) => !isId(id))) throw new Error('Invalid GIF list');
    if (!ids.length) return [];
    const body = await request('', { ids: [...new Set(ids)].join(',') });
    if (!Array.isArray(body.data)) throw new Error('GIPHY returned an invalid list');
    return body.data.map(gifResult);
  }

  window.ChatGifs = Object.freeze({ configure, search, resolve, resolveMany });
})();
