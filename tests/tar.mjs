// A .tar as GitHub makes them, for tests: files is { path: text }
export function makeTar(files, top = 'r-HEAD') {
  const enc = new TextEncoder();
  const blocks = [];
  const entry = (name, body, type) => {
    const head = new Uint8Array(512);
    head.set(enc.encode(name).slice(0, 100), 0);
    head.set(enc.encode(body.length.toString(8).padStart(11, '0')), 124);
    head[156] = type.charCodeAt(0);
    const padded = new Uint8Array(Math.ceil(body.length / 512) * 512);
    padded.set(body);
    blocks.push(head, padded);
  };
  entry('pax_global_header', enc.encode('52 comment=0123456789012345678901234567890123456789\n'), 'g');
  entry(`${top}/`, new Uint8Array(0), '5');
  for (const [path, text] of Object.entries(files)) {
    const name = `${top}/${path}`;
    if (enc.encode(name).length > 100) entry('long', enc.encode(`${enc.encode(name).length + 10} path=${name}\n`), 'x');
    entry(name, enc.encode(text), '0');
  }
  blocks.push(new Uint8Array(1024));
  const out = new Uint8Array(blocks.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of blocks) { out.set(b, at); at += b.length; }
  return out;
}
