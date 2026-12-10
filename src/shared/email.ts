/** A typo guard only; the server validates. */
export const isEmail = (value: string): boolean => /^\S+@\S+$/.test(value);
