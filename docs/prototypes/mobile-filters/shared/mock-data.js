/* Synthetic Library data at James scale: 50 locations across Asia and Oceania.
   Names, counts and dates are invented for layout review. */
(function (global) {
  'use strict';

  var COUNTRIES = {
    Philippines: 'Asia',
    Singapore: 'Asia',
    Thailand: 'Asia',
    Australia: 'Oceania',
    'New Zealand': 'Oceania'
  };

  // Palette index 0-5 picks the cover colours; the motif follows from it.
  var PALETTES = [
    ['#476b51', '#9dbb9f'],
    ['#335a3e', '#7fa285'],
    ['#5f7d6a', '#cfdccf'],
    ['#26392c', '#5a7f63'],
    ['#7a8d7c', '#dce5db'],
    ['#3f6150', '#b7cdb4']
  ];
  var MOTIFS = ['arc', 'stripes', 'dots', 'rings'];

  // name, city, country, sermons, archived sermons, preachings, archived preachings, last preached (YYYY-MM), palette
  var ROWS = [
    ['Harbour Street Hall', 'Manila', 'Philippines', 38, 3, 146, 9, '2026-11', 0],
    ['Bayview Chapel', 'Manila', 'Philippines', 27, 1, 88, 2, '2026-10', 2],
    ['Old Market Hall', 'Manila', 'Philippines', 19, 0, 61, 0, '2026-09', 4],
    ['Riverbend Gathering', 'Manila', 'Philippines', 12, 2, 33, 4, '2026-11', 1],
    ['Eastgate Campus', 'Quezon City', 'Philippines', 31, 2, 110, 6, '2026-11', 3],
    ['North Ridge Hall', 'Quezon City', 'Philippines', 22, 1, 70, 3, '2026-08', 5],
    ['Cathedral Annex', 'Quezon City', 'Philippines', 8, 0, 14, 0, '2026-06', 0],
    ['Cebu Sanctuary', 'Cebu', 'Philippines', 44, 4, 152, 12, '2026-11', 2],
    ['Mactan Shore Hall', 'Cebu', 'Philippines', 24, 0, 79, 0, '2026-10', 1],
    ['Colon Street Room', 'Cebu', 'Philippines', 9, 1, 21, 1, '2026-05', 4],
    ['Talisay Field', 'Cebu', 'Philippines', 15, 0, 40, 0, '2026-07', 3],
    ['Davao Gulf Hall', 'Davao', 'Philippines', 29, 2, 97, 5, '2026-11', 5],
    ['Samal Chapel', 'Davao', 'Philippines', 11, 0, 26, 0, '2026-04', 0],
    ['Matina Room', 'Davao', 'Philippines', 6, 0, 9, 0, '2026-03', 2],
    ['Iloilo Riverside', 'Iloilo', 'Philippines', 18, 1, 54, 2, '2026-09', 1],
    ['Jaro Chapel', 'Iloilo', 'Philippines', 7, 0, 12, 0, '2026-02', 3],
    ['Baguio Pine Hall', 'Baguio', 'Philippines', 13, 0, 30, 0, '2026-08', 4],
    ['Session Road Room', 'Baguio', 'Philippines', 4, 0, 6, 0, '2025-12', 5],
    ['Bacolod Sugar Hall', 'Bacolod', 'Philippines', 16, 1, 45, 3, '2026-10', 0],
    ['Silay Gathering', 'Bacolod', 'Philippines', 5, 0, 8, 0, '2026-01', 2],

    ['Marina Bay Hall', 'Singapore', 'Singapore', 33, 2, 104, 7, '2026-11', 1],
    ['Woodlands Hall', 'Singapore', 'Singapore', 21, 0, 62, 0, '2026-10', 3],
    ['Tampines Room', 'Singapore', 'Singapore', 14, 1, 38, 2, '2026-09', 4],
    ['Jurong East Chapel', 'Singapore', 'Singapore', 10, 0, 24, 0, '2026-06', 5],
    ['Bishan Gathering', 'Singapore', 'Singapore', 3, 0, 4, 0, '2025-11', 0],

    ['Riverside Hall', 'Bangkok', 'Thailand', 17, 0, 50, 0, '2026-08', 2],
    ['Sukhumvit Room', 'Bangkok', 'Thailand', 9, 1, 19, 1, '2026-07', 0],
    ['Silom Chapel', 'Bangkok', 'Thailand', 6, 0, 11, 0, '2026-05', 1],
    ['Nimman Hall', 'Chiang Mai', 'Thailand', 12, 0, 31, 0, '2026-09', 3],
    ['Old City Gathering', 'Chiang Mai', 'Thailand', 4, 0, 7, 0, '2026-02', 4],
    ['Patong Hall', 'Phuket', 'Thailand', 8, 0, 16, 0, '2026-04', 5],

    ['Melbourne Central Hall', 'Melbourne', 'Australia', 41, 3, 133, 8, '2026-11', 2],
    ['Docklands Room', 'Melbourne', 'Australia', 23, 1, 72, 2, '2026-10', 1],
    ['Box Hill Chapel', 'Melbourne', 'Australia', 16, 0, 39, 0, '2026-09', 3],
    ['Sydney Harbour Hall', 'Sydney', 'Australia', 36, 2, 118, 6, '2026-11', 0],
    ['Parramatta Gathering', 'Sydney', 'Australia', 26, 0, 81, 0, '2026-10', 4],
    ['Chatswood Room', 'Sydney', 'Australia', 11, 1, 22, 1, '2026-06', 5],
    ['Brisbane River Hall', 'Brisbane', 'Australia', 19, 0, 57, 0, '2026-08', 1],
    ['Fortitude Valley Chapel', 'Brisbane', 'Australia', 9, 0, 17, 0, '2026-03', 2],
    ['Perth Hills Hall', 'Perth', 'Australia', 14, 0, 35, 0, '2026-07', 3],
    ['Northbridge Room', 'Perth', 'Australia', 5, 0, 8, 0, '2026-01', 4],
    ['Adelaide Hall', 'Adelaide', 'Australia', 7, 0, 13, 0, '2025-12', 0],
    ['Hobart Waterfront', 'Hobart', 'Australia', 2, 0, 3, 0, '2025-09', 5],

    ['Auckland Central Hall', 'Auckland', 'New Zealand', 28, 1, 89, 3, '2026-11', 3],
    ['Manukau Chapel', 'Auckland', 'New Zealand', 13, 0, 29, 0, '2026-10', 5],
    ['Albany Room', 'Auckland', 'New Zealand', 6, 0, 10, 0, '2026-04', 0],
    ['Wellington Harbour Hall', 'Wellington', 'New Zealand', 20, 0, 60, 1, '2026-09', 2],
    ['Lower Hutt Gathering', 'Wellington', 'New Zealand', 8, 0, 15, 0, '2026-05', 4],
    ['Christchurch Square Hall', 'Christchurch', 'New Zealand', 17, 2, 49, 4, '2026-08', 1],
    ['Riccarton Room', 'Christchurch', 'New Zealand', 3, 0, 5, 0, '2025-10', 3]
  ];

  global.MOCK_LOCATIONS = ROWS.map(function (row) {
    var palette = PALETTES[row[8]];
    return {
      name: row[0],
      city: row[1],
      country: row[2],
      continent: COUNTRIES[row[2]],
      sermons: row[3],
      archivedSermons: row[4],
      preachings: row[5],
      archivedPreachings: row[6],
      last: row[7],
      c1: palette[0],
      c2: palette[1],
      motif: MOTIFS[row[8] % MOTIFS.length]
    };
  });
})(window);
