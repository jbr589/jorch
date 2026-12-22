// Preloaded in a `wait` by a test: the file `FIRST_READ` appears once its loop has read the registry, up to the last statement
// of a turn, the look for a notice. Opening the registry and `--handled` do not run that one.
import { writeFileSync } from 'node:fs';
import { StatementSync } from 'node:sqlite';

const { get } = StatementSync.prototype;
StatementSync.prototype.get = function (...values) {
  const row = get.apply(this, values);
  if (this.sourceSQL.startsWith('SELECT * FROM notice WHERE handled = 0')) {
    writeFileSync(process.env.FIRST_READ, '');
    StatementSync.prototype.get = get;
  }
  return row;
};
