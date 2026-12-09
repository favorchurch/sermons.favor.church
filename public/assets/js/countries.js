// Country to continent, for the Library location filters. Locations store only a free-text
// country, so the continent is derived here. A country not listed (a typo, a territory, a language
// other than English) has no continent and is filtered under "Unknown".
import { foldText } from './text.js';

export const CONTINENTS = ['Africa', 'Asia', 'Europe', 'North America', 'Oceania', 'South America'];

// Conventional single assignment for transcontinental countries: Russia and Cyprus in Europe;
// Turkey, Georgia, Armenia, Azerbaijan and Kazakhstan in Asia. Central America and the Caribbean
// belong to North America.
const COUNTRIES_BY_CONTINENT = {
  "Africa": "Algeria,Angola,Benin,Botswana,Burkina Faso,Burundi,Cabo Verde,Cameroon,Central African Republic,Chad,Comoros,Congo,Democratic Republic of the Congo,Cote d'Ivoire,Djibouti,Egypt,Equatorial Guinea,Eritrea,Eswatini,Ethiopia,Gabon,Gambia,Ghana,Guinea,Guinea-Bissau,Kenya,Lesotho,Liberia,Libya,Madagascar,Malawi,Mali,Mauritania,Mauritius,Morocco,Mozambique,Namibia,Niger,Nigeria,Rwanda,Sao Tome and Principe,Senegal,Seychelles,Sierra Leone,Somalia,South Africa,South Sudan,Sudan,Tanzania,Togo,Tunisia,Uganda,Zambia,Zimbabwe",
  "Asia": "Afghanistan,Armenia,Azerbaijan,Bahrain,Bangladesh,Bhutan,Brunei,Cambodia,China,Georgia,Hong Kong,India,Indonesia,Iran,Iraq,Israel,Japan,Jordan,Kazakhstan,Kuwait,Kyrgyzstan,Laos,Lebanon,Macau,Malaysia,Maldives,Mongolia,Myanmar,Nepal,North Korea,Oman,Pakistan,Palestine,Philippines,Qatar,Saudi Arabia,Singapore,South Korea,Sri Lanka,Syria,Taiwan,Tajikistan,Thailand,Timor-Leste,Turkey,Turkmenistan,United Arab Emirates,Uzbekistan,Vietnam,Yemen",
  "Europe": "Albania,Andorra,Austria,Belarus,Belgium,Bosnia and Herzegovina,Bulgaria,Croatia,Cyprus,Czechia,Denmark,Estonia,Finland,France,Germany,Greece,Hungary,Iceland,Ireland,Italy,Kosovo,Latvia,Liechtenstein,Lithuania,Luxembourg,Malta,Moldova,Monaco,Montenegro,Netherlands,North Macedonia,Norway,Poland,Portugal,Romania,Russia,San Marino,Serbia,Slovakia,Slovenia,Spain,Sweden,Switzerland,Ukraine,United Kingdom,Vatican City",
  "North America": "Antigua and Barbuda,Bahamas,Barbados,Belize,Canada,Costa Rica,Cuba,Dominica,Dominican Republic,El Salvador,Grenada,Guatemala,Haiti,Honduras,Jamaica,Mexico,Nicaragua,Panama,Puerto Rico,Saint Kitts and Nevis,Saint Lucia,Saint Vincent and the Grenadines,Trinidad and Tobago,United States",
  "South America": "Argentina,Bolivia,Brazil,Chile,Colombia,Ecuador,Guyana,Paraguay,Peru,Suriname,Uruguay,Venezuela",
  "Oceania": "Australia,Fiji,Guam,Kiribati,Marshall Islands,Micronesia,Nauru,New Caledonia,New Zealand,Palau,Papua New Guinea,Samoa,Solomon Islands,Tonga,Tuvalu,Vanuatu"
};

// Common alternative spellings, abbreviations and two-letter codes.
const ALIASES = {
  "USA": "United States",
  "US": "United States",
  "U.S.": "United States",
  "U.S.A.": "United States",
  "United States of America": "United States",
  "America": "United States",
  "UK": "United Kingdom",
  "U.K.": "United Kingdom",
  "Great Britain": "United Kingdom",
  "England": "United Kingdom",
  "Scotland": "United Kingdom",
  "Wales": "United Kingdom",
  "Northern Ireland": "United Kingdom",
  "PH": "Philippines",
  "PHL": "Philippines",
  "The Philippines": "Philippines",
  "Republic of the Philippines": "Philippines",
  "Korea": "South Korea",
  "Republic of Korea": "South Korea",
  "Korea, South": "South Korea",
  "UAE": "United Arab Emirates",
  "Czech Republic": "Czechia",
  "Burma": "Myanmar",
  "Ivory Coast": "Cote d'Ivoire",
  "Cape Verde": "Cabo Verde",
  "Swaziland": "Eswatini",
  "East Timor": "Timor-Leste",
  "Republic of the Congo": "Congo",
  "DR Congo": "Democratic Republic of the Congo",
  "DRC": "Democratic Republic of the Congo",
  "Holland": "Netherlands",
  "Russian Federation": "Russia",
  "Turkiye": "Turkey",
  "Vatican": "Vatican City",
  "Macedonia": "North Macedonia",
  "Viet Nam": "Vietnam",
  "PRC": "China",
  "People's Republic of China": "China",
  "Hongkong": "Hong Kong",
  "Palestinian Territories": "Palestine",
  "CA": "Canada",
  "AU": "Australia",
  "NZ": "New Zealand",
  "SG": "Singapore",
  "JP": "Japan",
  "KR": "South Korea",
  "IN": "India",
  "HK": "Hong Kong",
  "MY": "Malaysia",
  "TH": "Thailand",
  "ID": "Indonesia",
  "DE": "Germany",
  "FR": "France",
  "IT": "Italy",
  "ES": "Spain",
  "MX": "Mexico",
  "BR": "Brazil",
  "ZA": "South Africa",
  "NG": "Nigeria",
  "KE": "Kenya",
  "AE": "United Arab Emirates",
  "SA": "Saudi Arabia",
  "QA": "Qatar"
};

const COUNTRY_BY_KEY = new Map();
for (const [continent, list] of Object.entries(COUNTRIES_BY_CONTINENT)) {
  for (const name of list.split(',')) COUNTRY_BY_KEY.set(foldCountry(name), { name, continent });
}
for (const [alias, name] of Object.entries(ALIASES)) {
  COUNTRY_BY_KEY.set(foldCountry(alias), COUNTRY_BY_KEY.get(foldCountry(name)));
}

function foldCountry(value) {
  return foldText(value).replace(/\./g, '').replace(/^the\s+/, '');
}

/**
 * A country as typed, resolved to its standard name and continent ("PH" and "the Philippines" are
 * both Philippines, Asia). An unrecognised country keeps its trimmed text and has a null continent.
 */
export function countryInfo(country) {
  const text = String(country ?? '').replace(/\s+/g, ' ').trim();
  if (!text) return { name: '', continent: null };
  return COUNTRY_BY_KEY.get(foldCountry(text)) ?? { name: text, continent: null };
}

/** Every recognised country with its continent, A to Z: the options of the Locations to complete country select. */
export const COUNTRY_OPTIONS = Object.freeze(
  Object.entries(COUNTRIES_BY_CONTINENT)
    .flatMap(([continent, list]) => list.split(',').map(name => Object.freeze({ name, continent })))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }))
);
export const COUNTRY_NAMES = new Set(COUNTRY_OPTIONS.map(option => option.name));

/** The continent of a country name, or null when the country is empty or not recognised. */
export function continentOf(country) {
  return countryInfo(country).continent;
}
