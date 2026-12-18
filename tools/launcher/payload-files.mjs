import assert from 'node:assert/strict';

// Use the same explicit set for the cache manifest and the ZIP. Junqi renders
// the board and scenery in 2D. Its Windows build needs no bundled Vulkan loader.
// Keep SwiftShader and all other graphics files for Chromium's fallback paths.
export function planPayload(entries) {
  const files = entries.filter(({name}) => !/(?:^|[\\/])vulkan-1\.dll$/i.test(name))
    .sort((a, b) => a.name.localeCompare(b.name));
  const names = files.map(file => file.name);
  assert.ok(names.length > 0, 'Empty portable payload');
  assert.equal(new Set(names.map(name => name.toLowerCase())).size, names.length, 'Duplicate runtime path');
  for (const name of names) {
    assert.ok(!/[\r\n*?]/.test(name), 'Invalid archive list entry');
  }
  return {files, list: names.join('\n') + '\n'};
}

export function verifyArchiveListing(files, listing) {
  // 7-Zip -slt -ba reports one Path field per entry, without the archive header.
  const paths = listing.split(/\r?\n/).filter(line => line.startsWith('Path = '))
    .map(line => line.slice(7).replaceAll('\\', '/'));
  assert.deepEqual(paths.sort(), files.map(file => file.name).sort(), 'ZIP entries differ from the cache manifest');
}
