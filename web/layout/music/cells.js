// A cell holds the events that start together on one staff: one event, or one
// for each voice. It decides where heads, accidentals and dots go, so that
// nothing overlaps. Lengths are staff spaces from the origin of the column.
import font from "../../data/music-font.js";
import {ORNAMENTS} from "../../model/document.js";

const {defaults, glyphs} = font;
export const STEM = defaults.stemThickness;
export const MIDDLE = 4;   // staff position of the middle line
const ACCIDENTAL_GAP = 0.22, DOT_GAP = 0.35, DOT_STEP = glyphs.augmentationDot.bbox[2] + 0.2;
const FLAG_GAP = 0.3;      // the tail of a flag needs more air than a head
const VOICE_GAP = 0.15;    // between heads of voices that cannot share a column
export const GRACE_SIZE = 0.65;
const GRACE_GAP = 0.35;    // between grace notes, and before the main one
const ORNAMENT_REACH = Math.max(...["Trill", "ShortTrill", "Mordent"].map(name => glyphs[`ornament${name}`].bbox[2])) / 2 - glyphs.noteheadBlack.bbox[2] / 2;
const RESTS = {"2/1": "restDoubleWhole", "1/1": "restWhole", "1/2": "restHalf", "1/4": "restQuarter",
  "1/8": "rest8th", "1/16": "rest16th", "1/32": "rest32nd", "1/64": "rest64th", "1/128": "rest128th", "1/256": "rest256th"};

const headName = ([n, d]) => n === 2 ? "noteheadDoubleWhole" : d === 1 ? "noteheadWhole"
  : d === 2 ? "noteheadHalf" : "noteheadBlack";
const dotsWidth = ({dots}) => dots ? DOT_GAP + dots * DOT_STEP - 0.2 : 0;
const pointsDown = event => (event.stem ?? event.forced) === "down";

// Heads of one event around its own origin. Two notes a step apart cannot
// share a side of the stem.
function planHeads(event) {
  const name = headName(event.base), width = glyphs[name].bbox[2];
  const down = pointsDown(event);
  const ordered = down ? event.notes.toReversed() : event.notes;
  let displaced = false;
  const heads = ordered.map((note, i) => {
    displaced = i > 0 && Math.abs(note.position - ordered[i - 1].position) === 1 && !displaced;
    return {note, x: displaced ? (down ? -1 : 1) * (width - STEM) : 0};
  });
  return {event, name, width, heads, shift: 0};
}
const leftOf = plan => Math.min(...plan.heads.map(head => head.x));
const rightOf = plan => Math.max(...plan.heads.map(head => head.x)) + plan.width;
function move(plan, shift) {
  plan.shift = shift;
  for (const head of plan.heads) head.x += shift;
}

// Places the heads of two voices side by side where they would collide.
function separate(upper, lower) {
  const distance = upper.event.notes[0].position - lower.event.notes.at(-1).position;
  if (distance >= 2) return;
  if (distance === 0 && upper.name === lower.name && upper.event.dots === lower.event.dots) return;   // one head serves both
  if (distance === 1) move(lower, rightOf(upper) - STEM - leftOf(lower));      // the stems meet
  else if (distance === 0) move(lower, rightOf(upper) + VOICE_GAP - leftOf(lower));
  else move(upper, rightOf(lower) + VOICE_GAP - leftOf(upper));                // crossed voices
}

// Rests of two voices leave the middle, and move further from notes that
// sound with them. A rest stands on an even position, a line.
function restPosition(event, others) {
  if (!event.forced) return MIDDLE;
  const whole = event.measureRest || (event.base[0] === 1 && event.base[1] === 1);
  const [, bottom, , top] = whole ? [0, 0, 0, 0] : glyphs[RESTS[event.base.join("/")] ?? "rest256th"].bbox;
  // Half the height of the sign, and a space; more for the signs with many hooks.
  const reach = whole ? 3 : Math.max(5, Math.ceil((event.forced === "up" ? -bottom : top) * 2) + 2);
  const even = (value, direction) => value % 2 === 0 ? value : value + direction;
  const positions = others.flatMap(other => other.notes.map(note => note.position));
  return event.forced === "up"
    ? Math.max(whole ? 6 : 8, even(Math.max(...positions, -9) + reach, 1))
    : Math.min(0, even(Math.min(...positions, 17) - (whole ? 4 : reach), -1));
}

// Grace notes in a row: each with its plan and x from the start of the row.
export function planGraces(events) {
  let x = 0;
  const row = events.map(event => {
    const {plans: [plan], left, right} = planCell([event]);
    const at = x + left * GRACE_SIZE;
    x = at + right * GRACE_SIZE + GRACE_GAP;
    return {event, plan, x: at};
  });
  return {row, width: x};
}

// Grace notes of two voices that would touch stand one row before the other.
function standAside(upper, lower) {
  const positions = ({row}) => row.flatMap(({event}) => event.notes.map(note => note.position));
  if (!upper.row.length || !lower.row.length || Math.min(...positions(upper)) - Math.max(...positions(lower)) > 2) return;
  upper.width += lower.width;
}

// Returns {plans, left, right}: one plan for each event, and how far the cell
// reaches on both sides of its origin.
export function planCell(events) {
  const sounding = events.filter(event => event.notes.length).map(planHeads);
  if (sounding.length === 2) separate(...sounding);
  let left = 0, right = 0;

  // Accidentals of all voices share their columns, from the top down.
  const accidentals = [], columns = [];
  const marked = sounding.flatMap(plan => plan.heads.map(({note}) => ({plan, note}))).filter(({note}) => note.accidental)
    .sort((a, b) => b.note.position - a.note.position);
  for (const item of marked) {
    const [, bottom, , top] = glyphs[item.note.accidental].bbox;
    const height = item.note.position / 2;       // in spaces from the bottom line
    let column = columns.findIndex(free => height + top <= free);
    if (column < 0) column = columns.length;
    columns[column] = height + bottom - 0.05;    // what is free below this sign
    accidentals.push({...item, column});
  }
  if (sounding.length) {
    // Ledger lines reach beyond the heads on both sides.
    const ledger = sounding.some(({event: {notes}}) => notes[0].position < -1 || notes.at(-1).position > 9);
    const reach = ledger ? defaults.legerLineExtension : 0;
    left = -Math.min(...sounding.map(leftOf)) + reach;
    right = Math.max(...sounding.map(rightOf)) + reach;
  }
  const columnX = columns.map((_, column) => {
    left += ACCIDENTAL_GAP + Math.max(...accidentals.filter(item => item.column === column)
      .map(({note}) => glyphs[note.accidental].bbox[2]));
    return -left;
  });

  const headsRight = Math.max(0, ...sounding.map(rightOf));
  for (const plan of sounding) {
    const {event} = plan, down = pointsDown(event);
    plan.stemX = plan.shift + (down ? STEM / 2 : plan.width - STEM / 2);
    plan.flag = event.flags && !event.beam
      ? `flag${2 ** (event.flags + 2)}${event.flags === 3 ? "nd" : "th"}${down ? "Down" : "Up"}` : null;
    const flagRight = plan.flag ? plan.stemX - STEM / 2 + glyphs[plan.flag].bbox[2] : 0;
    const dotsFrom = event.dots && !down ? Math.max(headsRight, flagRight) : headsRight;
    plan.dots = Array.from({length: event.dots}, (_, i) => dotsFrom + DOT_GAP + i * DOT_STEP);
    // Dots of notes on a line move to the space above, or below for the lower
    // of two voices. A shared head keeps one dot.
    const lower = event.forced === "down" && sounding.length === 2 && sounding[0].event.notes[0].position !== event.notes.at(-1).position;
    plan.dotRows = [...new Set(event.notes.map(({position}) => position % 2 ? position : position + (lower ? -1 : 1)))];
    plan.accidentals = accidentals.filter(item => item.plan === plan).map(({note, column}) => ({note, x: columnX[column]}));
    right = Math.max(right, dotsFrom + dotsWidth(event), plan.flag ? flagRight + FLAG_GAP : 0);
  }

  const silent = events.filter(event => !event.notes.length);
  const same = silent.length === 2 && silent[0].base.join() === silent[1].base.join() && silent[0].dots === silent[1].dots;
  const plans = events.map(event => {
    const sound = sounding.find(plan => plan.event === event);
    if (sound) return sound;
    const name = RESTS[event.measureRest ? "1/1" : event.base.join("/")] ?? "rest256th";
    const width = glyphs[name].bbox[2];
    // Two equal rests become one, in the middle.
    const position = same ? MIDDLE : restPosition(event, events.filter(other => other !== event));
    const dots = Array.from({length: event.dots}, (_, i) => width + DOT_GAP + i * DOT_STEP);
    right = Math.max(right, width + dotsWidth(event));
    return {event, name, width, dots, position, omitted: same && event === silent[1]};
  });
  for (const plan of plans) plan.right = right;
  // An ornament over the note is wider than the head.
  if (sounding.some(({event: {event, grace}}) => grace?.length && event.articulations?.some(name => ORNAMENTS.includes(name)))) left = Math.max(left, ORNAMENT_REACH);
  // Grace notes stand before everything else, or after it.
  const small = sounding.map(({event}) => ({before: planGraces(event.grace ?? []), after: planGraces(event.after ?? [])}));
  for (const side of ["before", "after"]) if (small.length === 2) standAside(...small.map(item => item[side]));
  const [before, after] = ["before", "after"].map(side => Math.max(0, ...small.map(item => item[side].width)));
  sounding.forEach((plan, i) => { plan.graces = small[i]; plan.gracesFrom = -left - small[i].before.width; });
  left += before;
  right += after && after + GRACE_GAP;
  return {plans, left, right};
}

export const planEvent = event => planCell([event]).plans[0];

// A whole-measure rest stands in the middle of the measure, clear of
// everything that the other voice has there.
export function planMeasureRest(event, others) {
  const plan = planEvent(event);
  return {...plan, position: restPosition(event, others)};
}
