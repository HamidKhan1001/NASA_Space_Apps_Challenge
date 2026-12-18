import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildGroundingContext, AreaNotFoundError } from '../../api/ai/grounding.js';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));
const metaFixture = {
  generated_at: '2026-12-14T18:05:29Z',
  contract_version: '0.2',
  latest_dekad: { start: '2026-12-01', end: '2026-12-10' },
  dekads: [{ start: '2026-12-01', end: '2026-12-10' }],
  counts: { districts: 1, level3_units: 1, district_status: { green: 1, amber: 0, red: 0, nodata: 0 } },
  sources: {
    water_demand: { name: 'NASA POWER reference ET', dataset: 'POWER daily', status: 'live', licence: 'Public domain' },
    rain: { name: 'NASA POWER rainfall', dataset: 'PRECTOTCORR', status: 'live', licence: 'Public domain' },
    boundaries: { name: 'geoBoundaries', dataset: 'ADM2/ADM3', status: 'live', licence: 'CC BY 4.0' }
  },
  baseline: { notable_note: 'Baseline context only; not a classification.', min_years: 20 },
  unit_note: 'Level-3 units are tehsils, not union councils.',
  thresholds: { nodata: { label_en: 'No irrigated winter cereals, or a source was missing' } }
};
const districtProperties = {
  district_id: 'PK.KP.TST',
  name_en: 'Test District',
  name_ur: 'ٹیسٹ ضلع',
  name_ps: 'ټیسټ ولسوالۍ',
  uc_count: 1,
  status: 'green',
  deficit_mm: 2.1,
  et_mm: 13.7,
  rain_mm: 11.6,
  crop_ha: 100,
  wheat_ha: 20,
  maize_ha: 0,
  irrigated_ha: 0,
  centroid: [71, 34]
};
const latestDekad = {
  start: '2026-12-01',
  end: '2026-12-10',
  et_mm: 13.7,
  rain_mm: 11.6,
  deficit_mm: 2.1,
  status: 'green',
  pct: 16,
  normal_mm: 18.1,
  baseline_years: 25
};
const seriesFixture = {
  district_id: 'PK.KP.TST',
  name_en: 'Test District',
  dekads: [latestDekad],
  hectares: { crop_ha: 100, wheat_ha: 20, maize_ha: 0, irrigated_ha: 0 },
  sources: { water_demand: 'NASA POWER reference ET', rain: 'NASA POWER rainfall' },
  generated_at: metaFixture.generated_at
};

function fixture(opts = {}) {
  const root = mkdtempSync(join(tmpdir(), 'kp-ai-grounding-'));
  const write = (rel, value) => {
    const path = join(root, rel);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, JSON.stringify(value));
  };
  write('meta.json', metaFixture);
  write('districts.geojson', {
    type: 'FeatureCollection',
    generated_at: metaFixture.generated_at,
    features: [{ type: 'Feature', properties: { ...districtProperties, ...(opts.properties || {}) } }]
  });
  write('ucs/PK.KP.TST.geojson', {
    type: 'FeatureCollection',
    generated_at: metaFixture.generated_at,
    district_id: 'PK.KP.TST',
    features: [{
      type: 'Feature',
      properties: {
        uc_id: 'PK.KP.TST.ONE',
        uc_name_en: 'Test Tehsil',
        district_id: 'PK.KP.TST',
        name_en: 'Test District',
        status: opts.ucStatus || 'green',
        deficit_mm: opts.ucDeficit ?? 2.1,
        et_mm: 13.7,
        rain_mm: 11.6
      }
    }]
  });
  if (opts.noSeries !== true) {
    const dekads = opts.dekads || [latestDekad];
    write('series/PK.KP.TST.json', { ...seriesFixture, dekads });
    write('series/PK.KP.TST.ONE.json', { ...seriesFixture, district_id: 'PK.KP.TST', uc_id: 'PK.KP.TST.ONE', name_en: 'Test Tehsil', dekads });
  }
  return root;
}

test('province grounding uses only real metadata and states area-level limits', async () => {
  const root = fixture();
  const context = await buildGroundingContext({ dataRoot: root, language: 'en' });
  assert.equal(context.area, null);
  assert.equal(context.grounding.generatedAt, metaFixture.generated_at);
  assert.deepEqual(context.grounding.period, metaFixture.latest_dekad);
  assert.equal(context.grounding.datasetVersion, '0.2');
  assert.equal(context.grounding.dataStatus, 'available');
  assert.ok(context.grounding.sources.length >= 3);
  assert.ok(context.grounding.limitations.some((x) => x.includes('not farm-level')));
  assert.ok(context.grounding.limitations.some((x) => x.includes('not union councils')));
  rmSync(root, { recursive: true, force: true });
});

test('district grounding includes names, values, units, period, source and history', async () => {
  const root = fixture();
  const context = await buildGroundingContext({ dataRoot: root, areaId: 'PK.KP.TST', language: 'ur' });
  assert.equal(context.area.id, 'PK.KP.TST');
  assert.equal(context.area.level, 'district');
  assert.equal(context.area.name.en, 'Test District');
  assert.equal(context.area.name.ur, 'ٹیسٹ ضلع');
  assert.equal(context.area.preferredName, 'ٹیسٹ ضلع');
  assert.equal(context.grounding.values.et_mm, 13.7);
  assert.equal(context.grounding.values.rain_mm, 11.6);
  assert.equal(context.grounding.values.deficit_mm, 2.1);
  assert.equal(context.grounding.values.status, 'green');
  assert.equal(context.grounding.values.units, 'mm per dekad');
  assert.equal(context.grounding.values.crop_ha, 100);
  assert.equal(context.grounding.period.start, '2026-12-01');
  assert.equal(context.grounding.seriesGeneratedAt, metaFixture.generated_at);
  assert.equal(context.grounding.history.length, 1);
  assert.ok(context.grounding.sources.some((s) => s.name.includes('NASA POWER')));
  assert.ok(context.grounding.geographicResolution.includes('district'));
  rmSync(root, { recursive: true, force: true });
});

test('tehsil grounding resolves the parent district', async () => {
  const root = fixture();
  const context = await buildGroundingContext({ dataRoot: root, areaId: 'PK.KP.TST.ONE', language: 'ps' });
  assert.equal(context.area.level, 'tehsil');
  assert.equal(context.area.parentDistrictId, 'PK.KP.TST');
  assert.equal(context.area.preferredName, 'Test Tehsil');
  assert.ok(context.grounding.geographicResolution.includes('tehsil'));
  rmSync(root, { recursive: true, force: true });
});

test('missing series is reported as missing, not invented', async () => {
  const root = fixture({ noSeries: true });
  const context = await buildGroundingContext({ dataRoot: root, areaId: 'PK.KP.TST' });
  assert.equal(context.grounding.dataStatus, 'missing');
  assert.ok(context.grounding.missingFields.includes('history'));
  assert.equal(context.grounding.history, null);
  rmSync(root, { recursive: true, force: true });
});

test('no-data status keeps missing measurements null instead of zero', async () => {
  const root = fixture({
    properties: { status: 'nodata', deficit_mm: null, et_mm: null, rain_mm: null, crop_ha: null },
    dekads: [{ ...latestDekad, status: 'nodata', deficit_mm: null }]
  });
  const context = await buildGroundingContext({ dataRoot: root, areaId: 'PK.KP.TST' });
  assert.equal(context.grounding.dataStatus, 'no-data');
  assert.equal(context.grounding.values.deficit_mm, null);
  assert.equal(context.grounding.values.et_mm, null);
  assert.equal(context.grounding.values.crop_ha, null);
  assert.ok(context.grounding.missingFields.includes('crop_ha'));
  rmSync(root, { recursive: true, force: true });
});

test('partial history is reported explicitly', async () => {
  const root = fixture({
    dekads: [latestDekad, { ...latestDekad, start: '2026-11-21', end: '2026-11-30', rain_mm: null, deficit_mm: null, status: 'nodata' }]
  });
  const context = await buildGroundingContext({ dataRoot: root, areaId: 'PK.KP.TST' });
  assert.equal(context.grounding.dataStatus, 'partial');
  assert.equal(context.grounding.history[1].rain_mm, null);
  rmSync(root, { recursive: true, force: true });
});

test('unknown area IDs are rejected', async () => {
  const root = fixture();
  await assert.rejects(buildGroundingContext({ dataRoot: root, areaId: 'PK.KP.XXX' }), (e) => e instanceof AreaNotFoundError);
  rmSync(root, { recursive: true, force: true });
});

test('real repository data grounds Peshawar from the committed files', async () => {
  const context = await buildGroundingContext({ dataRoot: join(repoRoot, 'data'), areaId: 'PK.KP.PES', language: 'en' });
  const meta = JSON.parse(readFileSync(join(repoRoot, 'data/meta.json'), 'utf8'));
  assert.equal(context.area.name.en, 'Peshawar');
  assert.equal(context.grounding.generatedAt, meta.generated_at);
  assert.deepEqual(context.grounding.period, meta.latest_dekad);
  assert.equal(context.grounding.history.length, meta.dekads.length);
});
