// Locations to complete (#/locations/complete): the action list for locations that have no country.
// Editors and above fill in a country (and optionally a city) inline; Save uses the ordinary location update,
// and the item leaves the list at once. Viewers never see the list or its badge.
import { h } from '../dom.js';
import { describeError } from '../api.js';
import { COMPLETE_HREF, LIBRARY_HREF, locationHref } from '../router.js';
import { COUNTRY_NAMES, COUNTRY_OPTIONS, countryInfo } from '../countries.js';
import { locationsToComplete } from '../locations-model.js';
import { plural } from '../format.js';
import { canEdit } from '../permissions.js';
import { lineIcon } from './covers.js';
import { deniedState, emptyState } from './states.js';

export const MAX_CITY = 120;

/** The Library's way in: always there for editors, with a count badge that is hidden at 0. */
export function completeLink(count) {
  return h('a', {
    class: 'btn btn-quiet btn-sm btn-touch complete-link', href: COMPLETE_HREF, 'data-action': 'locations-to-complete',
    'aria-label': count ? `Locations to complete, ${count}` : 'Locations to complete'
  },
  lineIcon('pin', 16),
  h('span', null, 'Locations to complete'),
  h('span', { class: 'filters-count complete-count', 'data-complete-count': '', 'aria-hidden': 'true', hidden: !count }, String(count)));
}

const summaryText = count => (count ? `${plural(count, 'location')} ${count === 1 ? 'needs' : 'need'} a country.` : 'Every location has a country.');

function completeItem(place, { save, saved }) {
  const key = place.id;
  const errorId = `complete-error-${key}`;
  const continentId = `complete-continent-${key}`;
  const countryId = `complete-country-${key}`;
  const cityId = `complete-city-${key}`;
  const country = h('select', {
    id: countryId, name: 'country', 'data-complete-country': '', 'aria-describedby': `${continentId} ${errorId}`,
    onchange: () => { sync(); clearError(); }
  },
  h('option', { value: '' }, 'Choose a country'),
  ...COUNTRY_OPTIONS.map(option => h('option', { value: option.name }, option.name)));
  const city = h('input', {
    id: cityId, name: 'city', type: 'text', maxlength: MAX_CITY, autocomplete: 'off', value: place.city || '',
    'data-complete-city': '', 'aria-describedby': errorId, oninput: clearError
  });
  // The continent is derived from the country, never typed: it is read out when the country changes.
  const continent = h('p', { class: 'complete-continent', id: continentId, 'data-complete-continent': '', role: 'status', 'aria-live': 'polite' });
  const error = h('p', { class: 'form-error', id: errorId, role: 'alert', hidden: true, 'data-complete-error': '' });
  const submit = h('button', { type: 'submit', class: 'btn btn-primary btn-touch', 'data-action': 'save-location-details', 'aria-label': `Save country for ${place.display_name}` }, 'Save');

  function sync() {
    const info = countryInfo(country.value);
    continent.textContent = info.continent ? `Continent: ${info.continent}` : 'Continent shows once you choose a country.';
  }
  function clearError() {
    error.setAttribute('hidden', '');
    error.textContent = '';
    country.removeAttribute('aria-invalid');
    city.removeAttribute('aria-invalid');
  }
  function fail(message, control) {
    clearError();
    error.textContent = message;
    error.removeAttribute('hidden');
    control?.setAttribute('aria-invalid', 'true');
    control?.focus();
  }

  const form = h('form', {
    class: 'complete-form', novalidate: true,
    onsubmit: async event => {
      event.preventDefault();
      if (form.getAttribute('aria-busy') === 'true') return;
      const chosen = country.value;
      const typedCity = city.value.replace(/\s+/g, ' ').trim();
      if (!COUNTRY_NAMES.has(chosen)) return fail('Choose a country from the list.', country);
      if (typedCity.length > MAX_CITY) return fail(`The city must be ${MAX_CITY} characters or fewer.`, city);
      clearError();
      form.setAttribute('aria-busy', 'true');
      submit.setAttribute('disabled', '');
      try {
        await save(place, { country: chosen, city: typedCity || null });
      } catch (failure) {
        form.removeAttribute('aria-busy');
        submit.removeAttribute('disabled');
        fail(describeError(failure));
        submit.focus(); // a disabled button drops focus; put it back beside the message
        return;
      }
      saved(place, chosen);
    }
  },
  h('div', { class: 'complete-fields' },
    h('div', { class: 'field' }, h('label', { for: countryId }, 'Country'), country),
    h('div', { class: 'field' }, h('label', { for: cityId }, 'City (optional)'), city)),
  continent, error, submit);
  sync();

  return h('li', { class: 'complete-item', 'data-complete-item': key },
    h('div', { class: 'complete-item-head' },
      h('a', { class: 'complete-name row-title-link', href: locationHref(place.id) }, place.display_name),
      h('span', { class: 'complete-sermons muted' }, plural(place.sermon_count || 0, 'sermon'))),
    form);
}

/**
 * ctx.save(place, { country, city }) writes the update and resolves once it is stored. The list is taken from
 * state.places when the page is built, and each saved item is dropped from the page itself, so the focus and the
 * announcement survive; the app has already put the new country into state.places by the time save resolves.
 */
export function locationsCompletePage(ctx) {
  const { state } = ctx;
  if (!canEdit(state.role)) {
    return deniedState({
      title: 'Only editors can complete locations',
      body: 'Ask an owner or admin for editor access. You can still browse every location in the library.',
      actions: [h('a', { class: 'btn btn-primary', href: LIBRARY_HREF }, 'Back to the library')]
    });
  }

  const summary = h('p', { class: 'page-summary', id: 'complete-summary' });
  const list = h('ul', { class: 'complete-list', 'aria-label': 'Locations to complete' });
  const results = h('div', { class: 'results', id: 'complete-results' });
  const items = locationsToComplete(state.places).map(place => ({ place, node: null }));

  const title = h('h1', { class: 'page-title', id: 'page-title', tabindex: '-1' }, 'Locations to complete');
  const back = h('a', { class: 'btn btn-quiet', href: LIBRARY_HREF }, 'Back to the library');

  function draw() {
    summary.textContent = summaryText(items.length);
    if (!items.length) {
      results.replaceChildren(emptyState({
        title: 'Every location has a country',
        body: 'There is nothing left to complete. A location added without a country will show up here.',
        actions: [h('a', { class: 'btn btn-primary btn-touch', href: LIBRARY_HREF }, 'Back to the library')]
      }));
      return;
    }
    list.replaceChildren(...items.map(entry => entry.node));
    results.replaceChildren(list);
  }

  function saved(place, country) {
    const index = items.findIndex(entry => entry.place.id === place.id);
    if (index < 0) return;
    items.splice(index, 1);
    draw();
    const remaining = summaryText(items.length);
    ctx.announce?.(`${place.display_name} saved in ${country}. ${remaining}`);
    // Focus moves to the next item (or the one before it), so a keyboard user keeps working down the list.
    const next = items[index] || items[index - 1];
    (next ? next.node.querySelector('[data-complete-country]') : title).focus();
  }

  for (const entry of items) entry.node = completeItem(entry.place, { save: ctx.save, saved });
  draw();

  return h('div', { class: 'locations-complete browse-page', 'data-view': 'locations-complete' },
    h('header', { class: 'page-head' },
      h('div', { class: 'page-head-left' },
        h('span', { class: 'heading-icon', 'aria-hidden': 'true' }, lineIcon('pin', 24)),
        h('div', { class: 'page-head-copy' }, title, summary)),
      h('div', { class: 'page-head-actions' }, back)),
    results);
}
