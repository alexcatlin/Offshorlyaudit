import type { LeadFields } from '../../shared/types.js';

export const isAiDoor = (search: string): boolean => new URLSearchParams(search).get('door') === 'ai';

const TAG_PARAMS = { utmSource: 'utm_source', utmMedium: 'utm_medium', utmContent: 'utm_content' } as const;

export type LeadTags = Pick<LeadFields, 'door' | 'utmSource' | 'utmMedium' | 'utmContent'>;

export const leadTags = (search: string): LeadTags => {
  const params = new URLSearchParams(search);
  const tags: LeadTags = isAiDoor(search) ? { door: 'ai' } : {};
  for (const [key, param] of Object.entries(TAG_PARAMS)) {
    const value = params.get(param);
    if (value) tags[key as keyof typeof TAG_PARAMS] = value;
  }
  return tags;
};
