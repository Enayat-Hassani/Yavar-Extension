// Which project folder is which. Chrome gives a page a folder's name but
// never its path, so two folders called "app" look alike. Each folder opened
// gets an id: its name, or "app (2)" when another folder has that name. What
// Yavar keeps about a folder (reading map, walks, read marks) and the
// reader's edits go by the id, so they never land on its namesake.

import { idbGet, idbSet } from './idb.js';

// "app", or "app (2)", "app (3)"… when the name is taken
export function freeId(name, taken) {
  if (!taken.has(name)) return name;
  let n = 2;
  while (taken.has(`${name} (${n})`)) n++;
  return `${name} (${n})`;
}

export async function sameFolder(a, b) {
  if (a.name !== b.name) return false;
  try { return await a.isSameEntry(b); } catch (e) { return true; }   // can't compare: go by the name
}

// Folders opened before there were ids: the one used last keeps the name,
// and with it what was saved under that name
async function registry() {
  const known = await idbGet('folderIds');
  if (known) return known;
  const list = [];
  const before = [await idbGet('lastFolder'), ...((await idbGet('recentFolders')) || []).map(r => r.handle)].filter(Boolean);
  for (const handle of before) await add(list, handle);
  return list;
}

async function add(list, handle) {
  for (const f of list) if (await sameFolder(f.handle, handle)) return f.id;
  const id = freeId(handle.name, new Set(list.map(f => f.id)));
  list.push({ id, handle });
  return id;
}

// This folder's id, given now if it has none
export async function folderId(handle) {
  const list = await registry();
  const id = await add(list, handle);
  await idbSet('folderIds', list);
  return id;
}

// The folder with this id, or null
export async function folderById(id) {
  return (await registry()).find(f => f.id === id)?.handle || null;
}
