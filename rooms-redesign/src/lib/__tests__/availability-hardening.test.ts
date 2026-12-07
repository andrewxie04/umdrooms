import { afterEach, describe, expect, it, vi } from 'vitest';
import availabilityDayMod from '../../../../netlify/functions/availability-day.js';
import updateScriptMod from '../../../../scripts/update-buildings-data.js';
import { fetchAvailabilityForDate, fetchJsonWithProgress } from '../availabilityData.js';
import { fetchLibCalAvailabilityForDate } from '../libcalData.js';
import { fetchDiningHallsForDate } from '../diningData.js';

vi.mock('../availabilityData.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../availabilityData.js')>(),
  fetchJsonWithProgress: vi.fn(),
  fetchAvailabilityForDate: vi.fn(),
}));
vi.mock('../libcalData.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../libcalData.js')>(),
  fetchLibCalAvailabilityForDate: vi.fn(),
}));
vi.mock('../diningData.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('../diningData.js')>(),
  fetchDiningHallsForDate: vi.fn(),
}));
vi.mock('../dayCachePersistence', () => ({
  readPersistedDay: vi.fn().mockResolvedValue(null),
  invalidatePersistedDay: vi.fn().mockResolvedValue(undefined),
  persistDay: vi.fn().mockResolvedValue(undefined),
  STALE_TTL_MS: 12 * 60 * 60 * 1000,
}));

const { createHandler } = availabilityDayMod.__test;
const { validateBakeAgainstPrevious } = updateScriptMod;

function makeClassSlot(date: string, name = 'CMSC 131', start = '10.000000', end = '11.000000') {
  return { date: `${date}T00:00:00`, event_name: name, time_start: start, time_end: end, status: 1 };
}

function makeRoom(id: number | string, slots: ReturnType<typeof makeClassSlot>[] = [], extra: Record<string, unknown> = {}) {
  return {
    id,
    name: `RM ${id}`,
    room_number: String(id),
    availability_times: slots,
    ...extra,
  };
}

describe('netlify availability-day function hardening', () => {
  it('merges chunks, preserves supplemental rooms, omits empty rooms, and sets CDN cache headers', async () => {
    const buildings = [
      {
        code: 'IRB',
        name: 'Iribe',
        classrooms: [
          makeRoom(3001, [makeClassSlot('2026-12-07', 'CMSC 330')]),
          makeRoom(3002, []),
          makeRoom('supp-obs-1', [makeClassSlot('2026-12-07', 'Studio Reservation')], { source: 'supplemental' }),
        ],
      },
    ];

    const handler = createHandler({
      buildings,
      fetchChunkImpl: async (ids: string[], date: string) => ({
        returnedIds: new Set(ids.map(String)),
        byRoom: new Map([
          ['3001', [makeClassSlot(date, 'CMSC 330 Live')]],
          ['3002', []],
        ]),
      }),
    });

    const response = await handler({
      httpMethod: 'GET',
      queryStringParameters: { date: '2026-12-07' },
    });
    const body = JSON.parse(response.body);

    expect(response.statusCode).toBe(200);
    const headers = response.headers as Record<string, string>;
    expect(headers['Netlify-CDN-Cache-Control']).toBe('public, s-maxage=300, stale-while-revalidate=900');
    expect(body.source).toBe('live');
    expect(body.returnedRooms).toBe(2);
    expect(body.roomCount).toBe(2);
    expect(body.rooms['IRB/3001'][0].event_name).toBe('CMSC 330 Live');
    expect(body.rooms['IRB/3002']).toBeUndefined();
    expect(body.rooms['IRB/supp-obs-1'][0].event_name).toBe('Studio Reservation');
  });

  it('retries missing rooms from the initial chunk and succeeds when recovered', async () => {
    const buildings = [
      {
        code: 'ESJ',
        name: 'ESJ',
        classrooms: [makeRoom(4001), makeRoom(4002)],
      },
    ];
    let calls = 0;
    const handler = createHandler({
      buildings,
      fetchChunkImpl: async (ids: string[], date: string) => {
        calls += 1;
        if (calls === 1) {
          return {
            returnedIds: new Set(['4001']),
            byRoom: new Map([['4001', [makeClassSlot(date, 'CHEM 131')]]]),
          };
        }
        return {
          returnedIds: new Set(ids.map(String)),
          byRoom: new Map([['4002', [makeClassSlot(date, 'BSCI 170')]]]),
        };
      },
    });

    const response = await handler({
      httpMethod: 'GET',
      queryStringParameters: { date: '2026-12-07' },
    });
    const body = JSON.parse(response.body);

    expect(calls).toBe(2);
    expect(response.statusCode).toBe(200);
    expect(body.rooms['ESJ/4002'][0].event_name).toBe('BSCI 170');
  });

  it('rejects incomplete responses (<95% returned rooms) with 502 and no-store', async () => {
    const rooms = Array.from({ length: 20 }, (_, i) => makeRoom(5000 + i));
    const buildings = [{ code: 'MTH', name: 'Math', classrooms: rooms }];

    const handler = createHandler({
      buildings,
      fetchChunkImpl: async (_ids: string[], date: string) => ({
        returnedIds: new Set(rooms.slice(0, 18).map((r) => String(r.id))),
        byRoom: new Map(rooms.slice(0, 18).map((r) => [String(r.id), [makeClassSlot(date, 'MATH 140')]])),
      }),
    });

    const response = await handler({
      httpMethod: 'GET',
      queryStringParameters: { date: '2026-12-07' },
    });
    const body = JSON.parse(response.body);

    expect(response.statusCode).toBe(502);
    expect(response.headers['Cache-Control']).toBe('no-store');
    expect(body.returnedRooms).toBe(18);
    expect(body.expectedRooms).toBe(20);
  });

  it('rejects degraded schedules (<50% of baked >=200 non-closed events) with 502 and no-store', async () => {
    const bakedSlots = Array.from({ length: 220 }, (_, i) =>
      makeClassSlot('2026-12-07', `COURSE ${i}`, String(8 + (i % 10)), String(9 + (i % 10)))
    );
    const buildings = [{ code: 'TWS', name: 'Tawes', classrooms: [makeRoom(6001, bakedSlots)] }];

    const handler = createHandler({
      buildings,
      fetchChunkImpl: async (_ids: string[], date: string) => ({
        returnedIds: new Set(['6001']),
        byRoom: new Map([['6001', Array.from({ length: 40 }, (_, i) => makeClassSlot(date, `COURSE ${i}`))]]),
      }),
    });

    const response = await handler({
      httpMethod: 'GET',
      queryStringParameters: { date: '2026-12-07' },
    });
    const body = JSON.parse(response.body);

    expect(response.statusCode).toBe(502);
    expect(response.headers['Cache-Control']).toBe('no-store');
    expect(body.bakedNonClosed).toBe(220);
    expect(body.liveNonClosed).toBe(40);
  });
});

describe('update-buildings-data regression guard', () => {
  function makeDayEvents(date: string, nonClosedCount: number, closedCount = 10) {
    return [
      ...Array.from({ length: nonClosedCount }, (_, i) => makeClassSlot(date, `CLS ${i}`)),
      ...Array.from({ length: closedCount }, () => makeClassSlot(date, 'Closed', '22.000000', '23.000000')),
    ];
  }

  it('rejects a Dec 5 style drop on overlapping weekday schedules', () => {
    const prev = [{
      code: 'IRB',
      classrooms: [makeRoom(1, [...makeDayEvents('2026-12-07', 1113), ...makeDayEvents('2026-12-08', 1195)])],
    }];
    const next = [{
      code: 'IRB',
      classrooms: [makeRoom(1, [...makeDayEvents('2026-12-07', 148), ...makeDayEvents('2026-12-08', 145)])],
    }];

    const result = validateBakeAgainstPrevious(prev, next, {
      startDate: '2026-12-07',
      failedCount: 0,
      fetchableCount: 320,
    });

    expect(result.ok).toBe(false);
    expect(result.reasons.some((r: string) => r.includes('2026-12-07'))).toBe(true);
  });

  it('rejects a Nov 24 style partial failure (>5% failed rooms)', () => {
    const buildings = [{ code: 'IRB', classrooms: [makeRoom(1, makeDayEvents('2026-12-07', 300))] }];
    const result = validateBakeAgainstPrevious(buildings, buildings, {
      startDate: '2026-12-07',
      failedCount: 71,
      fetchableCount: 320,
    });

    expect(result.ok).toBe(false);
    expect(result.reasons.some((r: string) => r.includes('71/320'))).toBe(true);
  });

  it('accepts normal finals or winter break transitions where overlapping dates match and tail dates drop', () => {
    const prev = [{
      code: 'IRB',
      classrooms: [makeRoom(1, [
        ...makeDayEvents('2026-12-07', 1100),
        ...makeDayEvents('2026-12-08', 1150),
      ])],
    }];
    const next = [{
      code: 'IRB',
      classrooms: [makeRoom(1, [
        ...makeDayEvents('2026-12-07', 1090),
        ...makeDayEvents('2026-12-08', 1140),
        ...makeDayEvents('2026-12-22', 0),
        ...makeDayEvents('2026-12-23', 0),
      ])],
    }];

    const result = validateBakeAgainstPrevious(prev, next, {
      startDate: '2026-12-07',
      failedCount: 0,
      fetchableCount: 320,
    });

    expect(result.ok).toBe(true);
    expect(result.reasons).toEqual([]);
  });
});

describe('store automatic live revalidation on covered days', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  function setupStoreEnv() {
    vi.mocked(fetchJsonWithProgress).mockReset();
    vi.mocked(fetchAvailabilityForDate).mockReset();
    const saved = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
      removeItem: (key: string) => saved.delete(key),
      key: (index: number) => [...saved.keys()][index] ?? null,
      get length() { return saved.size; },
    });
    vi.stubGlobal('window', { location: { search: '' } });
    vi.mocked(fetchLibCalAvailabilityForDate).mockResolvedValue(
      ['MCK', 'ASY', 'PAC', 'KIR'].map((code) => ({ code, name: code, classrooms: [] }))
    );
    vi.mocked(fetchDiningHallsForDate).mockResolvedValue([]);
    vi.mocked(fetchAvailabilityForDate).mockImplementation(async (buildings) => buildings as never);
  }

  it('renders covered Now day shard immediately and upgrades it via availability-day with updatedAt', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-12-07T12:00:00-05:00'));
    setupStoreEnv();

    const inventory = {
      coverage: { minDate: '2026-12-05', maxDate: '2026-12-20' },
      buildings: [{
        code: 'IRB',
        name: 'Iribe',
        latitude: 38.989,
        longitude: -76.936,
        classrooms: [makeRoom(3032)],
      }],
    };
    vi.mocked(fetchJsonWithProgress).mockResolvedValue(inventory);

    const bakedShard = {
      date: '2026-12-07',
      rooms: {
        'IRB/3032': [makeClassSlot('2026-12-07', 'CMSC 131', '12.000000', '13.000000')],
      },
    };
    const liveFetchedAt = Date.UTC(2026, 11, 7, 17, 1, 0);
    const liveShard = {
      date: '2026-12-07',
      fetchedAt: liveFetchedAt,
      rooms: {
        'IRB/3032': [
          makeClassSlot('2026-12-07', 'CMSC 131', '12.000000', '13.000000'),
          makeClassSlot('2026-12-07', 'CMSC 424 Live Added', '11.500000', '13.500000'),
        ],
      },
    };

    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('availability-days/2026-12-07.json')) {
        return { ok: true, json: async () => bakedShard };
      }
      if (url.includes('/.netlify/functions/availability-day')) {
        return { ok: true, json: async () => liveShard };
      }
      return { ok: true, json: async () => [] };
    });
    vi.stubGlobal('fetch', fetchMock);

    const { useCampusStore } = await import('../store');
    await useCampusStore.getState().init();
    await vi.waitFor(() => expect(useCampusStore.getState().dayFetch.updatedAt).toBe(liveFetchedAt));

    const irb = useCampusStore.getState().buildings.find((b) => b.code === 'IRB');
    expect(irb?.rooms[0].status).toBe('unavailable');
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes('/.netlify/functions/availability-day?date=2026-12-07'))).toBe(true);
  });

  it('ignores a degraded live payload (<50% of >=200 baseline events) and keeps the richer baked data', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-12-07T12:00:00-05:00'));
    setupStoreEnv();

    const inventory = {
      coverage: { minDate: '2026-12-05', maxDate: '2026-12-20' },
      buildings: [{
        code: 'IRB',
        name: 'Iribe',
        latitude: 38.989,
        longitude: -76.936,
        classrooms: [makeRoom(3032)],
      }],
    };
    vi.mocked(fetchJsonWithProgress).mockResolvedValue(inventory);

    const richBakedSlots = [
      makeClassSlot('2026-12-07', 'CMSC 351 Active', '11.500000', '14.000000'),
      ...Array.from({ length: 205 }, (_, i) =>
        makeClassSlot('2026-12-07', `COURSE ${i}`, '14.000000', '15.000000')
      ),
    ];
    const bakedShard = {
      date: '2026-12-07',
      rooms: { 'IRB/3032': richBakedSlots },
    };
    const degradedLiveShard = {
      date: '2026-12-07',
      fetchedAt: Date.UTC(2026, 11, 7, 17, 2, 0),
      rooms: {
        'IRB/3032': Array.from({ length: 10 }, (_, i) => makeClassSlot('2026-12-07', `LATER ${i}`, '18.000000', '19.000000')),
      },
    };

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('availability-days/2026-12-07.json')) {
        return { ok: true, json: async () => bakedShard };
      }
      if (url.includes('/.netlify/functions/availability-day')) {
        return { ok: true, json: async () => degradedLiveShard };
      }
      return { ok: true, json: async () => [] };
    }));

    const { useCampusStore } = await import('../store');
    await useCampusStore.getState().init();
    await vi.waitFor(() =>
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('Ignoring suspicious live schedule drop'))
    );

    const irb = useCampusStore.getState().buildings.find((b) => b.code === 'IRB');
    expect(irb?.rooms[0].status).toBe('unavailable');
    expect(useCampusStore.getState().dayFetch.updatedAt).toBeUndefined();
  });

  it('forces a fresh live fetch when refreshDayData is triggered on a covered Now day', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date('2026-12-07T12:00:00-05:00'));
    setupStoreEnv();

    const inventory = {
      coverage: { minDate: '2026-12-05', maxDate: '2026-12-20' },
      buildings: [{
        code: 'IRB',
        name: 'Iribe',
        latitude: 38.989,
        longitude: -76.936,
        classrooms: [makeRoom(3032)],
      }],
    };
    vi.mocked(fetchJsonWithProgress).mockResolvedValue(inventory);

    const liveUrls: string[] = [];
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('availability-days/2026-12-07.json')) {
        return {
          ok: true,
          json: async () => ({
            date: '2026-12-07',
            rooms: { 'IRB/3032': [makeClassSlot('2026-12-07', 'CMSC 131', '12.000000', '13.000000')] },
          }),
        };
      }
      if (url.includes('/.netlify/functions/availability-day')) {
        liveUrls.push(url);
        return {
          ok: true,
          json: async () => ({
            date: '2026-12-07',
            fetchedAt: Date.now(),
            rooms: { 'IRB/3032': [makeClassSlot('2026-12-07', 'CMSC 131', '12.000000', '13.000000')] },
          }),
        };
      }
      return { ok: true, json: async () => [] };
    });
    vi.stubGlobal('fetch', fetchMock);

    const { useCampusStore } = await import('../store');
    await useCampusStore.getState().init();
    await vi.waitFor(() => expect(liveUrls).toHaveLength(1));

    useCampusStore.getState().refreshDayData();
    await vi.waitFor(() => expect(liveUrls).toHaveLength(2));
    expect(liveUrls[1]).toContain('fresh=');
    expect(useCampusStore.getState().dayFetch.status).toBe('ready');
  });
});
