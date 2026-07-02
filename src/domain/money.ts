export const toCents = (value: number) => Math.round(value * 100);

export const roundToCents = (value: number) => toCents(value) / 100;
