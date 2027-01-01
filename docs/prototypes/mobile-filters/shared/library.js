/* Shared behaviour for the mobile Library-control prototypes.
   One state object drives every variant: view, query, continent, country, city, sort, archived.
   Data functions are pure; render() writes the list. No storage, no network. */
(function (global) {
  'use strict';

  var SORTS = [
    { id: 'unique', label: 'Most unique sermons' },
    { id: 'recent', label: 'Recently preached' },
    { id: 'name', label: 'Location A–Z' },
    { id: 'preachings', label: 'Most preachings' }
  ];
  var LEVELS = ['continent', 'country', 'city'];
  // A place level is narrowed by the picks above it.
  var ABOVE = { continent: [], country: ['continent'], city: ['continent', 'country'] };
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var COMPARE = {
    unique: function (a, b) { return b.shownSermons - a.shownSermons || a.name.localeCompare(b.name); },
    recent: function (a, b) { return b.last.localeCompare(a.last) || a.name.localeCompare(b.name); },
    name: function (a, b) { return a.name.localeCompare(b.name); },
    preachings: function (a, b) { return b.shownPreachings - a.shownPreachings || a.name.localeCompare(b.name); }
  };

  function esc(value) {
    return String(value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function plural(n, word) {
    return n + ' ' + word + (n === 1 ? '' : 's');
  }

  function monthLabel(ym) {
    var parts = ym.split('-');
    return MONTHS[Number(parts[1]) - 1] + ' ' + parts[0];
  }

  function create(overrides) {
    return Object.assign({
      view: 'covers', query: '', continent: '', country: '', city: '', sort: 'unique', archived: false
    }, overrides || {});
  }

  // Values of one place level that fit the picks above it, sorted.
  function places(state, level) {
    var seen = {};
    global.MOCK_LOCATIONS.forEach(function (loc) {
      var fits = ABOVE[level].every(function (key) { return !state[key] || loc[key] === state[key]; });
      if (fits) seen[loc[level]] = true;
    });
    return Object.keys(seen).sort(function (a, b) { return a.localeCompare(b); });
  }

  // Drop any pick that no longer fits the picks above it.
  function normalise(state) {
    LEVELS.forEach(function (level) {
      if (state[level] && places(state, level).indexOf(state[level]) === -1) state[level] = '';
    });
    return state;
  }

  function visible(state) {
    var q = state.query.trim().toLowerCase();
    return global.MOCK_LOCATIONS.filter(function (loc) {
      var placeOk = LEVELS.every(function (level) { return !state[level] || loc[level] === state[level]; });
      return placeOk && (!q || (loc.name + ' ' + loc.city + ' ' + loc.country).toLowerCase().indexOf(q) !== -1);
    }).map(function (loc) {
      return Object.assign({}, loc, {
        shownSermons: loc.sermons + (state.archived ? loc.archivedSermons : 0),
        shownPreachings: loc.preachings + (state.archived ? loc.archivedPreachings : 0)
      });
    }).sort(COMPARE[state.sort]);
  }

  // Place picks plus Include archived: the number behind a "Filters N" badge or a Clear button.
  function activeCount(state) {
    return LEVELS.filter(function (level) { return !!state[level]; }).length + (state.archived ? 1 : 0);
  }

  function placeSummary(state) {
    var picks = LEVELS.map(function (level) { return state[level]; }).filter(Boolean);
    return picks.length ? picks.join(' · ') : 'All places';
  }

  function sortLabel(state) {
    return SORTS.find(function (s) { return s.id === state.sort; }).label;
  }

  function resultText(state, count) {
    return plural(count, 'location') + ' · ' + sortLabel(state) + (state.archived ? ' · archived included' : '');
  }

  function coverItem(loc) {
    return '<li><a class="card" href="#" style="--c1:' + loc.c1 + ';--c2:' + loc.c2 + '">' +
      '<span class="cover" data-motif="' + loc.motif + '" aria-hidden="true"></span>' +
      '<span class="card-body">' +
      '<span class="name">' + esc(loc.name) + '</span>' +
      '<span class="meta">' + esc(loc.city + ', ' + loc.country) + '</span>' +
      '<span class="stats"><span>' + plural(loc.shownSermons, 'sermon') + '</span><span>' + plural(loc.shownPreachings, 'preaching') + '</span></span>' +
      '<span class="last">Last ' + monthLabel(loc.last) + '</span>' +
      '</span></a></li>';
  }

  function rowItem(loc) {
    return '<li><a class="row" href="#" style="--c1:' + loc.c1 + ';--c2:' + loc.c2 + '">' +
      '<span class="thumb" aria-hidden="true"></span>' +
      '<span class="row-text"><span class="name">' + esc(loc.name) + '</span>' +
      '<span class="meta">' + esc(loc.city + ', ' + loc.country) + '</span></span>' +
      '<span class="counts"><span>' + plural(loc.shownSermons, 'sermon') + '</span><span>' + monthLabel(loc.last) + '</span></span>' +
      '</a></li>';
  }

  function tableRow(loc) {
    return '<tr><th scope="row"><span class="name">' + esc(loc.name) + '</span>' +
      '<span class="meta">' + esc(loc.city + ', ' + loc.country) + '</span></th>' +
      '<td data-label="Sermons">' + loc.shownSermons + '</td>' +
      '<td data-label="Preachings">' + loc.shownPreachings + '</td>' +
      '<td data-label="Last">' + monthLabel(loc.last) + '</td></tr>';
  }

  var TABLE_HEAD = '<thead class="sr-only"><tr><th scope="col">Location</th><th scope="col">Sermons</th>' +
    '<th scope="col">Preachings</th><th scope="col">Last preached</th></tr></thead>';

  // Writes the list for the state and returns how many locations it shows.
  function render(root, state) {
    var items = visible(state);
    root.className = 'list view-' + state.view;
    if (!items.length) {
      root.innerHTML = '<p class="empty">No locations match these filters.</p>';
    } else if (state.view === 'table') {
      root.innerHTML = '<table>' + TABLE_HEAD + '<tbody>' + items.map(tableRow).join('') + '</tbody></table>';
    } else {
      root.innerHTML = '<ul>' + items.map(state.view === 'rows' ? rowItem : coverItem).join('') + '</ul>';
    }
    return items.length;
  }

  // Rebuilds a select's options only when its list changes, so an open picker or focus survives a repaint.
  function setOptions(select, values, placeholder, picked) {
    var key = values.join('|');
    if (select.dataset.key !== key) {
      select.dataset.key = key;
      select.innerHTML = '<option value="">' + esc(placeholder) + '</option>' + values.map(function (v) {
        return '<option value="' + esc(v) + '">' + esc(v) + '</option>';
      }).join('');
    }
    select.value = picked;
    select.classList.toggle('picked', !!picked);
  }

  global.Library = {
    SORTS: SORTS,
    LEVELS: LEVELS,
    create: create,
    places: places,
    normalise: normalise,
    visible: visible,
    activeCount: activeCount,
    placeSummary: placeSummary,
    resultText: resultText,
    render: render,
    setOptions: setOptions,
    esc: esc
  };
})(window);
