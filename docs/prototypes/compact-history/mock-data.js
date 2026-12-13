// Synthetic data only. No real sermon, person, church or date is used.
(function () {
  function rng(seed) { let a = seed >>> 0; return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const rand = rng(20261213);
  const pick = list => list[Math.floor(rand() * list.length)];
  const pad = n => String(n).padStart(2, '0');
  // Sundays, counted back from Sunday 6 December 2026.
  function sunday(weeksBack) { const d = new Date(Date.UTC(2026, 11, 6) - weeksBack * 7 * 86400000); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); }

  const FIRST = ['The Weight of', 'A Table for', 'Songs in', 'Letters to', 'The Long Road to', 'Rest for', 'Wells of', 'The Quiet Work of', 'Kept by', 'Room for', 'Bread for', 'Light for', 'The Slow Miracle of', 'An Honest Prayer for', 'Held Together by', 'Faithful in'];
  const SECOND = ['Mercy', 'the Weary', 'the Night', 'the Exiles', 'Emmaus', 'Contentment', 'the Restless', 'Joy', 'Grace', 'the Promise', 'the Stranger', 'the Waiting', 'the Journey', 'the Next Step', 'Forgiveness', 'Monday Morning', 'the Harvest', 'Small Things'];
  const HAND = ['Love That Does Not Keep Score', 'Hope in the Waiting', 'A Table in the Wilderness', 'For God So Loved', 'An Anchor That Holds', 'Named Before You Achieved Anything', 'Walking on Water', 'The Gardener and the Fig Tree', 'Unhurried', 'Ordinary Saints', 'Come and See', 'What the Storm Cannot Take', 'The Second Mile', 'Salt', 'Dust and Breath', 'How Long, O Lord', 'Neighbors', 'The Door Is Still Open', 'Enough for Today', 'Yes and Amen', 'A Borrowed Tomb', 'Fire on the Beach', 'Jars of Clay', 'Lamps and Oil', 'Counting the Cost', 'The Younger Brother', 'The Older Brother', 'Before the Rooster Crows', 'Wait Here', 'Go and Tell'];
  const SERIES = ['', '', '', 'Enough', 'Everyday Love', 'Daily Bread', 'Parables of the Kingdom', 'Unshaken', 'Psalms for the Road', 'Letters from Prison'];
  const BOOKS = [['Genesis', 50], ['Exodus', 40], ['Ruth', 4], ['1 Samuel', 31], ['Psalm', 150], ['Proverbs', 31], ['Isaiah', 66], ['Jeremiah', 52], ['Habakkuk', 3], ['Matthew', 28], ['Mark', 16], ['Luke', 24], ['John', 21], ['Acts', 28], ['Romans', 16], ['1 Corinthians', 16], ['2 Corinthians', 13], ['Galatians', 6], ['Ephesians', 6], ['Philippians', 4], ['Colossians', 4], ['Hebrews', 13], ['James', 5], ['1 Peter', 5], ['Revelation', 22]];
  const VERSIONS = ['Original manuscript', 'Original manuscript', 'Original manuscript', 'Original manuscript', 'Guest edition', 'Short edition', 'Camp edition', 'PDF notes', ''];
  function reference() { const [book, chapters] = pick(BOOKS); const c = 1 + Math.floor(rand() * chapters); const v = 1 + Math.floor(rand() * 20); return book + ' ' + c + ':' + v + '-' + (v + 2 + Math.floor(rand() * 12)); }

  const sermons = [];
  const events = []; // { sid, loc, date, precision, version }
  let n = 0;
  function sermon(title, refs, opts) { const s = Object.assign({ id: 's' + String(++n).padStart(4, '0'), title, refs: refs || [], series: '', hasNotes: false, archived: false }, opts || {}); sermons.push(s); return s; }
  function preach(s, loc, date, version, precision) { events.push({ sid: s.id, loc, date, precision: precision || 'exact', version: version === undefined ? 'Original manuscript' : version }); }

  // Hand-made edge cases at Riverbend Chapel.
  const grace = sermon('Grace Enough for Today', ['2 Corinthians 12:7-10', 'Matthew 14:22-33'], { series: 'Enough', hasNotes: true });
  preach(grace, 'riverbend', sunday(0)); preach(grace, 'riverbend', sunday(11), 'Original manuscript (Riverbend Chapel)'); preach(grace, 'riverbend', sunday(47), 'Guest edition');
  preach(grace, 'lakeside', sunday(15), 'Guest edition');
  const long = sermon('What the Lord Requires of Us When the Harvest Is Plentiful, the Workers Are Few and the Season Is Short', ['Micah 6:6-8', 'Matthew 9:35-38'], { series: 'Parables of the Kingdom' });
  preach(long, 'riverbend', sunday(1));
  const shepherd = sermon('The Shepherd Who Stays', ['Psalm 23', 'John 10:11'], { hasNotes: true });
  [2, 30, 54, 82, 106, 134, 158, 186, 210, 238, 262, 290, 314, 342].forEach((w, i) => preach(shepherd, 'riverbend', sunday(w), ['Original manuscript', 'Anniversary edition', 'Original manuscript', 'Short edition', ''][i % 5]));
  preach(shepherd, 'lakeside', sunday(20));
  const seeds = sermon('Seeds and Soil', ['Mark 4:1-20'], { series: 'Parables of the Kingdom' });
  preach(seeds, 'riverbend', '2026-11-01', 'Original manuscript', 'month'); preach(seeds, 'riverbend', '2019-01-01', '', 'year');
  const well = sermon('Mercy at the Well', ['John 4:1-26']);
  preach(well, 'riverbend', sunday(3), 'Original manuscript', 'needs_review'); preach(well, 'riverbend', sunday(60));
  const quiet = sermon('When the Room Goes Quiet', ['Habakkuk 3:17-19'], { series: 'Enough' });
  preach(quiet, 'riverbend', null, '', 'unknown');
  const graceTwo = sermon('Grace Enough for Today', ['Ephesians 2:8-10'], { series: 'By Grace' });
  preach(graceTwo, 'riverbend', sunday(35)); preach(graceTwo, 'riverbend', sunday(38), 'Evening edition');
  const wedding = sermon('Notes Toward a Wedding Homily', []);
  preach(wedding, 'riverbend', sunday(5), '');
  const oldWell = sermon('The Old Well, Retired', ['Genesis 26:18-25'], { archived: true });
  preach(oldWell, 'riverbend', sunday(54)); preach(oldWell, 'riverbend', sunday(120));
  const oldTwo = sermon('First Draft of Everything', ['Ecclesiastes 3:1-8'], { archived: true, hasNotes: true });
  preach(oldTwo, 'riverbend', sunday(4));
  const oldThree = sermon('A Sermon We Stopped Preaching', ['Jonah 4:1-11'], { archived: true });
  preach(oldThree, 'riverbend', sunday(260));

  // The bulk of the library: 205 more sermons at Riverbend Chapel.
  const titles = HAND.slice();
  for (let i = 0; titles.length < 205; i++) { const t = FIRST[i % FIRST.length] + ' ' + SECOND[(i * 7 + Math.floor(i / FIRST.length)) % SECOND.length]; if (!titles.includes(t)) titles.push(t); }
  titles.forEach(function (title) {
    const refs = [reference()]; if (rand() < 0.18) refs.push(reference());
    const s = sermon(title, refs, { series: pick(SERIES), hasNotes: rand() < 0.3 });
    const roll = rand(); const count = roll < 0.66 ? 1 : roll < 0.86 ? 2 : roll < 0.95 ? 3 : 4 + Math.floor(rand() * 2);
    const used = new Set();
    for (let i = 0; i < count; i++) { let w; do { w = 6 + Math.floor(rand() * 400); } while (used.has(w)); used.add(w); preach(s, 'riverbend', sunday(w), pick(VERSIONS)); }
  });

  // A small location, and sermons with no location or no preaching yet (the No location entry lists both).
  const small = sermon('Hope for the Second Half', ['Joel 2:25-27'], { hasNotes: true }); preach(small, 'lakeside', sunday(9));
  const loose = sermon('For God So Loved the Stranger', ['John 3:16-21']); preach(loose, null, sunday(42));
  sermon('An Outline Not Yet Preached', ['Nehemiah 8:1-12']);
  sermon('Untitled Advent Draft', []);

  window.MOCK = {
    workspace: 'Riverbend Church',
    locations: [
      { id: 'riverbend', name: 'Riverbend Chapel', place: 'Manila, Philippines', palette: 'linen', motif: 'rings' },
      { id: 'lakeside', name: 'Lakeside Hall', place: 'Brisbane, Australia', palette: 'night', motif: 'waves' },
      { id: 'harborview', name: 'Harborview Hall', place: 'Cebu, Philippines', palette: 'clay', motif: 'hills' },
      { id: 'longname', name: 'The Upper Room at Saint Bartholomew Community Fellowship Centre', place: 'Kota Kinabalu, Malaysia', palette: 'moss', motif: 'rays', mirror: 'lakeside' },
      { id: 'none', name: 'No location', place: 'Unassigned preaching history', palette: 'sage', motif: 'rings', fallback: true }
    ],
    sermons, events
  };
})();
