/** Test reporter for GitHub Actions: shows each failed test on the run page, readable without opening the log. */
import { stripVTControlCharacters } from 'node:util';

const escape = (s) => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

export default async function* githubReporter(source) {
  for await (const { type, data } of source) {
    if (type !== 'test:fail' || data.details?.error?.failureType === 'subtestsFailed') continue;
    const error = data.details?.error;
    const plain = stripVTControlCharacters(String(error?.cause?.message || error?.message || error));
    yield `\n::error title=${escape(data.name).replace(/[:,]/g, ' ')}::${escape(plain.slice(0, 700))}\n`;
  }
}
