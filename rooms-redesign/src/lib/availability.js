// src/availability.js

import { toZonedTime, format } from 'date-fns-tz';

const CAMPUS_TIME_ZONE = 'America/New_York';
const zonedTimeCache = new Map();
const dateKeyCache = new Map();
const decimalHourLabelCache = new Map();
const _scratchStart = new Date();
const _scratchEnd = new Date();

function cachedZonedTime(date = null) {
  if (!date) return toZonedTime(new Date(), CAMPUS_TIME_ZONE);
  const ts = date.getTime();
  if (Number.isNaN(ts)) return toZonedTime(date, CAMPUS_TIME_ZONE);
  let zonedMs = zonedTimeCache.get(ts);
  if (zonedMs === undefined) {
    zonedMs = toZonedTime(date, CAMPUS_TIME_ZONE).getTime();
    if (zonedTimeCache.size > 64) zonedTimeCache.clear();
    zonedTimeCache.set(ts, zonedMs);
  }
  return new Date(zonedMs);
}

function cachedDateKey(date) {
  const ts = date.getTime();
  if (Number.isNaN(ts)) return format(date, 'yyyy-MM-dd', { timeZone: CAMPUS_TIME_ZONE });
  let key = dateKeyCache.get(ts);
  if (key === undefined) {
    key = format(date, 'yyyy-MM-dd', { timeZone: CAMPUS_TIME_ZONE });
    if (dateKeyCache.size > 64) dateKeyCache.clear();
    dateKeyCache.set(ts, key);
  }
  return key;
}

function setDecimalHours(targetDate, baseMs, decimalHours) {
  const decimal = parseFloat(decimalHours);
  const hours = Math.floor(decimal);
  const minutes = Math.round((decimal - hours) * 60);
  targetDate.setTime(baseMs);
  targetDate.setHours(hours, minutes, 0, 0);
  return targetDate;
}

// Fixed-date holidays (MM-dd, year-agnostic)
const FIXED_HOLIDAYS = [
  '01-01', // New Year's Day
  '06-19', // Juneteenth
  '07-04', // Independence Day
  '12-24', // Christmas Eve
  '12-25', // Christmas Day
  '12-31', // New Year's Eve
];

// Returns the date of the nth occurrence of a weekday in a given month/year
// weekday: 0=Sun … 6=Sat, n: 1-based (1=first, -1=last)
function nthWeekdayOf(year, month, weekday, n) {
  if (n > 0) {
    const first = new Date(year, month, 1);
    const diff = (weekday - first.getDay() + 7) % 7;
    return new Date(year, month, 1 + diff + (n - 1) * 7);
  }
  // last occurrence
  const last = new Date(year, month + 1, 0);
  const diff = (last.getDay() - weekday + 7) % 7;
  return new Date(year, month + 1, -diff);
}

const floatingHolidayCache = new Map();
const holidayResultCache = new Map();

function getFloatingHolidays(year) {
  let cached = floatingHolidayCache.get(year);
  if (!cached) {
    cached = [
      nthWeekdayOf(year, 0, 1, 3),      // MLK Day — 3rd Monday in Jan
      nthWeekdayOf(year, 4, 1, -1),      // Memorial Day — last Monday in May
      nthWeekdayOf(year, 8, 1, 1),       // Labor Day — 1st Monday in Sep
      nthWeekdayOf(year, 10, 4, 4),      // Thanksgiving — 4th Thursday in Nov
      (() => {                           // Day after Thanksgiving
        const thx = nthWeekdayOf(year, 10, 4, 4);
        return new Date(year, thx.getMonth(), thx.getDate() + 1);
      })(),
    ].map((d) => format(d, 'MM-dd'));
    floatingHolidayCache.set(year, cached);
  }
  return cached;
}

const OPERATING_START_HOUR = 7;  // 7 AM
const OPERATING_END_HOUR = 22;   // 10 PM
const OPENING_SOON_MINUTES = 60;
const MIN_USEFUL_OPEN_WINDOW_MINUTES = 30;

export function getRoomStatusRank(displayStatus, rawStatus) {
  if (displayStatus === 'Available') return 0;
  if (displayStatus === 'Opening Soon') return 1;
  if (displayStatus === 'Bookable Later') return 2;
  if (rawStatus === 'Unavailable') return 3;
  if (rawStatus === 'Closed') return 4;
  return 5;
}

function isLibCalRoom(room) {
  return room?.source === 'libcal' && room?.libcal;
}

export function isSupplementalRoom(room) {
  return Boolean(room?.source === 'supplemental' && room?.supplemental);
}

function getSupplementalHours(room) {
  return room?.supplemental?.hours || { type: 'weekday-window', start: 7, end: 22 };
}

function getSupplementalOpenWindows(room, dateToCheck) {
  const hours = getSupplementalHours(room);

  if (hours.holidayClosed && isUniversityHoliday(dateToCheck)) {
    return [];
  }

  if (hours.type === 'always') {
    return [{ start: 0, end: 24 }];
  }

  if (hours.type === 'weekday-window') {
    const dayOfWeek = dateToCheck.getDay();
    if (dayOfWeek === 0 || dayOfWeek === 6) {
      return [];
    }
    return [{ start: hours.start ?? 7, end: hours.end ?? 22 }];
  }

  if (hours.type === 'weekly-windows') {
    const dayOfWeek = dateToCheck.getDay();
    return Array.isArray(hours.windows?.[dayOfWeek])
      ? hours.windows[dayOfWeek]
          .map((window) => ({
            start: Number(window.start),
            end: Number(window.end),
          }))
          .filter((window) => Number.isFinite(window.start) && Number.isFinite(window.end) && window.end > window.start)
      : [];
  }

  return [{ start: 7, end: 22 }];
}

export function getSupplementalOpenRange(room, dateToCheck) {
  return getSupplementalOpenWindows(room, dateToCheck)[0] || null;
}

export function getSupplementalAvailableBlocks(room, dateToCheck) {
  const openWindows = getSupplementalOpenWindows(room, dateToCheck);
  if (!openWindows.length) {
    return [];
  }

  const busyBlocks = getBookedBlocks(room, dateToCheck)
    .sort((a, b) => a.start - b.start);

  const availableBlocks = [];
  for (const window of openWindows) {
    const clippedBusyBlocks = busyBlocks
      .map((block) => ({
        start: Math.max(window.start, block.start),
        end: Math.min(window.end, block.end),
      }))
      .filter((block) => block.end > block.start);

    if (!clippedBusyBlocks.length) {
      availableBlocks.push({ start: window.start, end: window.end });
      continue;
    }

    let cursor = window.start;
    for (const block of clippedBusyBlocks) {
      if (block.start > cursor) {
        availableBlocks.push({ start: cursor, end: block.start });
      }
      cursor = Math.max(cursor, block.end);
    }
    if (cursor < window.end) {
      availableBlocks.push({ start: cursor, end: window.end });
    }
  }

  return availableBlocks.filter((block) => block.end > block.start);
}

function getSupplementalNextAvailableInfo(room, currentDateTime = null) {
  if (!isSupplementalRoom(room)) return null;

  const now = cachedZonedTime(currentDateTime);
  const currentHour = now.getHours() + now.getMinutes() / 60;
  const availableBlocks = getSupplementalAvailableBlocks(room, now);
  const nextBlock = availableBlocks.find((block) => block.start > currentHour);

  if (!nextBlock) return null;

  return {
    opensAt: formatDecimalHour(nextBlock.start),
    closesAt: formatDecimalHour(nextBlock.end),
    opensInMinutes: Math.round((nextBlock.start - currentHour) * 60),
    availableForMinutes: Math.round((nextBlock.end - nextBlock.start) * 60),
    block: nextBlock,
  };
}

/**
 * Debug function to log availability calculation steps
 */
export function debugClassroomAvailability(room, selectedStartDateTime, selectedEndDateTime) {
  const debug = getClassroomAvailability(room, selectedStartDateTime, selectedEndDateTime, true);
  if (process.env.NODE_ENV !== 'production') {
    console.debug('Availability Debug:', debug);
  }
  return debug.status;
}

/**
 * Checks if a given date is a university holiday.
 */
export function isUniversityHoliday(date) {
  const dateKey = cachedDateKey(date);
  const cached = holidayResultCache.get(dateKey);
  if (cached !== undefined) return cached;
  const md = dateKey.slice(5);
  let result = FIXED_HOLIDAYS.includes(md);
  if (!result) {
    const year = parseInt(dateKey.slice(0, 4), 10);
    result = getFloatingHolidays(year).includes(md);
  }
  if (holidayResultCache.size > 512) holidayResultCache.clear();
  holidayResultCache.set(dateKey, result);
  return result;
}

/**
 * Converts decimal hours to a Date object
 */
function decimalHoursToDate(date, decimalHours) {
  const decimal = parseFloat(decimalHours);
  const hours = Math.floor(decimal);
  const minutes = Math.round((decimal - hours) * 60);

  const eventDate = new Date(date);
  eventDate.setHours(hours, minutes, 0, 0);
  return eventDate;
}

function getDateOperatingContext(currentStartTime, selectedStartDateTime, selectedEndDateTime) {
  const currentEndTime = selectedEndDateTime
    ? cachedZonedTime(selectedEndDateTime)
    : currentStartTime;
  const dateToCheck = currentStartTime;
  const dayOfWeek = dateToCheck.getDay();
  const currentHour = currentStartTime.getHours() + currentStartTime.getMinutes() / 60;
  const endHour = currentEndTime.getHours() + currentEndTime.getMinutes() / 60;
  const hasRange =
    selectedStartDateTime &&
    selectedEndDateTime &&
    currentEndTime > currentStartTime;

  return {
    currentEndTime,
    dateToCheck,
    dayOfWeek,
    currentHour,
    endHour,
    hasRange,
  };
}

function matchDatePrefix(rawDate, dateString) {
  if (!rawDate) return false;
  const s = typeof rawDate === 'string' ? rawDate : String(rawDate);
  if (s === dateString) return true;
  const tIdx = s.indexOf('T');
  return (tIdx === -1 ? s : s.slice(0, tIdx)) === dateString;
}

export function getBookedBlocks(room, dateToCheck, options = {}) {
  const rawTimes = room?.availability_times;
  if (!Array.isArray(rawTimes) || rawTimes.length === 0) return [];
  const { detailsFilter = null } = options;
  const dateString = cachedDateKey(dateToCheck);
  const events = [];
  for (let i = 0; i < rawTimes.length; i++) {
    const timeRange = rawTimes[i];
    if (timeRange.status !== 1 || !matchDatePrefix(timeRange.date, dateString)) continue;
    if (typeof detailsFilter === 'function' && !detailsFilter(timeRange)) continue;
    const start = parseFloat(timeRange.time_start);
    const end = parseFloat(timeRange.time_end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    events.push({ ...timeRange, start, end });
  }

  if (events.length === 0) return [];
  if (events.length > 1) {
    events.sort((a, b) => a.start - b.start);
  }

  const merged = [];
  for (const event of events) {
    const last = merged[merged.length - 1];
    if (!last || event.start > last.end + 1e-6) {
      merged.push({ start: event.start, end: event.end, events: [event] });
      continue;
    }
    last.end = Math.max(last.end, event.end);
    last.events.push(event);
  }

  return merged;
}

export function getSupplementalReservationBlocks(room, dateToCheck) {
  return getBookedBlocks(room, dateToCheck, {
    detailsFilter: (timeRange) => String(timeRange.additional_details || '') === 'calendar',
  });
}

function getLibCalAvailableBlocks(room, dateToCheck) {
  const rawBlocks = room?.libcal?.available_blocks;
  if (!Array.isArray(rawBlocks) || rawBlocks.length === 0) return [];
  const dateString = cachedDateKey(dateToCheck);
  const blocks = [];
  for (let i = 0; i < rawBlocks.length; i++) {
    const block = rawBlocks[i];
    if (!matchDatePrefix(block.date, dateString)) continue;
    const time_start = Number(block.time_start);
    const time_end = Number(block.time_end);
    if (!Number.isFinite(time_start) || !Number.isFinite(time_end)) continue;
    blocks.push({ ...block, time_start, time_end });
  }
  if (blocks.length > 1) blocks.sort((a, b) => a.time_start - b.time_start);
  return blocks;
}

function normalizeLibCalRange(startHour, endHour) {
  const safeStart = Number(startHour);
  const safeEnd = Number(endHour);
  if (!Number.isFinite(safeStart) || !Number.isFinite(safeEnd)) {
    return null;
  }

  return {
    start: safeStart,
    end: safeEnd <= safeStart ? safeEnd + 24 : safeEnd,
  };
}

function normalizeLibCalHour(currentHour, startHour) {
  return currentHour < startHour ? currentHour + 24 : currentHour;
}

function getLibCalCurrentBlock(room, currentDateTime) {
  const currentTime = cachedZonedTime(currentDateTime);
  const currentHour = currentTime.getHours() + currentTime.getMinutes() / 60;
  const blocks = getLibCalAvailableBlocks(room, currentTime);
  return (
    blocks.find((block) => {
      const range = normalizeLibCalRange(block.time_start, block.time_end);
      if (!range) return false;
      const normalizedHour = normalizeLibCalHour(currentHour, range.start);
      return normalizedHour >= range.start && normalizedHour < range.end;
    }) || null
  );
}

export function getLibCalNextAvailableInfo(room, currentDateTime = null) {
  if (!isLibCalRoom(room)) return null;

  const now = cachedZonedTime(currentDateTime);
  const currentHour = now.getHours() + now.getMinutes() / 60;
  const nextBlock = getLibCalAvailableBlocks(room, now).find((block) => {
    const range = normalizeLibCalRange(block.time_start, block.time_end);
    return range && range.start > currentHour;
  });

  if (!nextBlock) return null;

  return {
    opensAt: formatDecimalHour(nextBlock.time_start),
    closesAt: formatDecimalHour(nextBlock.time_end),
    opensInMinutes: Math.round((nextBlock.time_start - currentHour) * 60),
    availableForMinutes: Math.round((nextBlock.time_end - nextBlock.time_start) * 60),
    block: nextBlock,
  };
}

export function getOpeningSoonInfo(
  room,
  currentDateTime = null,
  thresholdMinutes = OPENING_SOON_MINUTES,
  minimumOpenMinutes = MIN_USEFUL_OPEN_WINDOW_MINUTES,
  precomputedBlocks = null
) {
  const now = cachedZonedTime(currentDateTime);

  if (isLibCalRoom(room)) {
    const nextBlock = getLibCalNextAvailableInfo(room, now);
    if (!nextBlock) return null;

    const opensInMinutes = nextBlock.opensInMinutes;
    if (opensInMinutes < 0 || opensInMinutes > thresholdMinutes) return null;
    if (nextBlock.availableForMinutes < minimumOpenMinutes) return null;

    return {
      opensAt: nextBlock.opensAt,
      opensInMinutes,
      availableForMinutes: nextBlock.availableForMinutes,
    };
  }

  if (isSupplementalRoom(room)) {
    const nextBlock = getSupplementalNextAvailableInfo(room, now);
    if (!nextBlock) return null;

    const opensInMinutes = nextBlock.opensInMinutes;
    if (opensInMinutes < 0 || opensInMinutes > thresholdMinutes) return null;
    if (nextBlock.availableForMinutes < minimumOpenMinutes) return null;

    return {
      opensAt: nextBlock.opensAt,
      opensInMinutes,
      availableForMinutes: nextBlock.availableForMinutes,
    };
  }

  if (isUniversityHoliday(now)) return null;
  const dayOfWeek = now.getDay();
  if (dayOfWeek === 0 || dayOfWeek === 6) return null;

  const currentHour = now.getHours() + now.getMinutes() / 60;
  if (currentHour < OPERATING_START_HOUR || currentHour >= OPERATING_END_HOUR) return null;
  const blocks = precomputedBlocks ?? getBookedBlocks(room, now);
  const currentBlock = blocks.find((block) => currentHour >= block.start && currentHour < block.end);

  if (!currentBlock || currentBlock.end >= OPERATING_END_HOUR) return null;

  const opensInMinutes = Math.round((currentBlock.end - currentHour) * 60);
  if (opensInMinutes < 0 || opensInMinutes > thresholdMinutes) return null;
  const nextBlock = blocks.find((block) => block.start >= currentBlock.end - 1e-6);
  const nextBusyStart = nextBlock ? nextBlock.start : OPERATING_END_HOUR;
  const availableWindowMinutes = Math.round((nextBusyStart - currentBlock.end) * 60);
  if (availableWindowMinutes < minimumOpenMinutes) return null;

  return {
    opensAt: formatDecimalHour(currentBlock.end),
    opensInMinutes,
    availableForMinutes: availableWindowMinutes,
  };
}

function evaluateClassroomAvailability(
  room,
  selectedStartDateTime = null,
  selectedEndDateTime = null,
  debug = false,
  meta = null
) {
  const debugInfo = debug ? { steps: [], events: [] } : null;

  // Get current times
  const currentStartTime = cachedZonedTime(selectedStartDateTime);

  // When checking current availability, we only need to check the current moment
  const {
    currentEndTime,
    dateToCheck,
    dayOfWeek,
    currentHour,
    endHour,
    hasRange,
  } = getDateOperatingContext(currentStartTime, selectedStartDateTime, selectedEndDateTime);

  if (meta) meta.now = currentStartTime;

  if (debug) {
    debugInfo.steps.push({
      step: 'Times',
      requested: {
        start: currentStartTime.toISOString(),
        end: currentEndTime.toISOString()
      }
    });
  }

  if (isLibCalRoom(room)) {
    const libCalBlocks = getLibCalAvailableBlocks(room, currentStartTime);

    if (debug) {
      debugInfo.steps.push({
        step: 'LibCalBlocks',
        availableBlocks: libCalBlocks.length,
      });
    }

    if (!libCalBlocks.length) {
      return debug ? { status: 'Unavailable', reason: 'No Bookable Slots', debug: debugInfo } : 'Unavailable';
    }

    const currentBlock = libCalBlocks.find((block) => {
      const range = normalizeLibCalRange(block.time_start, block.time_end);
      if (!range) return false;
      const normalizedHour = normalizeLibCalHour(currentHour, range.start);
      return normalizedHour >= range.start && normalizedHour < range.end;
    });

    if (selectedStartDateTime && selectedEndDateTime && currentEndTime > currentStartTime) {
      const matchingBlock = libCalBlocks.find((block) => {
        const range = normalizeLibCalRange(block.time_start, block.time_end);
        if (!range) return false;
        const normalizedStartHour = normalizeLibCalHour(currentHour, range.start);
        const normalizedEndHour = normalizeLibCalHour(endHour, range.start);
        return normalizedStartHour >= range.start && normalizedEndHour <= range.end;
      });
      return debug
        ? {
            status: matchingBlock ? 'Available' : 'Unavailable',
            reason: matchingBlock ? 'Inside Bookable Block' : 'Requested Time Not Bookable',
            debug: debugInfo,
          }
        : matchingBlock
          ? 'Available'
          : 'Unavailable';
    }

    if (currentBlock) {
      if (meta) meta.libCalCurrentBlock = currentBlock;
      return debug ? { status: 'Available', reason: 'Inside Bookable Block', debug: debugInfo } : 'Available';
    }

    const openingSoon = getOpeningSoonInfo(room, currentStartTime);
    if (openingSoon) {
      if (meta) meta.openingSoonInfo = openingSoon;
      return debug ? { status: 'Opening Soon', reason: 'Next Bookable Block Starts Soon', debug: debugInfo } : 'Opening Soon';
    }

    return debug ? { status: 'Unavailable', reason: 'Outside Bookable Blocks', debug: debugInfo } : 'Unavailable';
  }

  if (isSupplementalRoom(room)) {
    const openWindows = getSupplementalOpenWindows(room, currentStartTime);
    const availableBlocks = getSupplementalAvailableBlocks(room, currentStartTime);
    const insideOpenWindow = openWindows.some(
      (window) => currentHour >= window.start && currentHour < window.end
    );

    if (debug) {
      debugInfo.steps.push({
        step: 'SupplementalBlocks',
        openWindows: openWindows.length,
        availableBlocks: availableBlocks.length,
      });
    }

    if (selectedStartDateTime && selectedEndDateTime && currentEndTime > currentStartTime) {
      const matchingBlock = availableBlocks.find(
        (block) => currentHour >= block.start && endHour <= block.end
      );
      const requestedWithinOpenWindow = openWindows.some(
        (window) => currentHour >= window.start && endHour <= window.end
      );
      const status = matchingBlock
        ? 'Available'
        : requestedWithinOpenWindow
          ? 'Unavailable'
          : 'Closed';
      return debug
        ? {
            status,
            reason: matchingBlock
              ? 'Inside Supplemental Open Block'
              : requestedWithinOpenWindow
                ? 'Requested Time Not Open'
                : 'Outside Supplemental Hours',
            debug: debugInfo,
          }
        : status;
    }

    if (!availableBlocks.length) {
      const status = insideOpenWindow ? 'Unavailable' : 'Closed';
      return debug
        ? {
            status,
            reason: insideOpenWindow ? 'Fully Reserved During Open Hours' : 'Outside Supplemental Hours',
            debug: debugInfo,
          }
        : status;
    }

    const currentBlock = availableBlocks.find(
      (block) => currentHour >= block.start && currentHour < block.end
    );

    if (currentBlock) {
      if (meta) meta.supplementalCurrentBlock = currentBlock;
      return debug ? { status: 'Available', reason: 'Inside Supplemental Open Block', debug: debugInfo } : 'Available';
    }

    const openingSoon = getOpeningSoonInfo(room, currentStartTime);
    if (openingSoon) {
      if (meta) meta.openingSoonInfo = openingSoon;
      return debug ? { status: 'Opening Soon', reason: 'Supplemental Space Opens Soon', debug: debugInfo } : 'Opening Soon';
    }

    const status = insideOpenWindow ? 'Unavailable' : 'Closed';
    return debug
      ? {
          status,
          reason: insideOpenWindow ? 'Reserved During Open Hours' : 'Outside Supplemental Hours',
          debug: debugInfo,
        }
      : status;
  }

  // Check weekend
  if (dayOfWeek === 0 || dayOfWeek === 6) {
    return debug ? { status: 'Closed', reason: 'Weekend' } : 'Closed';
  }

  // Check holidays
  if (isUniversityHoliday(dateToCheck)) {
    return debug ? { status: 'Closed', reason: 'Holiday' } : 'Closed';
  }

  // Check operating hours
  if (hasRange) {
    const startDateStr = cachedDateKey(currentStartTime);
    const endDateStr = cachedDateKey(currentEndTime);
    if (startDateStr !== endDateStr) {
      return debug ? { status: 'Closed', reason: 'Outside Operating Hours' } : 'Closed';
    }
    if (
      currentHour < OPERATING_START_HOUR ||
      endHour > OPERATING_END_HOUR ||
      endHour <= currentHour
    ) {
      return debug ? { status: 'Closed', reason: 'Outside Operating Hours' } : 'Closed';
    }
  } else {
    if (currentHour < OPERATING_START_HOUR || currentHour >= OPERATING_END_HOUR) {
      return debug ? { status: 'Closed', reason: 'Outside Operating Hours' } : 'Closed';
    }
  }

  // Check if availability data exists
  const rawTimes = room.availability_times;
  if (!rawTimes || !Array.isArray(rawTimes)) {
    return debug ? { status: 'Available', reason: 'No Schedule Data' } : 'Available';
  }

  if (rawTimes.length === 0) {
    return debug ? { status: 'Available', reason: 'No Events Today' } : 'Available';
  }

  const dateString = cachedDateKey(dateToCheck);
  const startBaseMs = currentStartTime.getTime();
  const hasRangeCheck = Boolean(selectedStartDateTime && selectedEndDateTime);

  if (!debug) {
    let hasTodayEvents = false;
    let hasOverlap = false;
    for (let i = 0; i < rawTimes.length; i++) {
      const timeRange = rawTimes[i];
      if (timeRange.status !== 1 || !matchDatePrefix(timeRange.date, dateString)) continue;
      const startDec = parseFloat(timeRange.time_start);
      const endDec = parseFloat(timeRange.time_end);
      if (!Number.isFinite(startDec) || !Number.isFinite(endDec)) continue;
      hasTodayEvents = true;
      const eventStart = setDecimalHours(_scratchStart, startBaseMs, startDec);
      const eventEnd = setDecimalHours(_scratchEnd, startBaseMs, endDec);
      const overlaps = hasRangeCheck
        ? !(currentEndTime <= eventStart || currentStartTime >= eventEnd)
        : currentStartTime >= eventStart && currentStartTime < eventEnd;
      if (overlaps) {
        hasOverlap = true;
        break;
      }
    }

    if (!hasTodayEvents || !hasOverlap) {
      return 'Available';
    }

    // Treat "start provided, end omitted" as a point-in-time availability check.
    // The sidebar uses that shape in Now mode so room rows stay aligned with the
    // map's building-level Opening Soon logic.
    if (!selectedEndDateTime) {
      const openingSoon = getOpeningSoonInfo(room, currentStartTime);
      if (openingSoon) {
        if (meta) meta.openingSoonInfo = openingSoon;
        return 'Opening Soon';
      }
    }

    return 'Unavailable';
  }

  // Get events for the date and with status:1
  const todayAvailability = getBookedBlocks(room, dateToCheck).flatMap((block) => block.events);

  if (todayAvailability.length === 0) {
    return { status: 'Available', reason: 'No Events Today' };
  }

  // Check for overlapping events
  const overlappingEvents = todayAvailability.filter((timeRange) => {
    const eventStartDecimal = parseFloat(timeRange.time_start);
    const eventEndDecimal = parseFloat(timeRange.time_end);

    const eventStart = decimalHoursToDate(currentStartTime, eventStartDecimal);
    const eventEnd = decimalHoursToDate(currentStartTime, eventEndDecimal);

    if (selectedStartDateTime && selectedEndDateTime) {
      // For scheduled time slots, check if the requested time range overlaps with any events
      return !(currentEndTime <= eventStart || currentStartTime >= eventEnd);
    } else {
      // For "now" view, just check if current time falls within event
      return currentStartTime >= eventStart && currentStartTime < eventEnd;
    }
  });

  debugInfo.steps.push({
    step: 'Events',
    totalEvents: todayAvailability.length,
    overlappingEvents: overlappingEvents.length
  });

  debugInfo.events = overlappingEvents.map((event) => ({
    event: event.event_name,
    eventTime: `${event.time_start} - ${event.time_end}`,
    currentTime: currentHour,
    overlaps: true
  }));

  return {
    status: overlappingEvents.length === 0 ? 'Available' : 'Unavailable',
    reason: overlappingEvents.length === 0 ? 'No Conflicts' : 'Conflicting Events',
    debug: debugInfo
  };
}

/**
 * Enhanced classroom availability checker with optional debugging
 * @param {any} room
 * @param {Date | null} [selectedStartDateTime]
 * @param {Date | null} [selectedEndDateTime]
 * @param {boolean} [debug]
 */
export function getClassroomAvailability(
  room,
  selectedStartDateTime = null,
  selectedEndDateTime = null,
  debug = false
) {
  return evaluateClassroomAvailability(room, selectedStartDateTime, selectedEndDateTime, debug, null);
}

/**
 * Checks building availability
 * @param {any[]} classrooms
 * @param {Date | null} [selectedStartDateTime]
 * @param {Date | null} [selectedEndDateTime]
 */
export function getBuildingAvailability(
  classrooms,
  selectedStartDateTime = null,
  selectedEndDateTime = null
) {
  if (!Array.isArray(classrooms) || classrooms.length === 0) {
    return 'No Data';
  }

  let allClosed = true;
  let hasOpeningSoon = false;
  for (const room of classrooms) {
    const status = getClassroomAvailability(room, selectedStartDateTime, selectedEndDateTime);
    if (status === 'Available') return 'Available';
    if (status === 'Opening Soon') hasOpeningSoon = true;
    if (status !== 'Closed') allClosed = false;
  }

  if (hasOpeningSoon) return 'Opening Soon';
  return allClosed ? 'Closed' : 'Unavailable';
}

/**
 * @param {any} room
 * @param {{ startTime?: Date | null, endTime?: Date | null, isNow?: boolean, durationFilter?: number }} [options]
 */
export function getRoomRenderState(
  room,
  { startTime = null, endTime = null, isNow = false, durationFilter = 0 } = {}
) {
  const meta = { now: null, openingSoonInfo: null, libCalCurrentBlock: null, supplementalCurrentBlock: null };
  const rawStatus = evaluateClassroomAvailability(room, startTime, endTime, false, meta);
  let availableHours = 0;
  let availableEndDecimal = null;

  if (isNow && rawStatus === 'Available') {
    const now = meta.now ?? cachedZonedTime(startTime);
    const currentHour = now.getHours() + now.getMinutes() / 60;

    if (isLibCalRoom(room)) {
      const currentBlock = meta.libCalCurrentBlock ?? getLibCalCurrentBlock(room, now);
      if (currentBlock) {
        const range = normalizeLibCalRange(currentBlock.time_start, currentBlock.time_end);
        if (range) {
          const normalizedHour = normalizeLibCalHour(currentHour, range.start);
          availableHours = Math.max(0, range.end - normalizedHour);
          availableEndDecimal = currentBlock.time_end;
        }
      }
    } else if (isSupplementalRoom(room)) {
      const currentBlock = meta.supplementalCurrentBlock ?? getSupplementalAvailableBlocks(room, now).find(
        (block) => currentHour >= block.start && currentHour < block.end
      );
      if (currentBlock) {
        availableHours = Math.max(0, currentBlock.end - currentHour);
        availableEndDecimal = currentBlock.end;
      }
    } else {
      const dateString = cachedDateKey(now);
      let earliestNextStart = OPERATING_END_HOUR;
      const rawTimes = room.availability_times || [];
      for (let i = 0; i < rawTimes.length; i++) {
        const ev = rawTimes[i];
        if (ev.status !== 1 || !matchDatePrefix(ev.date, dateString)) continue;
        const startDecimal = parseFloat(ev.time_start);
        if (Number.isFinite(startDecimal) && startDecimal > currentHour && startDecimal < earliestNextStart) {
          earliestNextStart = startDecimal;
        }
      }
      availableHours = Math.max(0, earliestNextStart - currentHour);
      availableEndDecimal = earliestNextStart;
    }
  }

  const openingSoonInfo =
    isNow && rawStatus === 'Opening Soon'
      ? (meta.openingSoonInfo ?? getOpeningSoonInfo(room, startTime))
      : null;
  const libcalLaterInfo =
    isNow && room?.source === 'libcal' && rawStatus === 'Unavailable'
      ? getLibCalNextAvailableInfo(room, startTime)
      : null;
  const durationMinutes = Math.max(0, Number(durationFilter || 0)) * 60;
  const upcomingAvailableMinutes =
    openingSoonInfo?.availableForMinutes ??
    libcalLaterInfo?.availableForMinutes ??
    0;
  const meetsDurationFilter =
    !isNow ||
    durationFilter <= 0 ||
    (rawStatus === 'Available'
      ? availableHours >= durationFilter
      : upcomingAvailableMinutes >= durationMinutes);

  let filteredStatus = rawStatus;
  if (isNow && durationFilter > 0 && !meetsDurationFilter) {
    filteredStatus = 'Unavailable';
  }

  const displayStatus =
    libcalLaterInfo &&
    !openingSoonInfo &&
    (durationFilter <= 0 || upcomingAvailableMinutes >= durationMinutes)
      ? 'Bookable Later'
      : filteredStatus;
  const availableUntil =
    isNow && filteredStatus === 'Available' && availableEndDecimal != null
      ? formatDecimalHour(availableEndDecimal)
      : null;

  return {
    rawStatus,
    filteredStatus,
    displayStatus,
    availableHours,
    meetsDurationFilter,
    openingSoonInfo,
    libcalLaterInfo,
    availableUntil,
    statusRank: getRoomStatusRank(displayStatus, rawStatus),
  };
}

export function getBuildingRenderState(
  classrooms,
  { startTime = null, endTime = null, isNow = false, durationFilter = 0, sourceFilter = null } = {}
) {
  const rooms = (Array.isArray(classrooms) ? classrooms : []).filter((room) => {
    if (!sourceFilter) return true;
    return sourceFilter.includes(room?.source || 'default');
  });

  if (!rooms.length) {
    return {
      status: 'No Data',
      availableCount: 0,
      totalRooms: 0,
      roomStates: [],
    };
  }

  const roomStates = rooms.map((room) => ({
    room,
    state: getRoomRenderState(room, { startTime, endTime, isNow, durationFilter }),
  }));

  const availableCount = roomStates.filter(
    ({ state }) => state.filteredStatus === 'Available'
  ).length;
  const hasOpeningSoon = roomStates.some(
    ({ state }) => state.displayStatus === 'Opening Soon'
  );
  const allClosed = roomStates.every(({ state }) => state.rawStatus === 'Closed');

  return {
    status: availableCount > 0 ? 'Available' : hasOpeningSoon ? 'Opening Soon' : allClosed ? 'Closed' : 'Unavailable',
    availableCount,
    totalRooms: rooms.length,
    roomStates,
  };
}

/**
 * Returns a formatted time string (e.g. "2:30 PM") indicating when a room's
 * current availability ends, or null if the room isn't currently available.
 * If no more events today, returns "10:00 PM" (closing time).
 */
/**
 * @param {any} room
 * @param {Date | null} [currentDateTime]
 */
export function getAvailableUntil(room, currentDateTime = null) {
  const now = cachedZonedTime(currentDateTime);

  if (isLibCalRoom(room)) {
    const currentBlock = getLibCalCurrentBlock(room, currentDateTime);
    return currentBlock ? formatDecimalHour(currentBlock.time_end) : null;
  }

  if (isSupplementalRoom(room)) {
    const currentHour = now.getHours() + now.getMinutes() / 60;
    const currentBlock = getSupplementalAvailableBlocks(room, now).find(
      (block) => currentHour >= block.start && currentHour < block.end
    );
    return currentBlock ? formatDecimalHour(currentBlock.end) : null;
  }

  // Must be currently available
  const status = getClassroomAvailability(room, currentDateTime, null);
  if (status !== 'Available') return null;

  const currentHour = now.getHours() + now.getMinutes() / 60;
  const dateString = cachedDateKey(now);

  // Find the earliest event starting after the current time (capped at closing)
  let earliestNextStart = OPERATING_END_HOUR;
  const rawTimes = room.availability_times || [];
  for (let i = 0; i < rawTimes.length; i++) {
    const ev = rawTimes[i];
    if (ev.status !== 1 || !matchDatePrefix(ev.date, dateString)) continue;
    const startDecimal = parseFloat(ev.time_start);
    if (Number.isFinite(startDecimal) && startDecimal > currentHour && startDecimal < earliestNextStart) {
      earliestNextStart = startDecimal;
    }
  }

  return formatDecimalHour(earliestNextStart);
}

/**
 * Returns the number of decimal hours the room remains available from the
 * current time, or 0 if unavailable.
 */
/**
 * @param {any} room
 * @param {Date | null} [currentDateTime]
 */
export function getAvailableForHours(room, currentDateTime = null) {
  const now = cachedZonedTime(currentDateTime);

  if (isLibCalRoom(room)) {
    const currentBlock = getLibCalCurrentBlock(room, currentDateTime);
    if (!currentBlock) return 0;
    const currentHour = now.getHours() + now.getMinutes() / 60;
    const range = normalizeLibCalRange(currentBlock.time_start, currentBlock.time_end);
    if (!range) return 0;
    const normalizedHour = normalizeLibCalHour(currentHour, range.start);
    return Math.max(0, range.end - normalizedHour);
  }

  if (isSupplementalRoom(room)) {
    const currentHour = now.getHours() + now.getMinutes() / 60;
    const currentBlock = getSupplementalAvailableBlocks(room, now).find(
      (block) => currentHour >= block.start && currentHour < block.end
    );
    if (!currentBlock) return 0;
    return Math.max(0, currentBlock.end - currentHour);
  }

  const status = getClassroomAvailability(room, currentDateTime, null);
  if (status !== 'Available') return 0;

  const currentHour = now.getHours() + now.getMinutes() / 60;
  const dateString = cachedDateKey(now);

  let earliestNextStart = OPERATING_END_HOUR;
  const rawTimes = room.availability_times || [];
  for (let i = 0; i < rawTimes.length; i++) {
    const ev = rawTimes[i];
    if (ev.status !== 1 || !matchDatePrefix(ev.date, dateString)) continue;
    const startDecimal = parseFloat(ev.time_start);
    if (Number.isFinite(startDecimal) && startDecimal > currentHour && startDecimal < earliestNextStart) {
      earliestNextStart = startDecimal;
    }
  }

  return Math.max(0, earliestNextStart - currentHour);
}

/**
 * Formats a decimal hour (e.g. 14.5) to a time string like "2:30 PM".
 */
function formatDecimalHour(decimal) {
  const hours = Math.floor(decimal);
  const minutes = Math.round((decimal - hours) * 60);
  const totalMinutes = hours * 60 + minutes;
  let label = decimalHourLabelCache.get(totalMinutes);
  if (label !== undefined) return label;
  const wrappedHours = ((Math.floor(totalMinutes / 60) % 24) + 24) % 24;
  const wrappedMinutes = ((totalMinutes % 60) + 60) % 60;
  const period = wrappedHours >= 12 ? 'PM' : 'AM';
  const h12 = wrappedHours % 12 || 12;
  label = `${h12}:${String(wrappedMinutes).padStart(2, '0')} ${period}`;
  if (decimalHourLabelCache.size > 256) decimalHourLabelCache.clear();
  decimalHourLabelCache.set(totalMinutes, label);
  return label;
}
