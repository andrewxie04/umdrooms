import { formatInTimeZone } from 'date-fns-tz';

export const CAMPUS_TIME_ZONE = 'America/New_York';
const FUNCTION_ENDPOINT = '/.netlify/functions/availability-building';
const DAY_FUNCTION_ENDPOINT = '/.netlify/functions/availability-day';
// 43 buildings total. The function now answers each building with a single
// one-day 25Live request (~1–3 s), so the whole campus fits in two waves. The
// older deployment fans out one 25Live request per room; keep it at 12-way.
const DEFAULT_BUILDING_FETCH_CONCURRENCY = 24;
const LEGACY_BUILDING_FETCH_CONCURRENCY = 12;
// Set once a deployment answers GET with 405 (it predates cacheable GETs).
let getUnsupported = false;
const BUILDING_FETCH_TIMEOUT_MS = 25000;
const DAY_FETCH_TIMEOUT_MS = 15000;
const MIN_REGRESSION_BASELINE_SLOTS = 200;
const MIN_LIVE_TO_BASELINE_RATIO = 0.5;

export function getDateKey(date) {
  return formatInTimeZone(date, CAMPUS_TIME_ZONE, 'yyyy-MM-dd');
}

export function getCoverageRange(buildings) {
  let minDate = null;
  let maxDate = null;

  for (const building of buildings || []) {
    for (const room of building.classrooms || []) {
      for (const slot of room.availability_times || []) {
        const date = String(slot.date || '').split('T')[0];
        if (!date) continue;
        if (!minDate || date < minDate) minDate = date;
        if (!maxDate || date > maxDate) maxDate = date;
      }
    }
  }

  return minDate && maxDate ? { minDate, maxDate } : null;
}

export function isDateCovered(dateKey, coverage) {
  if (!coverage || !coverage.minDate || !coverage.maxDate) return false;
  return dateKey >= coverage.minDate && dateKey <= coverage.maxDate;
}

export function stripAvailability(buildings) {
  return (buildings || []).map((building) => ({
    ...building,
    classrooms: (building.classrooms || []).map((room) => ({
      ...room,
      availability_times: [],
    })),
  }));
}

export async function fetchJsonWithProgress(url, { signal, onProgress } = {}) {
  const response = await fetch(url, {
    signal,
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  const contentLength = Number(response.headers.get('content-length') || 0);

  if (!response.body) {
    const data = await response.json();
    onProgress?.({ loaded: 1, total: 1, ratio: 1, indeterminate: true });
    return data;
  }

  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.length;
      onProgress?.({
        loaded,
        total: contentLength,
        ratio: contentLength ? Math.min(1, loaded / contentLength) : null,
        indeterminate: !contentLength,
      });
    }
  }

  onProgress?.({
    loaded: contentLength || loaded || 1,
    total: contentLength || loaded || 1,
    ratio: 1,
    indeterminate: !contentLength,
  });

  if (typeof TextDecoder !== 'undefined') {
    let bytes;
    if (chunks.length === 1) {
      bytes = chunks[0];
    } else {
      bytes = new Uint8Array(loaded);
      let offset = 0;
      for (const chunk of chunks) {
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
    }
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  const blob = new Blob(chunks);
  const text = await blob.text();
  return JSON.parse(text);
}

async function fetchBuildingAvailability(building, dateKey, signal, fresh = false) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), BUILDING_FETCH_TIMEOUT_MS);
  const abortFromParent = () => controller.abort();

  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeoutId);
      throw new DOMException('The operation was aborted.', 'AbortError');
    }
    signal.addEventListener('abort', abortFromParent, { once: true });
  }

  try {
    let response = null;
    if (!getUnsupported) {
      // A GET is shared through the CDN and the browser cache.
      const query = new URLSearchParams({ date: dateKey, code: String(building.code || '') });
      // A forced refresh must not get a cached copy: a per-minute token is part
      // of the CDN cache key, and the browser cache is skipped.
      if (fresh) query.set('fresh', String(Math.floor(Date.now() / 60000)));
      response = await fetch(`${FUNCTION_ENDPOINT}?${query}`, { signal: controller.signal, ...(fresh ? { cache: 'no-store' } : {}) });
      if (response.status === 405) {
        getUnsupported = true;
        response = null;
      }
    }
    if (!response) {
      response = await fetch(FUNCTION_ENDPOINT, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          date: dateKey,
          building,
        }),
        signal: controller.signal,
      });
    }

    if (!response.ok) {
      const text = await response.text();
      throw new Error(text || `HTTP ${response.status}`);
    }

    return response.json();
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener?.('abort', abortFromParent);
  }
}

/**
 * @param {any[]} buildings
 * @param {Date | string} date
 * @param {{ signal?: AbortSignal, onProgress?: (progress: any) => void, concurrency?: number, priority?: string[], fresh?: boolean }} [options]
 */
export async function fetchAvailabilityForDate(
  buildings,
  date,
  { signal, onProgress, concurrency, priority = [], fresh = false } = {}
) {
  const dateKey = typeof date === 'string' ? date : getDateKey(date);
  // Buildings the person is looking at (favorites, the open building) first,
  // then the largest: they take longest, so starting them early keeps the last
  // wave short. Results still land at their original index.
  const rank = new Map(priority.map((code, i) => [String(code), i]));
  const tasks = (buildings || []).map((building, index) => ({
    index,
    roomCount: (building.classrooms || []).length,
    rank: rank.get(String(building.code ?? '')) ?? Infinity,
    building,
  })).sort((a, b) => (a.rank - b.rank) || (b.roomCount - a.roomCount));
  const totalRooms = tasks.reduce((sum, task) => sum + task.roomCount, 0);
  const totalBuildings = tasks.length;
  const results = new Array(totalBuildings);

  let completedRooms = 0;
  let completedBuildings = 0;
  let cursor = 0;

  onProgress?.({
    completedRooms,
    totalRooms,
    completedBuildings,
    totalBuildings,
    ratio: totalRooms ? 0 : 1,
    indeterminate: false,
  });

  const abortError = () => new DOMException('The operation was aborted.', 'AbortError');

  async function worker() {
    while (cursor < tasks.length) {
      if (signal?.aborted) throw abortError();
      const task = tasks[cursor++];
      let succeeded = false;
      try {
        const result = await fetchBuildingAvailability(task.building, dateKey, signal, fresh);
        results[task.index] = result;
        succeeded = true;
      } catch (error) {
        if (signal?.aborted) throw error;
        console.warn(
          `Falling back to bundled availability for ${task.building.code || task.building.name || 'building'} on ${dateKey}:`,
          error
        );
        results[task.index] = task.building;
      }
      completedRooms += task.roomCount;
      completedBuildings += 1;
      onProgress?.({
        completedRooms,
        totalRooms,
        completedBuildings,
        totalBuildings,
        ratio: totalRooms ? completedRooms / totalRooms : 1,
        indeterminate: false,
        index: task.index,
        building: results[task.index],
        succeeded,
      });
    }
  }

  const limit = concurrency ?? (getUnsupported ? LEGACY_BUILDING_FETCH_CONCURRENCY : DEFAULT_BUILDING_FETCH_CONCURRENCY);
  const poolSize = Math.max(1, Math.min(limit, tasks.length || 1));
  await Promise.all(Array.from({ length: poolSize }, () => worker()));

  return results.map((building, index) => building || tasks[index].building);
}

/**
 * Fetches all campus classrooms for a single date from the whole-campus Netlify Function.
 * @param {string} dateKey
 * @param {{ signal?: AbortSignal, fresh?: boolean }} [options]
 * @returns {Promise<{ date: string, rooms: Record<string, any[]>, fetchedAt: number }>}
 */
export async function fetchLiveDayShard(dateKey, { signal, fresh = false } = {}) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), DAY_FETCH_TIMEOUT_MS);
  const abortFromParent = () => controller.abort();

  if (signal) {
    if (signal.aborted) {
      clearTimeout(timeoutId);
      throw new DOMException('The operation was aborted.', 'AbortError');
    }
    signal.addEventListener('abort', abortFromParent, { once: true });
  }

  try {
    const query = new URLSearchParams({ date: dateKey });
    if (fresh) query.set('fresh', String(Math.floor(Date.now() / 60000)));
    const response = await fetch(`${DAY_FUNCTION_ENDPOINT}?${query}`, {
      signal: controller.signal,
      ...(fresh ? { cache: 'no-store' } : {}),
    });

    if (!response.ok) {
      const text = await response.text();
      throw new Error(text || `HTTP ${response.status}`);
    }

    const payload = await response.json();
    if (
      !payload ||
      payload.date !== dateKey ||
      !payload.rooms ||
      typeof payload.rooms !== 'object' ||
      Array.isArray(payload.rooms)
    ) {
      throw new Error('Malformed live day response');
    }

    return {
      date: payload.date,
      rooms: payload.rooms,
      fetchedAt: typeof payload.fetchedAt === 'number' ? payload.fetchedAt : Date.now(),
    };
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener?.('abort', abortFromParent);
  }
}

/**
 * Counts non-closed schedule slots on `dateKey` across a campus building collection.
 * @param {any[] | null | undefined} buildings
 * @param {string} dateKey
 * @returns {number}
 */
export function countNonClosedSlotsForDate(buildings, dateKey) {
  let count = 0;
  for (const building of buildings || []) {
    for (const room of building.classrooms || []) {
      for (const slot of room.availability_times || []) {
        if (String(slot?.date || '').slice(0, 10) !== dateKey) continue;
        if (String(slot?.event_name || '').trim().toLowerCase() === 'closed') continue;
        count += 1;
      }
    }
  }
  return count;
}

/**
 * Flags a live response that dropped by more than 50% compared to a rich baseline.
 * @param {any[] | null | undefined} baselineBuildings
 * @param {any[] | null | undefined} candidateBuildings
 * @param {string} dateKey
 * @returns {boolean}
 */
export function isSuspiciousScheduleDrop(baselineBuildings, candidateBuildings, dateKey) {
  const baseline = countNonClosedSlotsForDate(baselineBuildings, dateKey);
  if (baseline < MIN_REGRESSION_BASELINE_SLOTS) return false;
  const candidate = countNonClosedSlotsForDate(candidateBuildings, dateKey);
  return candidate < baseline * MIN_LIVE_TO_BASELINE_RATIO;
}
