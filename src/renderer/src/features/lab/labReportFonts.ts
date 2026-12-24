import interGreek from '@/assets/fonts/inter-greek-wght-normal.woff2?inline';
import interItalic from '@/assets/fonts/inter-latin-wght-italic.woff2?inline';
import interLatin from '@/assets/fonts/inter-latin-wght-normal.woff2?inline';
import monoGreek400 from '@/assets/fonts/roboto-mono-greek-400-normal.woff2?inline';
import monoGreek500 from '@/assets/fonts/roboto-mono-greek-500-normal.woff2?inline';
import monoGreek600 from '@/assets/fonts/roboto-mono-greek-600-normal.woff2?inline';
import monoGreek700 from '@/assets/fonts/roboto-mono-greek-700-normal.woff2?inline';
import mono400 from '@/assets/fonts/roboto-mono-latin-400-normal.woff2?inline';
import mono500 from '@/assets/fonts/roboto-mono-latin-500-normal.woff2?inline';
import mono600 from '@/assets/fonts/roboto-mono-latin-600-normal.woff2?inline';
import mono700 from '@/assets/fonts/roboto-mono-latin-700-normal.woff2?inline';

const LATIN =
  'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';
/** Units such as μg use the Greek letter. */
const GREEK = 'U+0370-0377, U+037A-037F, U+0384-038A, U+038C, U+038E-03A1, U+03A3-03FF';

function face(family: string, weight: string, src: string, range: string, style = 'normal'): string {
  return `@font-face { font-family: '${family}'; font-style: ${style}; font-weight: ${weight}; font-display: block; src: url(${src}) format('woff2'); unicode-range: ${range}; }`;
}

/** The report prints from a temporary file, so its fonts travel inside the HTML and need no internet. */
export const LAB_REPORT_FONT_CSS = [
  face('Inter', '100 900', interLatin, LATIN),
  face('Inter', '100 900', interItalic, LATIN, 'italic'),
  face('Inter', '100 900', interGreek, GREEK),
  face('Roboto Mono', '400', mono400, LATIN),
  face('Roboto Mono', '500', mono500, LATIN),
  face('Roboto Mono', '600', mono600, LATIN),
  face('Roboto Mono', '700', mono700, LATIN),
  face('Roboto Mono', '400', monoGreek400, GREEK),
  face('Roboto Mono', '500', monoGreek500, GREEK),
  face('Roboto Mono', '600', monoGreek600, GREEK),
  face('Roboto Mono', '700', monoGreek700, GREEK),
].join('\n');
