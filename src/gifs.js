'use strict';

// GIPHY browser API keys are intentionally sent to the authenticated client.
// Search/trending and ID resolution run in the browser to follow GIPHY's
// integration rules. Only validated GIF IDs are persisted by this application.
function getClientConfig() {
  const apiKey = String(process.env.GIPHY_API_KEY || '').trim();
  return { enabled: !!apiKey, apiKey, provider: 'giphy' };
}

function isGifId(value) {
  return typeof value === 'string' && /^[A-Za-z0-9]{1,64}$/.test(value);
}

module.exports = { getClientConfig, isGifId };
