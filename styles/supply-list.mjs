// Shared by the Atlas overview, the detailed methods extract and the
// inspector. Read values in source order. Empty positions count towards
// alignment, and a frequency on its own never supplies a voltage.
const tokens = value => String(value ?? '').split(';').map(part => part.trim());
const number = value => /^\d+(?:\.\d+)?$/.test(value) && Number.isFinite(Number(value)) ? Number(value) : undefined;
export function supplyList(voltage, frequency) {
  const values = tokens(voltage).map(number), rates = tokens(frequency).map(number);
  const distinct = values.includes(undefined) ? [] : [...new Set(values)];
  function frequencyFor(v) {
    if (rates.length === 1) return rates[0];
    if (v === undefined || rates.length !== values.length) return;
    // Duplicate voltages may refer to more than one supply. Only assign a
    // single frequency if all of that voltage's positions agree.
    const matches = new Set(rates.filter((_, i) => values[i] === v));
    if (matches.size === 1) return [...matches][0];
  }
  const [first, second] = distinct;
  const hz = frequencyFor(first), other = frequencyFor(second);
  return {
    voltages: distinct.join(';'), voltages_secondary: distinct.slice(1).join(';'),
    ...(first !== undefined && {voltage: first}),
    ...(hz !== undefined && {frequency: hz}),
    ...(second !== undefined && {dual_voltage: true, voltage_secondary: second,
      ...(other !== undefined && {frequency_secondary: other})}),
  };
}
