const LIBCAL_AVAILABILITY_ENDPOINT = '/.netlify/functions/libcal-availability';
export const LIBCAL_BUILDING_METADATA = [
  {
    name: 'McKeldin Library',
    code: 'MCK',
    building_id: 'libcal-mckeldin',
    latitude: 38.9859629,
    longitude: -76.9451156,
  },
  {
    name: 'Art-Sociology Building',
    code: 'ASY',
    building_id: '146',
    latitude: 38.98528145,
    longitude: -76.9478947752967,
  },
  {
    name: 'Clarice Smith Performing Arts Center',
    code: 'PAC',
    building_id: '386',
    latitude: 38.9906807,
    longitude: -76.9504434053224,
  },
  {
    name: 'William E. Kirwan Hall',
    code: 'KIR',
    building_id: 'libcal-kirwan',
    latitude: 38.9886157,
    longitude: -76.9392643,
  },
];

export function getLibCalBuildingInventory() {
  return LIBCAL_BUILDING_METADATA.map((building) => ({
    ...building,
    libcalBuilding: true,
    classrooms: [],
  }));
}

const LIBCAL_BOOKING_OPTIONS_ENDPOINT = '/.netlify/functions/libcal-booking-options';
const LIBCAL_BOOKING_FORM_ENDPOINT = '/.netlify/functions/libcal-booking-form';
const LIBCAL_BOOKING_SUBMIT_ENDPOINT = '/.netlify/functions/libcal-booking-submit';

async function postJson(url, body, { signal } = {}) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal,
  });

  let payload = null;
  const text = await response.text();
  try {
    payload = text ? JSON.parse(text) : null;
  } catch (_) {
    payload = null;
  }

  if (!response.ok) {
    const errorMessage = payload?.details || payload?.error || text || `HTTP ${response.status}`;
    throw new Error(errorMessage);
  }

  return payload;
}

// Set once a deployment answers GET with 405 (it predates cacheable GETs).
let libcalGetUnsupported = false;

async function getJson(url, { signal, fresh = false } = {}) {
  const response = await fetch(url, { signal, ...(fresh ? { cache: 'no-store' } : {}) });
  if (response.status === 405) return { unsupported: true };
  const text = await response.text();
  let payload = null;
  try {
    payload = text ? JSON.parse(text) : null;
  } catch (_) {
    payload = null;
  }
  if (!response.ok) {
    const errorMessage = payload?.details || payload?.error || text || `HTTP ${response.status}`;
    throw new Error(errorMessage);
  }
  return { payload };
}

export async function fetchLibCalAvailabilityForDate(dateKey, { signal, fresh = false } = {}) {
  let payload = null;
  if (!libcalGetUnsupported) {
    const query = new URLSearchParams({ date: dateKey });
    if (fresh) query.set('fresh', String(Math.floor(Date.now() / 60000)));
    const result = await getJson(`${LIBCAL_AVAILABILITY_ENDPOINT}?${query}`, { signal, fresh });
    if (result.unsupported) libcalGetUnsupported = true;
    else payload = result.payload;
  }
  if (libcalGetUnsupported) {
    payload = await postJson(LIBCAL_AVAILABILITY_ENDPOINT, { date: dateKey }, { signal });
  }
  return Array.isArray(payload?.buildings) ? payload.buildings : [];
}

export async function fetchLibCalBookingOptions(room, startDateTime, { signal } = {}) {
  return postJson(
    LIBCAL_BOOKING_OPTIONS_ENDPOINT,
    {
      room,
      startDateTime,
    },
    { signal }
  );
}

export async function fetchLibCalBookingForm(room, startDateTime, endDateTime, { signal } = {}) {
  return postJson(
    LIBCAL_BOOKING_FORM_ENDPOINT,
    {
      room,
      startDateTime,
      endDateTime,
    },
    { signal }
  );
}

export async function submitLibCalBooking(bookingContext, fieldValues, { signal } = {}) {
  return postJson(
    LIBCAL_BOOKING_SUBMIT_ENDPOINT,
    {
      bookingContext,
      fieldValues,
    },
    { signal }
  );
}
