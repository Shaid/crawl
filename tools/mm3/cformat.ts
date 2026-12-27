/**
 * The program's `sprintf` for the conversions its window strings use: `%s %u %d %x %c`, a width, `-`, `+` and a leading
 * zero. Every number argument is a long in this program.
 */
export function cformat(text: string, args: readonly (string | number)[]): string {
  let n = 0;
  return text.replace(/%([-+]*)(0?)(\d*)l?([sudxc%])/g, (_, flags: string, zero: string, width: string, kind: string) => {
    if (kind === '%') return '%';
    const a = args[n++] ?? '';
    let s: string;
    if (kind === 's') s = String(a);
    else if (kind === 'c') s = String.fromCharCode(Number(a) & 255);
    else if (kind === 'x') s = (Number(a) >>> 0).toString(16);
    else {
      const v = kind === 'd' ? Number(a) | 0 : Number(a) >>> 0;
      s = flags.includes('+') && v >= 0 ? `+${v}` : String(v);
    }
    const w = Number(width || 0);
    return flags.includes('-') ? s.padEnd(w) : s.padStart(w, zero && kind !== 's' && kind !== 'c' ? '0' : ' ');
  });
}
