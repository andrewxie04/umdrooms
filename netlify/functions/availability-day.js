const fs = require('fs');
const path = require('path');

const AVAILABILITY_URL = 'https://25live.collegenet.com/25live/data/umd/run/availability/availabilitydata.json';
const CHUNK_SIZE = 40;
const CHUNK_TIMEOUT_MS = 6500;
const RETRY_CHUNK_SIZE = 10;
const RETRY_TIMEOUT_MS = 4500;
const MIN_RETURNED_RATIO = 0.95;
const MIN_BAKED_REGRESSION_BASE = 200;
const MIN_LIVE_BAKED_RATIO = 0.5;

const PRIMARY_BUILDINGS_PATH = path.join(__dirname, '../../rooms-redesign/public/buildings_data.json');
const FALLBACK_BUILDINGS_PATH = path.join(__dirname, '../../public/buildings_data.json');

function loadTrustedBuildings() {
  try {
    const targetPath = fs.existsSync(PRIMARY_BUILDINGS_PATH) ? PRIMARY_BUILDINGS_PATH : FALLBACK_BUILDINGS_PATH;
    const parsed = JSON.parse(fs.readFileSync(targetPath, 'utf8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch (error) {
    console.error('Failed to load trusted building inventory:', error);
    return [];
  }
}

const TRUSTED_BUILDINGS = loadTrustedBuildings();

const NO_STORE_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
};

const CACHEABLE_HEADERS = {
  'Content-Type': 'application/json',
  'Cache-Control': 'public, max-age=60',
  'Netlify-CDN-Cache-Control': 'public, s-maxage=300, stale-while-revalidate=900',
  'Netlify-Vary': 'query=date|fresh',
};

function json(statusCode, body, headers = NO_STORE_HEADERS) {
  return {
    statusCode,
    headers,
    body: JSON.stringify(body),
  };
}

function isFetchableRoom(room) {
  return Number.isFinite(Number(room?.id)) && !room?.source && !room?.supplemental;
}

function isNonClosedSlot(slot) {
  return String(slot?.event_name || '').trim().toLowerCase() !== 'closed';
}

function availabilityUrl(spaceIds, date) {
  const params = new URLSearchParams({
    obj_cache_accl: '0',
    start_dt: `${date}T00:00:00`,
    comptype: 'availability',
    compsubject: 'location',
    page_size: '1000',
    space_id: spaceIds.map(String).join('+'),
    include: 'closed blackouts pending related empty',
    caller: 'pro-AvailService.getData',
  });
  return `${AVAILABILITY_URL}?${params.toString()}`;
}

function slotsFromItems(date, items) {
  const availabilityBySlot = new Map();
  for (const item of items || []) {
    const timeStart = item.start || 'N/A';
    const timeEnd = item.end || 'N/A';
    const key = `${date}|${timeStart}|${timeEnd}`;

    if (!availabilityBySlot.has(key)) {
      availabilityBySlot.set(key, {
        date,
        event_name: [item.itemName || 'N/A'],
        time_start: timeStart,
        time_end: timeEnd,
        status: item.type_id ?? 'N/A',
        additional_details: [item.itemId2 || 'N/A'],
      });
      continue;
    }

    const entry = availabilityBySlot.get(key);
    entry.event_name.push(item.itemName || 'N/A');
    entry.additional_details.push(item.itemId2 || 'N/A');
  }

  return Array.from(availabilityBySlot.values()).map((entry) => ({
    ...entry,
    event_name: entry.event_name.join(', '),
    additional_details: entry.additional_details.map(String).join(', '),
  }));
}

function getBakedSlotsByRoomKey(buildings, date) {
  const bakedSlotsByKey = new Map();
  let bakedNonClosed = 0;

  for (const building of buildings || []) {
    const code = String(building?.code || '').trim();
    for (const room of building?.classrooms || []) {
      const key = `${code}/${room.id}`;
      const daySlots = (Array.isArray(room?.availability_times) ? room.availability_times : []).filter(
        (slot) => String(slot?.date || '').slice(0, 10) === date
      );
      bakedSlotsByKey.set(key, daySlots);
      if (isFetchableRoom(room)) {
        for (const slot of daySlots) {
          if (isNonClosedSlot(slot)) bakedNonClosed += 1;
        }
      }
    }
  }

  return { bakedSlotsByKey, bakedNonClosed };
}

function countNonClosedForDate(buildings, date) {
  return getBakedSlotsByRoomKey(buildings, date).bakedNonClosed;
}

async function fetchWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { signal: controller.signal });
  } finally {
    clearTimeout(timeoutId);
  }
}

async function fetchChunk(roomIds, date, timeoutMs = CHUNK_TIMEOUT_MS) {
  const requestedSet = new Set(roomIds.map(String));
  const response = await fetchWithTimeout(availabilityUrl(roomIds, date), timeoutMs);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  const data = await response.json();
  const byRoom = new Map();
  const returnedIds = new Set();

  for (const subject of data.subjects || []) {
    const id = String(subject?.itemId ?? '');
    if (!requestedSet.has(id)) continue;
    returnedIds.add(id);
    const existing = byRoom.get(id) || [];
    existing.push(...slotsFromItems(subject.item_date || date, subject.items));
    byRoom.set(id, existing);
  }

  return { byRoom, returnedIds };
}

function chunkArray(items, size) {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

async function fetchAllRoomsForDate(fetchableRooms, date, { fetchChunkImpl = fetchChunk } = {}) {
  const allIds = Array.from(new Set(fetchableRooms.map((room) => String(room.id))));
  const byRoom = new Map();
  const returnedIds = new Set();

  const initialChunks = chunkArray(allIds, CHUNK_SIZE);
  const initialResults = await Promise.allSettled(
    initialChunks.map((ids) => fetchChunkImpl(ids, date, CHUNK_TIMEOUT_MS))
  );

  for (const result of initialResults) {
    if (result.status !== 'fulfilled' || !result.value) continue;
    const { byRoom: chunkByRoom, returnedIds: chunkReturnedIds } = result.value;
    for (const id of chunkReturnedIds || []) {
      returnedIds.add(String(id));
      byRoom.set(String(id), chunkByRoom?.get(String(id)) || []);
    }
  }

  const missingIds = allIds.filter((id) => !returnedIds.has(id));
  if (missingIds.length > 0) {
    const retryChunks = chunkArray(missingIds, RETRY_CHUNK_SIZE);
    const retryResults = await Promise.allSettled(
      retryChunks.map((ids) => fetchChunkImpl(ids, date, RETRY_TIMEOUT_MS))
    );
    for (const result of retryResults) {
      if (result.status !== 'fulfilled' || !result.value) continue;
      const { byRoom: chunkByRoom, returnedIds: chunkReturnedIds } = result.value;
      for (const id of chunkReturnedIds || []) {
        returnedIds.add(String(id));
        byRoom.set(String(id), chunkByRoom?.get(String(id)) || []);
      }
    }
  }

  return { byRoom, returnedIds };
}

function evaluateLiveResponse({ fetchableRooms, byRoom, returnedIds, bakedNonClosed }) {
  const expectedRooms = fetchableRooms.length;
  const returnedRooms = returnedIds.size;

  if (expectedRooms > 0 && returnedRooms / expectedRooms < MIN_RETURNED_RATIO) {
    return {
      ok: false,
      statusCode: 502,
      body: {
        error: 'Incomplete 25Live availability response',
        returnedRooms,
        expectedRooms,
      },
    };
  }

  let liveNonClosed = 0;
  for (const id of returnedIds) {
    for (const slot of byRoom.get(String(id)) || []) {
      if (isNonClosedSlot(slot)) liveNonClosed += 1;
    }
  }

  if (bakedNonClosed >= MIN_BAKED_REGRESSION_BASE && liveNonClosed < bakedNonClosed * MIN_LIVE_BAKED_RATIO) {
    return {
      ok: false,
      statusCode: 502,
      body: {
        error: '25Live returned a degraded schedule',
        liveNonClosed,
        bakedNonClosed,
      },
    };
  }

  return {
    ok: true,
    returnedRooms,
    expectedRooms,
    liveNonClosed,
  };
}

function createHandler({ buildings = TRUSTED_BUILDINGS, fetchChunkImpl = fetchChunk } = {}) {
  return async (event) => {
    if (event.httpMethod !== 'GET') {
      return json(405, { error: 'Method not allowed' });
    }

    const query = event.queryStringParameters || {};
    const date = String(query.date || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return json(400, { error: 'Expected date in YYYY-MM-DD format' });
    }

    if (!Array.isArray(buildings) || buildings.length === 0) {
      return json(500, { error: 'Building inventory unavailable' });
    }

    const fetchableRooms = [];
    for (const building of buildings) {
      for (const room of building?.classrooms || []) {
        if (isFetchableRoom(room)) fetchableRooms.push(room);
      }
    }

    const { bakedSlotsByKey, bakedNonClosed } = getBakedSlotsByRoomKey(buildings, date);

    try {
      const { byRoom, returnedIds } = await fetchAllRoomsForDate(fetchableRooms, date, { fetchChunkImpl });
      const evaluation = evaluateLiveResponse({ fetchableRooms, byRoom, returnedIds, bakedNonClosed });
      if (!evaluation.ok) {
        return json(evaluation.statusCode, evaluation.body);
      }

      const rooms = {};
      for (const building of buildings) {
        const code = String(building?.code || '').trim();
        for (const room of building?.classrooms || []) {
          const key = `${code}/${room.id}`;
          const slots = isFetchableRoom(room)
            ? (returnedIds.has(String(room.id)) ? byRoom.get(String(room.id)) || [] : bakedSlotsByKey.get(key) || [])
            : bakedSlotsByKey.get(key) || [];
          if (slots.length > 0) {
            rooms[key] = slots;
          }
        }
      }

      return json(
        200,
        {
          date,
          fetchedAt: Date.now(),
          source: 'live',
          roomCount: evaluation.expectedRooms,
          returnedRooms: evaluation.returnedRooms,
          rooms,
        },
        CACHEABLE_HEADERS
      );
    } catch (error) {
      return json(502, {
        error: 'Failed to fetch live availability for campus',
        details: error.message,
      });
    }
  };
}

exports.handler = createHandler();
module.exports.__test = {
  availabilityUrl,
  slotsFromItems,
  isFetchableRoom,
  isNonClosedSlot,
  getBakedSlotsByRoomKey,
  countNonClosedForDate,
  fetchAllRoomsForDate,
  evaluateLiveResponse,
  createHandler,
};
