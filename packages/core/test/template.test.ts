import { describe, it, expect } from 'vitest';
import {
  renderTemplate,
  renderTemplateWithCursor,
  firstNameOf,
  lastNameOf,
  hasTemplateVariables,
  dateContext,
  unknownTemplateVariables,
  TEMPLATE_VARIABLES,
  SAMPLE_TEMPLATE_CONTEXT,
} from '../src/template.js';

describe('renderTemplate', () => {
  const ctx = {
    contact: { name: 'Jordan Blake', first_name: 'Jordan', company: 'Acme' },
    agent: { name: 'Sam Rivera', first_name: 'Sam' },
    ticket: { number: 1042 },
  };

  it('substitutes known variables', () => {
    expect(renderTemplate('Hi {{contact.first_name}}, — {{agent.first_name}}', ctx)).toBe(
      'Hi Jordan, — Sam',
    );
  });

  it('coerces non-string values', () => {
    expect(renderTemplate('Ticket #{{ticket.number}}', ctx)).toBe('Ticket #1042');
  });

  it('tolerates whitespace inside the braces', () => {
    expect(renderTemplate('Hi {{  contact.first_name  }}', ctx)).toBe('Hi Jordan');
  });

  it('falls back to "there" for missing values rather than leaving a hole', () => {
    expect(renderTemplate('Hi {{contact.first_name}}', {})).toBe('Hi there');
  });

  it('uses an explicit pipe fallback when provided', () => {
    expect(renderTemplate('Hi {{contact.first_name|friend}}', {})).toBe('Hi friend');
  });

  it('treats empty strings as missing', () => {
    expect(renderTemplate('Hi {{contact.first_name}}', { contact: { first_name: '' } })).toBe(
      'Hi there',
    );
  });

  it('leaves unknown paths safe and does not evaluate anything', () => {
    expect(renderTemplate('{{constructor.name}}', ctx)).toBe('there');
  });

  it('renders repeated variables', () => {
    expect(renderTemplate('{{contact.first_name}} {{contact.first_name}}', ctx)).toBe(
      'Jordan Jordan',
    );
  });
});

describe('firstNameOf', () => {
  it('takes the first token of a full name', () => {
    expect(firstNameOf('Jordan Blake')).toBe('Jordan');
  });

  it('returns null for phone-number-ish handles', () => {
    expect(firstNameOf('+15551234567')).toBeNull();
    expect(firstNameOf('(555) 123-4567')).toBeNull();
  });

  it('returns null for emails', () => {
    expect(firstNameOf('jordan@acme.com')).toBeNull();
  });

  it('returns null for blank input', () => {
    expect(firstNameOf('   ')).toBeNull();
    expect(firstNameOf(null)).toBeNull();
  });
});

describe('hasTemplateVariables', () => {
  it('detects variables', () => {
    expect(hasTemplateVariables('Hi {{contact.first_name}}')).toBe(true);
    expect(hasTemplateVariables('Hi there')).toBe(false);
  });
});

describe('macro variables: names, dates and the cursor', () => {
  it('derives a last name only from real multi-word names', () => {
    expect(lastNameOf('Jordan Blake')).toBe('Blake');
    expect(lastNameOf('Mary Ann de Vries')).toBe('Vries');
    expect(lastNameOf('Jordan')).toBeNull();
    expect(lastNameOf('+15551234567')).toBeNull();
    expect(lastNameOf('jordan@acme.com')).toBeNull();
  });

  it('renders {{cursor}} as nothing, never as the fallback', () => {
    expect(renderTemplate('Hi {{cursor}}!', {})).toBe('Hi !');
  });

  it('reports where the cursor lands in the rendered text', () => {
    const r = renderTemplateWithCursor('Hi {{contact.first_name}}, {{cursor}} Thanks!', {
      contact: { first_name: 'Jordan' },
    });
    expect(r.text).toBe('Hi Jordan,  Thanks!');
    expect(r.cursor).toBe('Hi Jordan, '.length);
  });

  it('accounts for fallbacks before the cursor', () => {
    const r = renderTemplateWithCursor('Hi {{contact.first_name}} {{cursor}}', {});
    expect(r.cursor).toBe('Hi there '.length);
  });

  it('returns a null cursor when the template has none', () => {
    expect(renderTemplateWithCursor('Hello', {}).cursor).toBeNull();
  });

  it('greets by time of day in the given zone', () => {
    // 15:00 UTC is 10:00 in New York and 00:00 the next day in Tokyo.
    const at = new Date('2026-03-02T15:00:00Z');
    expect(dateContext(at, 'America/New_York').time?.greeting).toBe('Good morning');
    expect(dateContext(at, 'Europe/London').time?.greeting).toBe('Good afternoon');
    expect(dateContext(at, 'Asia/Tokyo').time?.greeting).toBe('Hello');
    expect(dateContext(new Date('2026-03-02T19:30:00Z'), 'UTC').time?.greeting).toBe(
      'Good evening',
    );
  });

  it('formats today, the weekday and tomorrow in that zone', () => {
    const at = new Date('2026-03-02T15:00:00Z');
    const ny = dateContext(at, 'America/New_York');
    expect(ny.date).toEqual({
      today: 'Monday, March 2',
      weekday: 'Monday',
      tomorrow: 'Tuesday, March 3',
    });
    expect(dateContext(at, 'Asia/Tokyo').date?.weekday).toBe('Tuesday');
  });

  it('falls back to the server zone for an unknown zone instead of throwing', () => {
    expect(() => dateContext(new Date(), 'Not/AZone')).not.toThrow();
    expect(dateContext(new Date(), 'Not/AZone').date?.today).toBeTruthy();
  });

  it('flags variables nothing will ever fill', () => {
    expect(
      unknownTemplateVariables(
        'Hi {{contact.firstname}} {{contact.first_name}} {{cursor}} {{agent.nme|x}}',
      ),
    ).toEqual(['contact.firstname', 'agent.nme']);
    expect(unknownTemplateVariables('{{time.greeting}} {{date.today}}')).toEqual([]);
  });

  it('lists every variable it can render, and the sample fills them all', () => {
    for (const v of TEMPLATE_VARIABLES) {
      if (v.token === '{{cursor}}') continue;
      expect(renderTemplate(v.token, SAMPLE_TEMPLATE_CONTEXT, '∅')).not.toBe('∅');
    }
  });

  it('does not read inherited properties', () => {
    expect(renderTemplate('{{contact.toString}}', { contact: {} })).toBe('there');
  });
});
