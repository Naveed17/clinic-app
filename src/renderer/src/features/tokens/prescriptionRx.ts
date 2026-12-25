import type { PrescriptionMedicine } from '@/types/token';

const RX_HEADER = 'Prescribed Medications:';
const DEFAULT_ADVICE =
  '<p><strong>General Advice:</strong></p><ul><li>Take medications as advised by your doctor.</li><li>Follow up if symptoms persist or worsen.</li></ul>';

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function convertWordsToDigits(text: string): string {
  return text
    .replace(/\bthree\s+times\s+daily\b/gi, '3 times daily')
    .replace(/\btwo\s+times\s+daily\b/gi, '2 times daily')
    .replace(/\btwice\s+daily\b/gi, '2 times daily')
    .replace(/\bfour\s+times\s+daily\b/gi, '4 times daily')
    .replace(/\bone\s+time\s+daily\b/gi, '1 time daily')
    .replace(/\bonce\s+daily\b/gi, '1 time daily')
    .replace(/\bthree\s+tablets?\b/gi, '3 tablets')
    .replace(/\btwo\s+tablets?\b/gi, '2 tablets')
    .replace(/\bone\s+tablet\b/gi, '1 tablet')
    .replace(/\bthree\s+days\b/gi, '3 days')
    .replace(/\btwo\s+days\b/gi, '2 days')
    .replace(/\bone\s+day\b/gi, '1 day')
    .replace(/\bfive\s+days\b/gi, '5 days')
    .replace(/\bseven\s+days\b/gi, '7 days')
    .replace(/\bten\s+days\b/gi, '10 days')
    .replace(/\bfourteen\s+days\b/gi, '14 days');
}

/** "1-0-1" of a syrup is not a tablet. */
function doseUnit(name: string): string {
  if (/\b(syr|syp|syrup|susp|suspension|drops?|inj|injection|cream|gel|ointment|lotion|inhaler|spray|sachets?|solution)\b/i.test(name)) return 'dose';
  return /\b(cap|caps|capsules?)\b/i.test(name) ? 'capsule' : 'tablet';
}

export function dosageText(m: PrescriptionMedicine): string {
  const dosage = m.dosage.trim();
  const d = dosage.toLowerCase().replace(/\+/g, '-');
  const one = `1 ${doseUnit(m.name)}`;
  const known: Record<string, string> = {
    '1-0-1': `${one} 2 times daily (morning & night)`,
    '1-1-1': `${one} 3 times daily (morning, afternoon & night)`,
    '1-0-0': `${one} 1 time daily in the morning`,
    '0-0-1': `${one} 1 time daily at bedtime`,
    bd: `${one} 2 times daily`,
    tds: `${one} 3 times daily`,
    od: `${one} 1 time daily`,
    '1 tab bd': '1 tablet 2 times daily',
    '1 tab tds': '1 tablet 3 times daily',
    '1 tab od': '1 tablet 1 time daily',
    sos: 'as needed for pain or fever',
  };
  const dose = known[d] ?? dosage;
  let when = m.instructions.trim();
  // "at bedtime" is already said by 0-0-1.
  if (when && dose.toLowerCase().endsWith(when.toLowerCase())) when = '';
  // "After meals" reads on in the sentence.
  if (dose && /^(after|before|with|at)\b/i.test(when)) when = when[0].toLowerCase() + when.slice(1);
  const duration = m.duration.trim().replace(/^for\s+/i, '');
  return convertWordsToDigits([dose, when, duration && `for ${duration}`].filter(Boolean).join(' '));
}

const words = (text: string): string => ` ${text.toLowerCase().replace(/(\d)\s+(mg|ml|mcg|g)\b/g, '$1$2').replace(/[^a-z0-9.%]+/g, ' ').trim()} `;
const medicineKey = (name: string): string => words(name.replace(/^(?:tab|cap|syr|syp|inj|tablet|capsule|syrup|injection)\b\.?\s*/i, ''));
const isBlank = (nodes: Element[]): boolean => nodes.every((n) => !(n.textContent ?? '').trim());
const html = (nodes: Element[]): string => (isBlank(nodes) ? '' : nodes.map((n) => n.outerHTML).join(''));
const isAdvice = (n: Element): boolean => /^(general )?advice\b/i.test((n.textContent ?? '').trim()) && Boolean(n.querySelector('strong,b'));

/**
 * Which line belongs to which medicine. The whole name has to be there, and longer names choose
 * first: "Panadol" must not take the line of "Panadol Extra".
 */
function linesOf(meds: PrescriptionMedicine[], items: Element[]): Map<PrescriptionMedicine, Element> {
  const free = new Set(items);
  const found = new Map<PrescriptionMedicine, Element>();
  for (const med of [...meds].sort((a, b) => medicineKey(b.name).length - medicineKey(a.name).length)) {
    const key = medicineKey(med.name);
    if (!key.trim()) continue;
    const item = [...free].find((li) => words(li.textContent ?? '').includes(key));
    if (!item) continue;
    free.delete(item);
    found.set(med, item);
  }
  return found;
}

/** The pad in three parts: what stands before the medicine list, the list, and what follows. */
function split(source: string): { before: Element[]; items: Element[]; after: Element[]; hasList: boolean } {
  const nodes = [...new DOMParser().parseFromString(source, 'text/html').body.children];
  const head = nodes.findIndex((n) => (n.textContent ?? '').trim().toLowerCase() === RX_HEADER.toLowerCase());
  if (head >= 0) {
    const list = nodes[head + 1];
    const isList = list?.tagName === 'UL' || list?.tagName === 'OL';
    return { before: nodes.slice(0, head), items: isList ? [...list.children] : [], after: nodes.slice(head + (isList ? 2 : 1)), hasList: true };
  }
  const advice = nodes.findIndex(isAdvice);
  const cut = advice >= 0 ? advice : nodes.length;
  return { before: nodes.slice(0, cut), items: [], after: nodes.slice(cut), hasList: false };
}

const sameMedicine = (a: PrescriptionMedicine, b: PrescriptionMedicine): boolean =>
  (['name', 'dosage', 'duration', 'instructions'] as const).every((k) => a[k].trim() === b[k].trim());

/**
 * Writes the medicines into the pad. Whatever the doctor typed on the pad stays; a line is kept as it
 * is only while its medicine has not changed, so the paper never shows an old dose.
 */
export function medicinesToPadHtml(
  current: string,
  before: PrescriptionMedicine[],
  next: PrescriptionMedicine[],
  aiHtml?: string,
): string {
  const pad = split(current);
  const oldLines = linesOf(before, pad.items);
  const typedLines = pad.items.filter((li) => ![...oldLines.values()].includes(li) && (li.textContent ?? '').trim());

  let aiLines = new Map<PrescriptionMedicine, Element>();
  let aiAdvice = '';
  if (aiHtml) {
    const nodes = [...new DOMParser().parseFromString(aiHtml, 'text/html').body.children];
    const at = nodes.findIndex(isAdvice);
    const list = at >= 0 ? nodes.slice(0, at) : nodes;
    aiLines = linesOf(next, list.flatMap((n) => [...n.querySelectorAll('li')]));
    aiAdvice = at >= 0 ? html(nodes.slice(at)) : '';
  }

  const lines = next.map((med) => {
    const ai = aiLines.get(med);
    if (ai) return convertWordsToDigits(ai.outerHTML);
    const old = before.find((b) => sameMedicine(b, med) && oldLines.has(b));
    if (old) {
      const line = oldLines.get(old)!.outerHTML;
      oldLines.delete(old);
      return line;
    }
    const details = dosageText(med);
    return `<li><strong>${escapeHtml(med.name.trim())}</strong>${details ? ` — ${escapeHtml(details)}.` : ''}</li>`;
  });
  lines.push(...typedLines.map((li) => li.outerHTML));

  let after = html(pad.after);
  const untouched = !after || after.replace(/<[^>]*>/g, '') === DEFAULT_ADVICE.replace(/<[^>]*>/g, '');
  if (aiAdvice) after = untouched ? aiAdvice : `${after}${aiAdvice}`;
  else if (!after && !pad.hasList && next.length > 0) after = DEFAULT_ADVICE;

  const list = lines.length > 0 ? `<p><strong>${RX_HEADER}</strong></p><ul>${lines.join('')}</ul>` : '';
  return `${html(pad.before)}${list}${after}` || '<p></p>';
}
