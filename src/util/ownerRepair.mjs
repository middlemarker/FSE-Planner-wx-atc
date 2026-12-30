/** Owner aircraft the feed marks as needing repair. Owner-query rows are included. Model-query rows are included when the owner is one of the saved names. */
export function ownerAircraftNeedingRepair(modelRows = [], ownerRows = [], username = '', ownerNames = []) {
  const names = new Set([username, ...ownerNames].map(name => String(name || '').trim()).filter(Boolean));
  const seen = new Set();
  const repairs = [];
  const add = (row) => {
    if (!row || row.NeedsRepair !== '1') return;
    const id = String(row.SerialNumber || row.Registration || '');
    if (!id || seen.has(id)) return;
    seen.add(id);
    repairs.push({
      id,
      reg: row.Registration || '',
      model: row.MakeModel || '',
      location: row.Location || '',
      home: row.Home || '',
    });
  };
  for (const row of ownerRows) add(row);
  for (const row of modelRows) {
    if (names.has(row.Owner)) add(row);
  }
  repairs.sort((a, b) => a.reg.localeCompare(b.reg) || a.model.localeCompare(b.model));
  return repairs;
}
