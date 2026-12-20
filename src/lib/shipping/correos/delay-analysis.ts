/**
 * Pure business-day delay analysis for Correos shipments.
 *
 * Correos reports event dates/times as Spanish wall-clock values
 * (`DD/MM/YYYY` + `HH:mm:ss`). They are converted to real instants using the
 * Europe/Madrid time zone (DST-aware).
 *
 * Claim rule: a shipment is claimable when MORE than `CLAIM_THRESHOLD_BUSINESS_DAYS`
 * weekdays (Mon–Fri) pass between the admission date and the first delivery
 * milestone date (attempt, mailbox availability, recipient availability or
 * actual delivery). Days are counted by Spanish calendar date, excluding the
 * admission day and including the milestone day; Saturdays and Sundays never count.
 * E.g. admission Friday → Monday = 1, Tuesday = 2, Wednesday = 3 (claimable).
 */

export const SPAIN_TIME_ZONE = 'Europe/Madrid';
export const CLAIM_THRESHOLD_BUSINESS_DAYS = 2;

export const CLAIM_ELIGIBILITY = {
  YES: 'YES',
  NO: 'NO',
  /** > 2 business days since admission and still no qualifying delivery event: manual review. */
  PENDING_NO_DELIVERY: 'PENDING - NO DELIVERY EVENT',
  /** <= 2 business days since admission and no qualifying delivery event yet. */
  PENDING_IN_TRANSIT: 'PENDING - IN TRANSIT',
  ERROR_MISSING_ADMISSION: 'ERROR - MISSING ADMISSION',
  ERROR_TRACKING_API: 'ERROR - TRACKING API',
} as const;

export type ClaimEligibility = (typeof CLAIM_ELIGIBILITY)[keyof typeof CLAIM_ELIGIBILITY];

export type DeliveryMilestoneType = 'DELIVERY_ATTEMPT' | 'POSTAL_MAILBOX' | 'AVAILABLE_FOR_PICKUP' | 'DELIVERED';

/** Shape of a Correos tracking event. Every field may be missing or null. */
export interface CorreosTrackingEvent {
  eventDate?: string | null;
  eventTime?: string | null;
  desPhase?: string | null;
  colour?: string | null;
  summaryText?: string | null;
  extendedText?: string | null;
}

export interface CorreosTimestamp {
  /** Exact instant (UTC). */
  instant: Date;
  /** Spanish wall-clock time as `YYYY-MM-DDTHH:mm:ss` (no offset). */
  local: string;
}

export interface ShipmentDelayAnalysis {
  eligibility: ClaimEligibility;
  admission: CorreosTimestamp | null;
  milestone: (CorreosTimestamp & { type: DeliveryMilestoneType }) | null;
  /** Admission → milestone, or admission → `now` when no milestone exists. */
  elapsedMs: number | null;
  /** Weekdays counted over the same span (see module docs). */
  businessDaysElapsed: number | null;
  note: string | null;
}

interface EventCriteria {
  desPhase?: string;
  colour?: string;
  summaryText?: string;
  extendedText?: string;
}

const ADMISSION_CRITERIA: EventCriteria = {
  summaryText: 'Admitido.',
  extendedText: 'El envío ha tenido admisión en origen.',
};

const PRE_REGISTER_CRITERIA: EventCriteria = {
  desPhase: 'PRE-ADMISIÓN',
  summaryText: 'Prerregistrado',
};

const MILESTONE_CRITERIA: ReadonlyArray<{ type: DeliveryMilestoneType; criteria: EventCriteria }> = [
  {
    type: 'DELIVERY_ATTEMPT',
    criteria: { desPhase: 'EN ENTREGA', colour: 'V', summaryText: 'Realizado intento de entrega' },
  },
  {
    type: 'POSTAL_MAILBOX',
    criteria: {
      desPhase: 'EN ENTREGA',
      colour: 'V',
      summaryText: 'En apartado postal',
      extendedText: 'Envío a disposición del destinatario en su apartado postal',
    },
  },
  {
    type: 'AVAILABLE_FOR_PICKUP',
    criteria: { summaryText: 'A disposición del destinatario' },
  },
  {
    type: 'DELIVERED',
    criteria: {
      desPhase: 'ENTREGADO',
      colour: 'V',
      summaryText: 'Entregado',
      extendedText: 'Envío entregado al destinatario o autorizado',
    },
  },
];

// NFC so precomposed and decomposed accents ("í" vs "i\u0301") compare equal.
function normalizeText(value: unknown): string | null {
  return typeof value === 'string' ? value.normalize('NFC').trim() : null;
}

function matchesCriteria(event: CorreosTrackingEvent, criteria: EventCriteria): boolean {
  return (Object.keys(criteria) as Array<keyof EventCriteria>).every(
    (field) => normalizeText(event[field]) === criteria[field]!.normalize('NFC')
  );
}

export function isAdmissionEvent(event: CorreosTrackingEvent): boolean {
  return matchesCriteria(event, ADMISSION_CRITERIA);
}

export function isPreRegisterEvent(event: CorreosTrackingEvent): boolean {
  return matchesCriteria(event, PRE_REGISTER_CRITERIA);
}

export function getMilestoneType(event: CorreosTrackingEvent): DeliveryMilestoneType | null {
  return MILESTONE_CRITERIA.find(({ criteria }) => matchesCriteria(event, criteria))?.type ?? null;
}

const zoneFormatters = new Map<string, Intl.DateTimeFormat>();

function zonedParts(instantMs: number, timeZone: string) {
  let formatter = zoneFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    zoneFormatters.set(timeZone, formatter);
  }
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date(instantMs)).map((part) => [part.type, part.value])
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
  };
}

function zoneOffsetMs(instantMs: number, timeZone: string): number {
  const p = zonedParts(instantMs, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return asUtc - Math.floor(instantMs / 1000) * 1000;
}

/**
 * Converts a wall-clock time in `timeZone` to the corresponding instant.
 * Non-existent times (spring-forward gap) shift forward by the DST delta;
 * ambiguous times (fall-back overlap) resolve to the later occurrence.
 */
export function zonedWallClockToInstant(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  second: number,
  timeZone: string = SPAIN_TIME_ZONE
): Date {
  const wallMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const firstOffset = zoneOffsetMs(wallMs, timeZone);
  const candidate = wallMs - firstOffset;
  const secondOffset = zoneOffsetMs(candidate, timeZone);
  return new Date(secondOffset === firstOffset ? candidate : wallMs - secondOffset);
}

const DATE_PATTERN = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const TIME_PATTERN = /^(\d{2}):(\d{2})(?::(\d{2}))?$/;
const pad = (value: number) => String(value).padStart(2, '0');

/** Parses Correos `DD/MM/YYYY` + `HH:mm:ss` (Spanish time). Returns null when invalid. */
export function parseCorreosTimestamp(
  eventDate: unknown,
  eventTime: unknown
): CorreosTimestamp | null {
  if (typeof eventDate !== 'string' || typeof eventTime !== 'string') return null;
  const dateMatch = DATE_PATTERN.exec(eventDate.trim());
  const timeMatch = TIME_PATTERN.exec(eventTime.trim());
  if (!dateMatch || !timeMatch) return null;

  const [day, month, year] = [Number(dateMatch[1]), Number(dateMatch[2]), Number(dateMatch[3])];
  const [hour, minute, second] = [
    Number(timeMatch[1]),
    Number(timeMatch[2]),
    Number(timeMatch[3] ?? '0'),
  ];
  if (hour > 23 || minute > 59 || second > 59) return null;
  const calendarCheck = new Date(Date.UTC(year, month - 1, day));
  if (
    calendarCheck.getUTCFullYear() !== year ||
    calendarCheck.getUTCMonth() !== month - 1 ||
    calendarCheck.getUTCDate() !== day
  ) {
    return null;
  }

  return {
    instant: zonedWallClockToInstant(year, month, day, hour, minute, second),
    local: `${year}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}:${pad(second)}`,
  };
}

/** Spanish calendar date (`YYYY-MM-DD`) of an instant. */
export function toSpainLocalDate(instant: Date): string {
  const p = zonedParts(instant.getTime(), SPAIN_TIME_ZONE);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}

const DAY_MS = 24 * 60 * 60 * 1000;

function dayNumber(localDate: string): number {
  const [year, month, day] = localDate.slice(0, 10).split('-').map(Number);
  return Date.UTC(year, month - 1, day) / DAY_MS;
}

/**
 * Counts weekdays (Mon–Fri) after `fromLocalDate` up to and including
 * `toLocalDate`. Accepts `YYYY-MM-DD` or `YYYY-MM-DDTHH:mm:ss` values.
 */
export function countBusinessDaysBetween(fromLocalDate: string, toLocalDate: string): number {
  const end = dayNumber(toLocalDate);
  let count = 0;
  for (let day = dayNumber(fromLocalDate) + 1; day <= end; day += 1) {
    const weekday = new Date(day * DAY_MS).getUTCDay();
    if (weekday !== 0 && weekday !== 6) count += 1;
  }
  return count;
}

/**
 * Applies the business-day claim rules to a shipment's events.
 * The earliest admission and the earliest qualifying milestone at/after it are used.
 */
export function analyzeShipmentEvents(
  events: ReadonlyArray<CorreosTrackingEvent>,
  now: Date
): ShipmentDelayAnalysis {
  let admission: CorreosTimestamp | null = null;
  let sawInvalidAdmission = false;

  for (const event of events) {
    if (!isAdmissionEvent(event)) continue;
    const timestamp = parseCorreosTimestamp(event.eventDate, event.eventTime);
    if (!timestamp) {
      sawInvalidAdmission = true;
      continue;
    }
    if (!admission || timestamp.instant < admission.instant) admission = timestamp;
  }

  if (!admission) {
    return {
      eligibility: CLAIM_ELIGIBILITY.ERROR_MISSING_ADMISSION,
      admission: null,
      milestone: null,
      elapsedMs: null,
      businessDaysElapsed: null,
      note: sawInvalidAdmission
        ? 'Admission event has an invalid date/time.'
        : events.length === 0
          ? 'Correos returned no tracking events.'
          : 'No admission event ("Admitido.") found.',
    };
  }

  let milestone: ShipmentDelayAnalysis['milestone'] = null;
  for (const event of events) {
    const type = getMilestoneType(event);
    if (!type) continue;
    const timestamp = parseCorreosTimestamp(event.eventDate, event.eventTime);
    if (!timestamp || timestamp.instant < admission.instant) continue;
    if (!milestone || timestamp.instant < milestone.instant) milestone = { ...timestamp, type };
  }

  if (!milestone) {
    const elapsedMs = now.getTime() - admission.instant.getTime();
    const businessDaysElapsed = countBusinessDaysBetween(admission.local, toSpainLocalDate(now));
    const overdue = businessDaysElapsed > CLAIM_THRESHOLD_BUSINESS_DAYS;
    return {
      eligibility: overdue
        ? CLAIM_ELIGIBILITY.PENDING_NO_DELIVERY
        : CLAIM_ELIGIBILITY.PENDING_IN_TRANSIT,
      admission,
      milestone: null,
      elapsedMs,
      businessDaysElapsed,
      note: overdue
        ? 'More than 2 business days since admission without a delivery attempt or delivery. Review manually.'
        : null,
    };
  }

  const businessDaysElapsed = countBusinessDaysBetween(admission.local, milestone.local);
  return {
    eligibility:
      businessDaysElapsed > CLAIM_THRESHOLD_BUSINESS_DAYS ? CLAIM_ELIGIBILITY.YES : CLAIM_ELIGIBILITY.NO,
    admission,
    milestone,
    elapsedMs: milestone.instant.getTime() - admission.instant.getTime(),
    businessDaysElapsed,
    note: null,
  };
}
