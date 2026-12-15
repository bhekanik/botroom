export const unbrokenCount = (label: string): string =>
  label.replace(/ · (\d+) waiting$/, ' · $1 waiting');
