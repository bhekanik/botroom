const b64 = (bytes: Buffer, alphabet: string): string => {
  const text = bytes.toString('base64');
  return alphabet === 'url' ? text.replaceAll('+', '-').replaceAll('/', '_') : text;
};

function embeddedBase64(value: string, alphabet: string): string[] {
  const out: string[] = [];
  const bytes = Buffer.from(value, 'utf8');
  for (let offset = 0; offset < 3; offset++) {
    const encoded = b64(Buffer.concat([Buffer.alloc(offset), bytes]), alphabet).replace(/=+$/, '');
    const head = Math.ceil((offset * 8) / 6);
    const trimmed = encoded.slice(head, (offset + bytes.length) % 3 === 0 ? undefined : -1);
    if (trimmed.length >= 6) out.push(trimmed);
  }
  return out;
}

export function redactionVariants(value: string): string[] {
  const bytes = Buffer.from(value, 'utf8');
  const set = new Set([value]);
  set.add(value.replaceAll("'", "'\\''"));
  set.add(value.replace(/[\\"$`]/g, '\\$&'));
  set.add(JSON.stringify(value).slice(1, -1));
  const component = encodeURIComponent(value);
  set.add(component);
  set.add(component.replace(/%[0-9A-F]{2}/g, (m) => m.toLowerCase()));
  set.add(component.replaceAll('%20', '+'));
  set.add(escape(value));
  const allPercent = [...bytes].map((b) => `%${b.toString(16).padStart(2, '0')}`).join('');
  set.add(allPercent);
  set.add(allPercent.toUpperCase());
  const hex = bytes.toString('hex');
  set.add(hex);
  set.add(hex.toUpperCase());
  for (const alphabet of ['std', 'url']) {
    const padded = b64(bytes, alphabet);
    set.add(padded);
    set.add(padded.replace(/=+$/, ''));
    for (const embedded of embeddedBase64(value, alphabet)) set.add(embedded);
  }
  return [...set].filter((v) => v.length >= 4);
}
