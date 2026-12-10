import { describe, it, expect } from 'vitest';
import { extractWorkRefs } from '../../src/meetings/workRefs.js';

describe('extractWorkRefs', () => {
  it('finds tickets, GitHub PRs and issues, and docs, deduped', () => {
    const refs = extractWorkRefs([
      'ACME-1234 Widget migration - Jira',
      'https://github.com/example-org/widgets/pull/42 and again https://github.com/example-org/widgets/pull/42',
      'see https://github.com/example-org/widgets/issues/7.',
      'https://example.atlassian.net/wiki/spaces/ENG/pages/123456/Widget+Plan',
      'https://docs.google.com/spreadsheets/d/abcDEF123_-x/edit#gid=0',
      'ACME-1234 mentioned twice',
    ]);
    expect(refs.jira).toEqual(['ACME-1234']);
    expect(refs.github).toEqual([
      'https://github.com/example-org/widgets/pull/42',
      'https://github.com/example-org/widgets/issues/7',
    ]);
    expect(refs.docs).toEqual([
      'https://example.atlassian.net/wiki/spaces/ENG/pages/123456/Widget+Plan',
      'https://docs.google.com/spreadsheets/d/abcDEF123_-x',
    ]);
  });

  it('ignores OCR noise that looks like a ticket key', () => {
    const refs = extractWorkRefs(['encoding UTF-8, ISO-8601 dates, SHA-256 hashes, CVE-2024 notes']);
    expect(refs.jira).toEqual([]);
  });
});
