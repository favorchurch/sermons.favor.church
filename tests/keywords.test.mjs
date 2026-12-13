import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzeNoteText, extractKeywords, replaceNoteKeywords, searchSermonsByKeywords, suggestTags, countWords } from '../src/search/keywords.ts';
import { fixture, ids } from './helpers/library-fixture.mjs';

const PARAGRAPHS = [
  'Faithfulness is the thread of the whole story. God keeps covenant with his people even when the people forget.',
  'The covenant began with Abraham, and the covenant was renewed at Sinai. Covenant love does not give up.',
  'Hope grows where faithfulness is practiced. Hope is not a feeling, hope is a promise we hold in the dark.',
  'John 3:16 reminds us how far the love of God reaches. Romans 8:28 says all things work together.',
  'When we pray we remember the covenant. Pray with open hands and an honest heart.',
  'Ang pananampalataya ay hindi lamang paniniwala. Ang pananampalataya ay pagtitiwala sa pangako ng Diyos.',
  'Faithfulness in small things prepares us for the great things. Faithfulness is learned slowly.'
];
const NOTE = PARAGRAPHS.join('\n');

test('keywords rank repeated topic words, skip stop words, numbers and Bible references', () => {
  const keywords = extractKeywords(NOTE);
  const terms = keywords.map(k => k.term);
  assert.ok(terms.includes('covenant'));
  assert.ok(terms.includes('faithfulness'));
  assert.ok(terms.includes('pananampalataya'), 'Filipino words count too');
  for (const noise of ['the', 'and', 'ang', 'john', 'romans', '16', '28']) assert.ok(!terms.includes(noise), noise + ' is not a keyword');
  assert.ok(keywords.every(k => k.score > 0 && Number.isFinite(k.score)));
  assert.deepEqual(keywords.map(k => k.score), [...keywords.map(k => k.score)].sort((a, b) => b - a), 'ranked by score');
  assert.ok(terms.includes('covenant love') || terms.some(t => t.includes(' ')), 'two-word phrases appear');
});

test('keywords are deterministic and independent of surrounding notes', () => {
  assert.deepEqual(extractKeywords(NOTE), extractKeywords(NOTE));
  assert.deepEqual(extractKeywords(NOTE), extractKeywords(NOTE.replace(/\n/g, '\r\n')), 'line ending style does not matter');
  assert.deepEqual(extractKeywords(''), []);
  assert.deepEqual(extractKeywords('   \n\n  '), []);
  assert.deepEqual(extractKeywords('the and of 123 456'), []);
});

test('a phrase never spans punctuation or a line break', () => {
  const text = 'grace mercy. mercy\ngrace '.repeat(40);
  const terms = extractKeywords(text).map(k => k.term);
  assert.ok(terms.includes('grace mercy'));
  assert.ok(!terms.includes('mercy mercy') && !terms.includes('mercy grace'));
});

test('diacritics fold in the stored term, the display form keeps them', () => {
  const keywords = extractKeywords(('Cañón señal\n').repeat(10));
  assert.ok(keywords.some(k => k.term === 'canon' && k.display === 'cañón'));
});

test('tags need a note long enough to judge and never repeat each other', () => {
  assert.deepEqual(suggestTags(extractKeywords('covenant covenant'), 2), []);
  const analysis = analyzeNoteText(NOTE);
  assert.ok(countWords(NOTE) >= 60);
  assert.ok(analysis.tags.length > 0 && analysis.tags.length <= 5);
  assert.equal(new Set(analysis.tags).size, analysis.tags.length);
  const words = analysis.tags.flatMap(tag => tag.split(' '));
  assert.equal(new Set(words).size, words.length, 'no word appears in two tags');
  assert.ok(analysis.tags.every(tag => tag.length <= 40 && tag === tag.toLowerCase()));
});

test('overlong words are not keywords', () => {
  const text = (('x'.repeat(80) + ' covenant\n').repeat(12));
  const terms = extractKeywords(text).map(k => k.term);
  assert.deepEqual(terms.filter(t => t.length > 40), []);
  assert.ok(terms.includes('covenant'));
});

async function withFixture(run) {
  const f = await fixture();
  try { await run(f); } finally { f.db.close(); }
}
const NOTE_ID = 'n0000000-0000-4000-8000-000000000001';
const addNote = (f, id = NOTE_ID, event = ids.event1, workspace = ids.w1) => f.db.execute(
  "INSERT INTO preaching_notes(id, workspace_id, event_id, kind, label) VALUES (?, ?, ?, 'text', 'Pasted')", [id, workspace, event]);
const find = (f, text, options = {}) => searchSermonsByKeywords(f.env.DB, ids.w1, text, { limit: 20, ...options });

test('sermon search finds a sermon by a keyword that appears only in its notes', async () => {
  await withFixture(async f => {
    assert.ok(!['Alpha Hope Sermon', 'John 3:16'].join(' ').toLowerCase().includes('covenant'), 'the word is in no title or reference');
    addNote(f);
    assert.deepEqual(await find(f, 'covenant'), [], 'nothing before keywords are stored');
    await replaceNoteKeywords(f.env.DB, ids.w1, NOTE_ID, extractKeywords(NOTE));
    assert.deepEqual(await find(f, 'covenant'), [{ sermon_id: ids.sermon1, title: 'Alpha Hope Sermon', archived: false }]);
    assert.equal((await find(f, 'COVENANT')).length, 1, 'case does not matter');
    assert.equal((await find(f, 'covenant love')).length, 1, 'every word may match a different keyword or a phrase');
    assert.equal((await find(f, 'covenant unicorn')).length, 0, 'every word must match');
    assert.equal((await find(f, 'covena')).length, 0, 'whole words only');
    assert.equal((await find(f, '   ')).length, 0);
    assert.equal((await find(f, 'covenant', { limit: 0 })).length, 0);
  });
});

test('keyword search stays inside the workspace, hides archived sermons and removed notes', async () => {
  await withFixture(async f => {
    addNote(f);
    await replaceNoteKeywords(f.env.DB, ids.w1, NOTE_ID, extractKeywords(NOTE));
    assert.deepEqual(await searchSermonsByKeywords(f.env.DB, ids.w2, 'covenant', { limit: 20 }), [], 'another workspace sees nothing');
    f.db.execute('UPDATE sermons SET archived_at = CURRENT_TIMESTAMP WHERE id = ?', [ids.sermon1]);
    assert.equal((await find(f, 'covenant')).length, 0);
    assert.equal((await find(f, 'covenant', { includeArchived: true }))[0].archived, true);
    f.db.execute('UPDATE sermons SET archived_at = NULL, deleted_at = CURRENT_TIMESTAMP WHERE id = ?', [ids.sermon1]);
    assert.equal((await find(f, 'covenant', { includeArchived: true })).length, 0, 'deleted sermons never match');
    f.db.execute('UPDATE sermons SET deleted_at = NULL WHERE id = ?', [ids.sermon1]);
    f.db.execute('DELETE FROM preaching_notes WHERE id = ?', [NOTE_ID]);
    assert.equal((await find(f, 'covenant')).length, 0, 'keywords go with the note');
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM note_keywords')[0].n, 0);
  });
});

test('keywords of a note whose source version was revoked never match', async () => {
  await withFixture(async f => {
    f.db.execute("UPDATE sermon_versions SET indexing_state = 'revoked' WHERE id = ?", [ids.version1]);
    f.db.execute("INSERT INTO preaching_notes(id, workspace_id, event_id, kind, label, r2_object_key, source_version_id) VALUES (?, ?, ?, 'pdf', 'Printed', 'workspaces/x/pdfs/a.pdf', ?)",
      [NOTE_ID, ids.w1, ids.event1, ids.version1]);
    await replaceNoteKeywords(f.env.DB, ids.w1, NOTE_ID, extractKeywords(NOTE));
    assert.equal((await find(f, 'covenant')).length, 0);
  });
});

test('replacing keywords replaces, and a deleted note stores none', async () => {
  await withFixture(async f => {
    addNote(f);
    await replaceNoteKeywords(f.env.DB, ids.w1, NOTE_ID, extractKeywords(NOTE));
    await replaceNoteKeywords(f.env.DB, ids.w1, NOTE_ID, extractKeywords('mercy mercy\nmercy\n'));
    assert.deepEqual(f.db.query('SELECT keyword FROM note_keywords ORDER BY keyword').map(r => r.keyword), ['mercy']);
    await replaceNoteKeywords(f.env.DB, ids.w1, 'n0000000-0000-4000-8000-0000000000ff', extractKeywords(NOTE));
    assert.equal(f.db.query('SELECT COUNT(*) AS n FROM note_keywords')[0].n, 1, 'no row for a note that does not exist');
  });
});

test('scores are count x ln(1 + paragraphs / paragraphs containing the term), phrases weigh 1.5', () => {
  const concentrated = extractKeywords('alpha alpha alpha alpha\nbeta\nbeta\nbeta\nbeta\nomega');
  assert.deepEqual(concentrated.map(k => [k.term, k.score]), [['alpha', 7.7836], ['beta', 3.6652], ['omega', 1.9459]],
    'a word packed into one paragraph outranks one spread over four');
  const phrase = extractKeywords('grace mercy grace mercy\none\ntwo\nthree\nfour\nfive');
  assert.equal(phrase.find(k => k.term === 'grace mercy').score, 5.8377);
  assert.equal(phrase.find(k => k.term === 'grace').score, 3.8918);
  assert.equal(phrase.find(k => k.term === 'mercy grace').score, 2.9189);
});

test('a single long line is scored over windows of words, not as one paragraph', () => {
  const line = Array.from({ length: 120 }, (_, i) => (i < 40 ? 'alpha' : i < 80 ? 'beta' : 'gamma')).join(' ');
  assert.equal(extractKeywords(line).find(k => k.term === 'alpha').score, 55.4518, '40 x ln(1 + 3 windows / 1)');
});

test('long notes drop words that appear once, short notes keep them', () => {
  const long = ('covenant faith '.repeat(11) + '\n').repeat(8) + 'unicorn\n';
  assert.ok(countWords(long) > 150);
  assert.ok(!extractKeywords(long).some(k => k.term === 'unicorn'));
  assert.ok(extractKeywords('unicorn\ncovenant covenant').some(k => k.term === 'unicorn'));
});

test('tags need at least 60 words and skip anything over 40 characters', () => {
  const word = (term, display = term) => ({ term, display, count: 2, words: term.includes(' ') ? 2 : 1, score: 1 });
  const keywords = [word('a'.repeat(25) + ' ' + 'b'.repeat(25)), word('covenant'), word('grace')];
  assert.deepEqual(suggestTags(keywords, 59), []);
  assert.deepEqual(suggestTags(keywords, 60), ['covenant', 'grace']);
  assert.deepEqual(suggestTags([word('covenant love'), word('covenant'), word('love'), word('grace')], 100), ['covenant love', 'grace']);
  assert.deepEqual(suggestTags(extractKeywords(NOTE), countWords(NOTE)), analyzeNoteText(NOTE).tags);
});

test('a word matches a phrase keyword that contains it, and only whole words do', async () => {
  await withFixture(async f => {
    addNote(f);
    await replaceNoteKeywords(f.env.DB, ids.w1, NOTE_ID, [{ term: 'grace mercy', score: 1 }]);
    for (const query of ['grace', 'mercy', 'grace mercy', 'MERCY grace']) assert.equal((await find(f, query)).length, 1, query);
    for (const query of ['ace', 'merc', 'race mercy', 'grace unicorn']) assert.equal((await find(f, query)).length, 0, query);
  });
});
