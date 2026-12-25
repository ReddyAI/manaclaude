import type { Evidence } from './shop';

/**
 * How a page is built, without what it says: letters become "a", digits "9".
 * Copied by the person when a shop changed its pages, so the reader can be
 * fixed without seeing anyone's orders.
 */
const MAX = 40_000;
/** Lists repeat themselves; the first few entries show how they are built. */
const REPEATS = 3;

export function outlineOf(evidence: Evidence, max = MAX): string {
  const lines: string[] = [];
  let size = 0;
  const add = (depth: number, text: string): boolean => {
    const line = `${' '.repeat(Math.min(depth, 30))}${text}`;
    size += line.length + 1;
    if (size > max) return false;
    lines.push(line);
    return true;
  };
  if (evidence instanceof Document) outlineElement(mainPart(evidence), 0, add);
  else outlineJson(evidence, 0, '', add);
  return lines.join('\n');
}

type Add = (depth: number, text: string) => boolean;

const shape = (text: string) =>
  text
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60)
    .replace(/\p{Lu}/gu, 'A')
    .replace(/\p{L}/gu, (c) => (c === 'A' ? c : 'a'))
    .replace(/\d/g, '9');

function mainPart(doc: Document): Element {
  return (
    doc.querySelector(
      '#orderDetails, #ordersContainer, #odp-main-section, .js-yo-container, .pmts-portal-component, main, #a-page',
    ) ?? doc.body
  );
}

const SKIPPED = 'script, style, noscript, svg, link, meta, iframe';

function outlineElement(el: Element, depth: number, add: Add): boolean {
  const own = [...el.childNodes]
    .filter((n) => n.nodeType === 3)
    .map((n) => shape(n.textContent ?? ''))
    .filter(Boolean)
    .join(' ');
  if (!add(depth, `${nameOf(el)}${own ? ` "${own}"` : ''}`)) return false;
  let same = 0;
  let before = '';
  for (const child of el.children) {
    if (child.matches(SKIPPED)) continue;
    const name = nameOf(child);
    same = name === before ? same + 1 : 0;
    before = name;
    if (same < REPEATS && !outlineElement(child, depth + 1, add)) return false;
  }
  return true;
}

/** Tag, id, classes and the few attributes the readers go by. Digits are hidden: they can be an order's. */
function nameOf(el: Element): string {
  const part = (name: string, mark: string) => {
    const value = el.getAttribute(name);
    return value ? mark + value.trim().replace(/\s+/g, '.').replace(/\d/g, '9') : '';
  };
  const attribute = (name: string) => {
    const value = el.getAttribute(name);
    return value ? `[${name}=${value.replace(/\d/g, '9').slice(0, 60)}]` : '';
  };
  return (
    el.tagName.toLowerCase() +
    part('id', '#') +
    part('class', '.') +
    attribute('data-component') +
    attribute('data-testid') +
    (el.tagName === 'INPUT' ? attribute('name') : '')
  );
}

function outlineJson(value: unknown, depth: number, key: string, add: Add): boolean {
  const label = key ? `${key.replace(/\d/g, '9')}: ` : '';
  if (Array.isArray(value)) {
    if (!add(depth, `${label}list of ${value.length}`)) return false;
    return value.slice(0, REPEATS).every((v) => outlineJson(v, depth + 1, '-', add));
  }
  if (value && typeof value === 'object') {
    if (!add(depth, `${label}{`)) return false;
    return Object.entries(value).every(([k, v]) => outlineJson(v, depth + 1, k, add));
  }
  const kind = value === null ? 'null' : typeof value;
  return add(depth, `${label}${typeof value === 'string' ? `"${shape(value)}"` : kind}`);
}
