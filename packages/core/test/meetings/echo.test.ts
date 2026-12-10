import { describe, it, expect } from 'vitest';
import { dropEcho } from '../../src/meetings/echo.js';

const seg = (channel: 'me' | 'them', started_ms: number, text: string) => ({
  channel,
  started_ms,
  ended_ms: started_ms + 2000,
  text,
});

describe('dropEcho', () => {
  it('drops a garbled mic copy of what the other side just said', () => {
    const segments = [
      seg('them', 0, 'can you size the widget migration by friday'),
      seg('me', 400, 'can you sighs the widget migration by friday'),
      seg('me', 9000, 'yes I will put milestones in the sheet tomorrow'),
    ];
    expect(dropEcho(segments).map((s) => s.text)).toEqual([
      'can you size the widget migration by friday',
      'yes I will put milestones in the sheet tomorrow',
    ]);
  });

  it('keeps my own words even when they overlap a few of theirs', () => {
    const segments = [
      seg('them', 0, 'how is the dashboard rewrite going'),
      seg('me', 2500, 'pretty good I shipped the filters today and tests pass'),
    ];
    expect(dropEcho(segments)).toHaveLength(2);
  });

  it('keeps mic lines with no nearby speech from the other side', () => {
    const segments = [seg('them', 0, 'hello there'), seg('me', 60_000, 'hello there')];
    expect(dropEcho(segments)).toHaveLength(2);
  });
});
