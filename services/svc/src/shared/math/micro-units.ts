/**
 * Exact integer micro-unit arithmetic matching `@redbricksoftware/token-svc`.
 * 1 unit (credit, token unit, or cent) = 1_000_000 micro-units (zero IEEE-754 float drift).
 */
export const MICRO_SCALE = 1_000_000n;

export function parseDecimalToMicro(input: string | number): bigint {
  const raw = String(input).trim();
  if (!/^-?\d+(?:\.\d+)?$/.test(raw)) {
    throw new Error(`Invalid decimal value for micro-unit conversion: "${raw}"`);
  }
  const negative = raw.startsWith('-');
  const unsigned = negative ? raw.slice(1) : raw;
  const [whole, frac = ''] = unsigned.split('.');
  const fracPadded = (frac + '000000').slice(0, 6);
  const value = BigInt(whole) * MICRO_SCALE + BigInt(fracPadded);
  return negative ? -value : value;
}

export function formatMicroToDecimal(micro: bigint, maxDecimals = 2): string {
  const negative = micro < 0n;
  const abs = negative ? -micro : micro;
  const whole = abs / MICRO_SCALE;
  const frac = String(abs % MICRO_SCALE).padStart(6, '0').slice(0, maxDecimals);
  const trimmed = maxDecimals > 0 ? frac.replace(/0+$/, '') : '';
  const sign = negative ? '-' : '';
  return trimmed ? `${sign}${whole}.${trimmed}` : `${sign}${whole}`;
}

/** Half-up integer division for bigint values. */
export function roundDiv(numerator: bigint, denominator: bigint): bigint {
  if (denominator === 0n) {
    throw new Error('Division by zero in roundDiv.');
  }
  const neg = (numerator < 0n) !== (denominator < 0n);
  const absNum = numerator < 0n ? -numerator : numerator;
  const absDen = denominator < 0n ? -denominator : denominator;
  const rounded = (absNum + absDen / 2n) / absDen;
  return neg ? -rounded : rounded;
}
