/**
 * Unit coverage for the rendering primitives every reply goes through:
 * `panels.js` (pbtn/fmt_secs/xeno_bar/metadata), `premium_emoji.js`
 * (promote_mode, fallbacks, small caps), `rich_msg.js` (format_lang, rich_md,
 * tag-safe truncation) and `i18n.js` (locale lookup + substitution).
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import * as panels from '../tgcloud/lib/panels.js';
import * as pe from '../tgcloud/lib/premium_emoji.js';
import * as rich from '../tgcloud/lib/rich_msg.js';
import * as i18n from '../tgcloud/lib/i18n.js';

test('fmt_secs renders MM:SS, HH:MM:SS, and never a negative clock', () => {
  assert.equal(panels.fmtSecs(0), '00:00');
  assert.equal(panels.fmtSecs(59.9), '00:59');
  assert.equal(panels.fmtSecs(61), '01:01');
  assert.equal(panels.fmtSecs(3599), '59:59');
  assert.equal(panels.fmtSecs(3600), '01:00:00');
  assert.equal(panels.fmtSecs(3661), '01:01:01');
  assert.equal(panels.fmtSecs(-5), '00:00');
  assert.equal(panels.fmtSecs('abc'), '00:00');
  assert.equal(panels.fmtSecs(null), '00:00');
});

test('xeno_bar is always ten slots and never claims completion for a bad percent', () => {
  assert.equal(panels.xenoBar(0), `◉${'—'.repeat(9)}`);
  assert.equal(panels.xenoBar(10), `◉${'—'.repeat(9)}`);
  assert.equal(panels.xenoBar(20), `—◉${'—'.repeat(8)}`);
  assert.equal(panels.xenoBar(55), `${'—'.repeat(5)}◉${'—'.repeat(4)}`);
  assert.equal(panels.xenoBar(95), `${'—'.repeat(8)}◉—`);
  assert.equal(panels.xenoBar(100), `${'—'.repeat(9)}◉`);
  assert.equal(panels.xenoBar(Number.NaN), `◉${'—'.repeat(9)}`);
  for (const value of [0, 1, 33, 66, 100, -20, 'x']) {
    assert.equal([...panels.xenoBar(value)].length, 10, `bar width for ${value}`);
  }
});

test('pbtn / pbtnUrl / pbtnIcon build Bot API 9.4 button objects', () => {
  assert.deepEqual(panels.pbtn('Play', 'ADMIN Pp|-100', 'success', 'PLAY'), {
    text: 'Play',
    callback_data: 'ADMIN Pp|-100',
    style: 'success',
    icon_custom_emoji_id: pe.emojiId('PLAY'),
  });
  // Numeric text is coerced, unknown emoji keys add no icon.
  assert.deepEqual(panels.pbtn(5, 'x'), { text: '5', callback_data: 'x' });
  assert.deepEqual(panels.pbtnUrl('Docs', 'https://example.com'), { text: 'Docs', url: 'https://example.com' });
  assert.equal(panels.pbtnUrl('Docs', 'https://example.com', 'danger', 'CLOSE').style, 'danger');
  assert.deepEqual(panels.pbtnIcon('close', 'danger', 'CLOSE'), {
    text: pe.BLANK_BTN_TEXT,
    callback_data: 'close',
    style: 'danger',
    icon_custom_emoji_id: pe.emojiId('CLOSE'),
  });
});

test('panel labels fall back to the upstream defaults and localized source names', () => {
  assert.equal(panels.panelText('definitely_not_a_key', 'fallback', 'en'), 'fallback');
  assert.equal(panels.panelText('panel_source_audio', 'fallback', 'en'), 'ᴀᴜᴅɪᴏ sᴛʀᴇᴀᴍ');
  assert.equal(panels.sourceLabel('Video'), 'ᴠɪᴅᴇᴏ sᴛʀᴇᴀᴍ');
  assert.equal(panels.sourceLabel('LiveRadio'), 'ʟɪᴠᴇ sᴛʀᴇᴀᴍ');
  assert.equal(panels.sourceLabel('UnknownKind'), 'ᴀᴜᴅɪᴏ sᴛʀᴇᴀᴍ');
});

test('metadata compaction counts code points and never leaks control characters', () => {
  assert.equal(panels.compactText('  spaced  ', 20), 'spaced');
  assert.equal(panels.compactText('😀😀😀', 2), '😀😀…');
  assert.equal(panels.compactText('abc\u0007def', 3), 'abc…');
  assert.equal(panels.compactText(null, 5), '');
  assert.equal([...panels.compactText('x'.repeat(80), 72)].length, 73, '72 chars + ellipsis');
});

test('track titles link only ordinary http(s) URLs and stay escaped', () => {
  assert.equal(
    panels.trackTitleHtml('a <b> & "c"', 'https://e.com/x?a=1&b=2'),
    '<a href="https://e.com/x?a=1&amp;b=2">a &lt;b&gt; &amp; &quot;c&quot;</a>',
  );
  assert.equal(panels.trackTitleHtml('t', 'javascript:alert(1)'), 't');
  assert.equal(panels.trackTitleHtml('t', 'https://user:pw@e.com/x'), 't');
  assert.equal(panels.trackTitleHtml('', null), 'Untitled track');
  assert.equal(panels.trackTitleHtml('x'.repeat(100)), `${'x'.repeat(72)}…`);
});

test('durationLabel distinguishes a live stream from a missing duration', () => {
  assert.equal(panels.durationLabel({ kind: 'LiveRadio' }), 'LIVE');
  assert.equal(panels.durationLabel({ duration_label: '3:04' }), '3:04');
  assert.equal(panels.durationLabel({ duration_sec: 75 }), '01:15');
  assert.equal(panels.durationLabel({ duration_secs: 61 }), '01:01');
  assert.equal(panels.durationLabel({}), 'Unknown');
  assert.equal(panels.durationLabel({ duration_sec: 0 }), 'Unknown');
});

test('premium emoji registry exposes ids, fallbacks, and the premium switch', () => {
  assert.equal(pe.PREMIUM_EMOJIS.size, 150);
  assert.equal(pe.emojiId('definitely_not_a_key'), null);
  assert.ok(pe.emojiId('PLAY'));
  assert.equal(pe.renderEmoji('PLAY', false), '▶️');
  assert.equal(pe.renderEmoji('definitely_not_a_key', true), '🎵');
  assert.match(pe.renderEmoji('PLAY', true), /^<tg-emoji emoji-id="\d+">▶️<\/tg-emoji>$/);
  assert.equal(pe.pe('PAUSE', false), '⏸️');
  for (const off of ['false', '0', 'no', 'off', 'DISABLED']) assert.equal(pe.premiumSetting(off), false);
  for (const on of [undefined, null, '', 'true', '1', 'yes']) assert.equal(pe.premiumSetting(on), true);
  assert.equal(pe.premiumEnabled('false'), false);
  assert.equal(pe.premiumEnabled(), true);
  assert.equal(pe.fallbackForId(pe.emojiId('MUSIC_NOTE')), '🎵');
  assert.equal(pe.fallbackForId('not-an-id'), '🎵');
});

test('promote_mode consumes variation selectors and preserves protected or composed text', () => {
  const play = pe.emojiId('PLAY');
  assert.equal(pe.promoteMode('play ▶️', true), `play <tg-emoji emoji-id="${play}">▶️</tg-emoji>`);
  // A bare glyph becomes the same custom emoji, without a stray selector.
  assert.equal(pe.promoteMode('▶', true), `<tg-emoji emoji-id="${play}">▶</tg-emoji>`);
  // Already-tagged and code/pre content must never be re-wrapped.
  assert.equal(pe.promoteMode('<code>▶️</code>', true), '<code>▶️</code>');
  const tagged = pe.promoteMode('▶️', true);
  assert.equal(pe.promoteMode(tagged, true), tagged);
  // Composed sequences stay plain text instead of being split.
  assert.equal(pe.promoteMode('👋🏽 hi', true), '👋🏽 hi');
  // Premium off strips wrappers rather than leaving them for Telegram.
  assert.equal(pe.promoteMode('▶️', false), '▶️');
  assert.equal(pe.normalizeEmojiHtmlMode('<tg-emoji emoji-id="1">▶️</tg-emoji>', false), '▶️');
  assert.equal(pe.toSmallCaps('Aoi Music v2'), 'ᴀᴏɪ ᴍᴜsɪᴄ ᴠ2');
  assert.equal(pe.escapeHtml('<a & "b">'), '&lt;a &amp; &quot;b&quot;&gt;');
});

test('format_lang fills positional and sequential slots but keeps unknown braces', () => {
  assert.equal(rich.formatLang('{0} and {} and {1}', ['A', 'B', 'C']), 'A and A and B');
  assert.equal(rich.formatLang('no slots', ['A']), 'no slots');
  assert.equal(rich.formatLang('{2}', ['A', 'B']), '{2}');
  assert.equal(rich.formatLang('{name}', ['A']), '{name}');
  assert.equal(rich.formatLang('{0}{0}', ['x']), 'xx');
  assert.equal(rich.formatLang(null, []), '');
});

test('rich_md converts the catalogue Markdown subset before sending', () => {
  assert.equal(
    rich.richMd('**b** __i__ `c` [l](https://e.com)'),
    '<b>b</b> <i>i</i> <code>c</code> <a href="https://e.com">l</a>',
  );
  assert.equal(rich.richMd('plain text'), 'plain text');
});

test('truncateHtml keeps tags balanced, entities intact, and respects the limit', () => {
  // Short captions are blockquote-wrapped (`blockquote_html`).
  assert.equal(rich.truncateHtml('hi', 1024), '<blockquote>hi</blockquote>');
  assert.equal(rich.truncateHtml('<blockquote>q</blockquote>', 1024), '<blockquote>q</blockquote>');
  assert.equal(rich.truncateHtml('', 1024), '');
  assert.equal(rich.truncateHtml('anything', 0), '');

  const long = rich.truncateHtml('a'.repeat(40), 30);
  assert.ok([...long].length <= 30, `length ${[...long].length}`);
  // The wrapper tags and their closers are reserved out of the budget.
  assert.equal(long, `<blockquote>${'a'.repeat(4)}…</blockquote>`);

  const bold = rich.truncateHtml(`<b>${'x'.repeat(60)}</b>`, 40);
  assert.ok([...bold].length <= 40, 'bold truncation fits the limit');
  assert.match(bold, /^<blockquote><b>x+…<\/b><\/blockquote>$/);

  const entity = rich.truncateHtml(`${'a'.repeat(20)} &amp; ${'b'.repeat(20)}`, 34);
  assert.doesNotMatch(entity, /&(?:a|am)?…/, 'entities are never split');
  assert.ok([...entity].length <= 34);

  // Astral characters count as one unit, never half a surrogate pair.
  const emoji = rich.truncateHtml(`<b>${'😀'.repeat(40)}</b>`, 20);
  assert.ok([...emoji].length <= 20);
  assert.ok(!emoji.includes('\uFFFD'));
  assert.equal(rich.caption('**x**'), '<blockquote><b>x</b></blockquote>');
});

test('i18n resolves locale packs, falls back to English, and substitutes args', () => {
  assert.equal(i18n.availableLanguages().length, 50);
  assert.deepEqual(i18n.missingLoaders(), []);
  assert.equal(i18n.hasLocale('hi'), true);
  assert.equal(i18n.hasLocale('not-a-locale'), false);
  assert.equal(i18n.languageList().length, 50);
  assert.match(i18n.languageName('en'), /English$/);

  assert.equal(i18n.tr('definitely_missing_key', 'en'), 'definitely_missing_key');
  // A locale without the key falls back to the English catalogue.
  assert.match(i18n.tr('name', 'zz'), /English/);
  assert.equal(i18n.trf('joinreq_bio', 'en', ['note']), '\nBio: note');
  assert.equal(i18n.t('joinreq_by', { 0: 'A' }), 'A\nBy: {1}');
  assert.equal(i18n.t('joinreq_by', 'en', { 0: 'A' }), 'A\nBy: {1}');
  assert.equal(i18n.t('joinreq_by', 'en', ['A', 'B']), 'A\nBy: B');
});

test('the emoji registry only wraps known glyphs with distinct ids', () => {
  const ids = new Set();
  for (const [key, [id, fallback]] of pe.PREMIUM_EMOJIS) {
    assert.match(id, /^\d+$/, `${key} id must be numeric`);
    assert.ok(String(fallback).length > 0, `${key} needs a fallback glyph`);
    assert.match(pe.emojiId(key), /^\d+$/, `${key} must resolve to a custom emoji id`);
    ids.add(pe.emojiId(key));
  }
  // Fiona's supplemental pack intentionally remaps shared glyphs, so several
  // keys can share one id; every key still resolves to a numeric id.
  assert.ok(ids.size > 90, `expected many distinct ids, saw ${ids.size}`);
  assert.equal(pe.GLYPHS.length > 100, true);
  assert.deepEqual(pe.premiumEmojiEntry('PLAY'), ['6066663132623807248', '▶️']);
  assert.equal(pe.premiumEmojiEntry('definitely_not_a_key'), null);
});
