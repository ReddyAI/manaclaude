import { fileDate, fileSpan } from '../fileDates';

it('gives the year of a date when it is not this one', () => {
  expect(fileDate('2026-10-03')).toBe('Oct 3');
  expect(fileDate('2019-10-03')).toBe('Oct 3, 2019');
  expect(fileSpan('2025-12-01', '2026-01-31')).toBe('Dec 1, 2025 to Jan 31');
  expect(fileSpan('2026-10-03', '2026-10-03')).toBe('Oct 3');
});
