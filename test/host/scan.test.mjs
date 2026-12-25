// The cases of `test/scan.test.mjs` with the real scanner, first in PATH: what the false one says is what this one says. No session, no
// network: `node --test test/host/scan.test.mjs`.
import { test } from 'node:test';
import { playCases } from '../helpers/scan-cases.mjs';

playCases(test);
