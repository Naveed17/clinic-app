/**
 * For long lists read with plain SQL. Prisma builds an object for every date and price, which takes
 * seconds for thousands of rows; these columns come as plain numbers.
 */

/** A date column as milliseconds, whether it was saved as a number or as text. */
export const msOf = (column: string): string =>
  `CASE typeof(${column}) WHEN 'text' THEN ROUND((julianday(${column}) - 2440587.5) * 86400000.0) ELSE CAST(${column} AS REAL) END`;

/** A money column as a number. */
export const amountOf = (column: string): string => `CAST(${column} AS REAL)`;
