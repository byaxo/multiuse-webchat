'use strict';
// Unicode Emoji 17.0 RGI sequences, English names and subgroups.
// Source: https://unicode.org/Public/17.0.0/emoji/emoji-test.txt
// Copyright Unicode, Inc. Distributed under src/UNICODE-LICENSE.txt.
const catalog = require('../public/emoji-data.json');
const withoutPresentation = (emoji) => emoji.replace(/\uFE0F/g, '');
const canonical = new Map(catalog.map((entry) => [withoutPresentation(entry.emoji), entry.emoji]));

function normalizeEmoji(value) {
  if (typeof value !== 'string' || value.length > 64) return null;
  return canonical.get(withoutPresentation(value)) || null;
}

module.exports = { normalizeEmoji, isEmoji: (value) => normalizeEmoji(value) !== null };
