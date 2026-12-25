interface Dated {
  date: string;
}

const byDate = (a: Dated, b: Dated) => a.date.localeCompare(b.date);

/**
 * Pairs each of the first with one of the second that fits it, every one used
 * once. Where several fit, they pair up in the order of their dates.
 */
export function pairInOrder<A extends Dated, B extends Dated>(
  first: readonly A[],
  second: readonly B[],
  fits: (a: A, b: B) => boolean,
): [A, B][] {
  const free = [...second].sort(byDate);
  return [...first].sort(byDate).flatMap((a): [A, B][] => {
    const i = free.findIndex((b) => fits(a, b));
    return i < 0 ? [] : [[a, free.splice(i, 1)[0]!]];
  });
}
