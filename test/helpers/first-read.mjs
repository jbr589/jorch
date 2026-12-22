// Preloaded in a `wait` by a test: the file `FIRST_READ` appears once its loop has read the registry, up to the last statement
// of a turn, the look for what to give to its session.
import { writeFileSync } from 'node:fs';
import { StatementSync } from 'node:sqlite';

const { all } = StatementSync.prototype;
StatementSync.prototype.all = function (...values) {
  const rows = all.apply(this, values);
  if (this.sourceSQL.startsWith('SELECT * FROM notice WHERE handled = 0 AND recipient IN')) {
    writeFileSync(process.env.FIRST_READ, '');
    StatementSync.prototype.all = all;
  }
  return rows;
};
