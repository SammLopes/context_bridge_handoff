#!/usr/bin/env node
import { HandoffCLI } from '../cli/index.js';

const cli = new HandoffCLI();
cli.run(process.argv).catch((err) => {
  console.error(err);
  process.exit(1);
});
