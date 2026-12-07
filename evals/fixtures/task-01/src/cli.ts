#!/usr/bin/env node
import { slugify } from './format.js';

const raw = process.argv.slice(2).join(' ');
if (!raw) {
  process.stderr.write('Usage: slug-cli <text>\n');
  process.exit(1);
}
process.stdout.write(`${slugify(raw)}\n`);
