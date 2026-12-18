import test from 'node:test';
import assert from 'node:assert/strict';
import {planPayload, verifyArchiveListing} from '../tools/launcher/payload-files.mjs';

const runtime = ['军棋·暗战.exe', 'resources/app.asar', 'locales/zh-CN.pak', 'vulkan-1.dll',
  'vk_swiftshader_icd.json', 'vk_swiftshader.dll', 'd3dcompiler_47.dll', 'ffmpeg.dll'].map(name => ({name}));

test('the portable ZIP list and cache manifest both omit only the Vulkan loader', () => {
  const {files, list} = planPayload(runtime);
  assert.deepEqual(files.map(f => f.name).sort(), runtime.filter(f => f.name !== 'vulkan-1.dll').map(f => f.name).sort());
  assert.deepEqual(list.split('\n'), [...files.map(f => f.name), '']);
  assert.equal(runtime.length, 8);
});

test('also exclude a relocated or differently cased loader without matching similar names', () => {
  const {files} = planPayload(['Vulkan-1.DLL', 'runtime/vulkan-1.dll', 'bin\\VULKAN-1.DLL',
    'licenses/vulkan-1.dll.txt', 'my-vulkan-1.dll'].map(name => ({name})));
  assert.deepEqual(files.map(f => f.name).sort(), ['licenses/vulkan-1.dll.txt', 'my-vulkan-1.dll']);
});

test('reject ambiguous archive input and enforce the actual Windows ZIP contents', () => {
  const {files} = planPayload(runtime);
  const listing = files.map(f => 'Path = ' + f.name.replaceAll('/', '\\') + '\r\nSize = 1\r\n').reverse().join('\r\n');
  verifyArchiveListing(files, listing);
  for (const bad of [listing + 'Path = vulkan-1.dll\r\n', listing + listing, listing.slice(listing.indexOf('\n') + 1)]) {
    assert.throws(() => verifyArchiveListing(files, bad), /ZIP entries differ/);
  }
  assert.throws(() => planPayload([{name:'a'}, {name:'A'}]), /Duplicate/);
  assert.throws(() => planPayload([{name:'one\nextra.dll'}]), /Invalid/);
});
