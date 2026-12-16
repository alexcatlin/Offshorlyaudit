export const EMAIL_MAX = 254;
/** Local part: printable ASCII only (0x21-0x7e, so no spaces, control or zero-width characters),
 *  minus the characters that would need quoting. */
export const EMAIL_RE = /^(?:(?![@<>()[\],;:"])[\x21-\x7e]){1,64}@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;
