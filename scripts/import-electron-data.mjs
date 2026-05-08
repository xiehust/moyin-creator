#!/usr/bin/env node
// Copyright (c) 2025 hotflow2024
// Licensed under AGPL-3.0-or-later. See LICENSE for details.
// Commercial licensing available. See COMMERCIAL_LICENSE.md.
//
// Import data from an Electron userData directory to the web server's data dir.
// Usage:
//   node scripts/import-electron-data.mjs --from <electron-userData> --to <server-data-root>
//
// Directory conventions:
//   from: {userData}/projects/...  and  {userData}/media/...
//   to:   {to}/projects/...  and  {to}/media/...

import { cpSync, existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import process from 'node:process';

function parseArgs() {
  const args = {};
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--from') args.from = argv[++i];
    else if (argv[i] === '--to') args.to = argv[++i];
  }
  return args;
}

function main() {
  const { from, to } = parseArgs();
  if (!from || !to) {
    console.error('Usage: --from <electron-userData> --to <server-data-root>');
    process.exit(1);
  }
  const src = resolve(from);
  const dst = resolve(to);
  if (!existsSync(src)) { console.error(`Source not found: ${src}`); process.exit(1); }

  const srcProjects = join(src, 'projects');
  const srcMedia = join(src, 'media');
  const dstProjects = join(dst, 'projects');
  const dstMedia = join(dst, 'media');

  if (existsSync(srcProjects)) {
    console.log(`Copying ${srcProjects} → ${dstProjects}`);
    cpSync(srcProjects, dstProjects, { recursive: true, force: false, errorOnExist: false });
  } else {
    console.warn(`Skipping projects — ${srcProjects} not found`);
  }

  if (existsSync(srcMedia)) {
    console.log(`Copying ${srcMedia} → ${dstMedia}`);
    cpSync(srcMedia, dstMedia, { recursive: true, force: false, errorOnExist: false });
  } else {
    console.warn(`Skipping media — ${srcMedia} not found`);
  }

  console.log('Done. Start the server and log in.');
}

main();
