// Preloaded in a `wait` by a test: the file `FIRST_READ` appears once its loop has read the registry, up to the last statement
// of a turn, the look for what to give to its session. The file `FIRST_READ`.rounds is as long as the number of times that the loop
// has gone round, whatever it did.
import { appendFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { StatementSync } from 'node:sqlite';
import timers from 'node:timers/promises';

const { setTimeout: pause } = timers;
timers.setTimeout = (...args) => {
  appendFileSync(`${process.env.FIRST_READ}.rounds`, '.');
  return pause(...args);
};
syncBuiltinESMExports();

const { all } = StatementSync.prototype;
StatementSync.prototype.all = function (...values) {
  const rows = all.apply(this, values);
  if (this.sourceSQL.startsWith('SELECT * FROM notice WHERE handled = 0 AND recipient IN')) {
    writeFileSync(process.env.FIRST_READ, '');
    StatementSync.prototype.all = all;
  }
  return rows;
};
