import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { AREA_ID_RE } from './validate.js';

const DEFAULT_DATA_ROOT = fileURLToPath(new URL('../../data/', import.meta.url));
const MAX_HISTORY_DEKADS = 6;
const VALUE_KEYS = [
  'status', 'et_mm', 'rain_mm', 'deficit_mm', 'pct',
  'crop_ha', 'wheat_ha', 'maize_ha', 'irrigated_ha', 'uc_count'
];

export class AreaNotFoundError extends Error {
  constructor() {
    super('The requested Atlas area is not available.');
    this.name = 'AreaNotFoundError';
    this.code = 'area_not_found';
  }
}

export class DataUnavailableError extends Error {
  constructor() {
    super('Atlas data is temporarily unavailable.');
    this.name = 'DataUnavailableError';
    this.code = 'data_unavailable';
  }
}

function readJson(path, optional = false) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (optional && error.code === 'ENOENT') return null;
    throw new DataUnavailableError();
  }
}

function areaParts(areaId) {
  if (typeof areaId !== 'string' || !AREA_ID_RE.test(areaId.toUpperCase())) throw new AreaNotFoundError();
  const parts = areaId.toUpperCase().split('.');
  if (parts.length !== 3 && parts.length !== 4) throw new AreaNotFoundError();
  return parts;
}

function present(value) {
  return value === undefined ? null : value;
}

function preferredName(properties, language, englishKey) {
  const localized = properties[`name_${language}`];
  if (typeof localized === 'string' && localized.trim()) return localized;
  const english = properties[englishKey] || properties.name_en;
  return typeof english === 'string' && english.trim() ? english : null;
}

function sourceList(meta) {
  const sources = [];
  for (const [key, source] of Object.entries(meta.sources || {})) {
    if (!source || typeof source !== 'object') continue;
    sources.push({
      key,
      name: source.name || key,
      dataset: source.dataset || null,
      status: source.status || null,
      licence: source.licence || null,
      note: source.note || null
    });
  }
  return sources;
}

function limitationList(meta) {
  const limitations = [
    'Administrative-area information only; not farm-level measurement.',
    'Level-3 units are tehsils, not union councils.',
    'A water-balance gap is an area-level signal; it is not confirmed crop stress.',
    'No forecasts, yield predictions or farm-level accuracy are available.'
  ];
  if (meta.status_basis) limitations.push(`Status labels are based on ${meta.status_basis}, not every crop or farm.`);
  if (meta.et_method) limitations.push('Water demand is FAO-56 reference ET from NASA POWER, not measured actual crop evapotranspiration.');
  if (meta.baseline?.notable_note) limitations.push(meta.baseline.notable_note);
  if (meta.unit_note && !limitations.includes(meta.unit_note)) limitations.push(meta.unit_note);
  return limitations;
}

function normalizeDekads(dekads) {
  if (!Array.isArray(dekads)) return null;
  return dekads.map((dekad) => ({
    start: present(dekad.start),
    end: present(dekad.end),
    et_mm: present(dekad.et_mm),
    rain_mm: present(dekad.rain_mm),
    deficit_mm: present(dekad.deficit_mm),
    status: present(dekad.status),
    pct: present(dekad.pct),
    normal_mm: present(dekad.normal_mm),
    baseline_years: present(dekad.baseline_years)
  })).slice(-MAX_HISTORY_DEKADS);
}

export async function buildGroundingContext({
  dataRoot = DEFAULT_DATA_ROOT,
  areaId = null,
  language = 'en'
} = {}) {
  const lang = ['en', 'ur', 'ps'].includes(language) ? language : 'en';
  const meta = readJson(join(dataRoot, 'meta.json'));
  const districts = readJson(join(dataRoot, 'districts.geojson'));
  const period = meta.latest_dekad || meta.dekads?.at(-1) || null;
  const common = {
    generatedAt: meta.generated_at || districts.generated_at || null,
    datasetVersion: meta.contract_version || null,
    period,
    units: meta.thresholds?.unit || 'mm per dekad',
    statusBasis: meta.status_basis || null,
    etMethod: meta.et_method || null,
    deficitDefinition: meta.thresholds?.rule || null,
    baselineNote: meta.baseline?.notable_note || null,
    sources: sourceList(meta),
    limitations: limitationList(meta),
    counts: meta.counts || null,
    dataStatus: 'available',
    missingFields: []
  };

  if (!areaId) {
    return {
      area: null,
      grounding: {
        ...common,
        values: { districtStatus: meta.counts?.district_status || null, units: common.units },
        history: null,
        seriesGeneratedAt: null,
        geographicResolution: `province-wide administrative summary (${meta.counts?.districts || 31} districts); not farm-level`
      }
    };
  }

  const parts = areaParts(areaId);
  const districtFeature = districts.features?.find(
    (feature) => feature.properties?.district_id === parts.slice(0, 3).join('.')
  );
  if (!districtFeature) throw new AreaNotFoundError();

  let level = 'district';
  let properties = districtFeature.properties;
  let englishKey = 'name_en';
  let parentDistrictId = null;
  let resolution = `district administrative area (${meta.counts?.districts || 31} districts); not farm-level`;

  if (parts.length === 4) {
    level = 'tehsil';
    parentDistrictId = parts.slice(0, 3).join('.');
    const tehsilCollection = readJson(join(dataRoot, 'ucs', `${parentDistrictId}.geojson`), true);
    const tehsilFeature = tehsilCollection?.features?.find(
      (feature) => feature.properties?.uc_id === areaId.toUpperCase()
    );
    if (!tehsilFeature) throw new AreaNotFoundError();
    properties = tehsilFeature.properties;
    englishKey = 'uc_name_en';
    resolution = `tehsil-level administrative area (${meta.counts?.level3_units || 122} level-3 units); not union councils, not farm-level`;
  }

  const area = {
    id: areaId.toUpperCase(),
    level,
    name: {
      en: properties[englishKey] || properties.name_en || null,
      ur: properties.name_ur || (level === 'tehsil' ? districtFeature.properties.name_ur : null) || null,
      ps: properties.name_ps || (level === 'tehsil' ? districtFeature.properties.name_ps : null) || null
    },
    preferredName: preferredName(properties, lang, englishKey) || properties.name_en || null,
    parentDistrictId
  };

  const series = readJson(join(dataRoot, 'series', `${area.id}.json`), true);
  const history = series?.dekads ? normalizeDekads(series.dekads) : null;
  const values = { units: common.units };
  const missingFields = [];
  for (const key of VALUE_KEYS) {
    values[key] = present(properties[key]);
    if (values[key] === null) missingFields.push(key);
  }
  if (!history) missingFields.push('history');

  const latest = history?.at(-1) || null;
  let dataStatus = 'available';
  if (!history) dataStatus = 'missing';
  else if (properties.status === 'nodata') dataStatus = 'no-data';
  else if (history.some((dekad) => dekad.et_mm === null || dekad.rain_mm === null || dekad.deficit_mm === null || dekad.status === null)) {
    dataStatus = 'partial';
  } else if (missingFields.some((field) => field !== 'history')) dataStatus = 'partial';

  const sources = [...common.sources];
  const seen = new Set(sources.map((source) => source.name));
  for (const [key, name] of Object.entries(series?.sources || {})) {
    if (typeof name === 'string' && name.trim() && !seen.has(name)) {
      seen.add(name);
      sources.push({ key: `series.${key}`, name, dataset: null, status: null, licence: null, note: null });
    }
  }

  return {
    area,
    grounding: {
      ...common,
      dataStatus,
      missingFields,
      values,
      history,
      sources,
      seriesGeneratedAt: series?.generated_at || null,
      geographicResolution: resolution
    }
  };
}
