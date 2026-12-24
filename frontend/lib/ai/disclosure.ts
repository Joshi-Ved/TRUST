/**
 * Sponsorship disclosure check. A rule, not a model: whether "#ad" is present has one right answer. Follows the FTC's
 * guidance that a disclosure must be clear and hard to miss, so one buried at the end does not count as prominent.
 */
const CLEAR = /(^|[^\w#])(#ad|#advertisement|#sponsored|ad:|advertisement|sponsored|paid partnership|paid promotion)(?=$|[^\w])/i;
const VAGUE = /(^|[^\w])(#sp|#spon|#collab|#partner|#ambassador|thanks to)(?=$|[^\w])/i;
const NEAR_START = 140; // roughly what shows before "more" on a phone

export interface Disclosure {
  ok: boolean;
  detail: string;
}

/** Whether a text says it is sponsored, clearly and near its start. `detail` explains the answer to the creator. */
export function checkDisclosure(text: string): Disclosure {
  const at = text.search(CLEAR);
  if (at < 0) {
    return VAGUE.test(text)
      ? { ok: false, detail: "Tags like #sp or #collab are too vague. Use #ad or say it is sponsored." }
      : { ok: false, detail: "Nothing says this is sponsored. Add #ad near the start." };
  }
  if (at > NEAR_START) return { ok: false, detail: "The disclosure comes too late. Move #ad to the first line so people see it before they tap “more”." };
  return { ok: true, detail: "The sponsorship is disclosed near the start." };
}

/** Puts #ad at the front unless the text already discloses clearly near its start. */
export const withDisclosure = (text: string) => (checkDisclosure(text).ok ? text : `#ad ${text.trimStart()}`);
