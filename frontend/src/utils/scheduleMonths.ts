/**
 * Lunile din care se poate alege la programe / rapoarte de program.
 * - de la ianuarie anul curent (in ianuarie/februarie: si ultimele 2 luni din anul trecut)
 * - pana la sfarsitul anului curent, dar cel putin 2 luni in avans
 *   (ex: in decembrie 2026 -> pana in februarie 2027)
 */
export const MONTHS_IN_ADVANCE = 2;

export const generateScheduleMonthOptions = (now: Date = new Date()) => {
  const options: { value: string; label: string }[] = [];
  const curYear = now.getFullYear();
  const curMonth = now.getMonth(); // 0-11
  const start = curMonth < 2 ? new Date(curYear, curMonth - 2, 1) : new Date(curYear, 0, 1);
  const advance = new Date(curYear, curMonth + MONTHS_IN_ADVANCE, 1);
  const yearEnd = new Date(curYear, 11, 1);
  const end = advance > yearEnd ? advance : yearEnd;
  for (let d = start; d <= end; d = new Date(d.getFullYear(), d.getMonth() + 1, 1)) {
    options.push({
      value: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`,
      label: d.toLocaleDateString('ro-RO', { year: 'numeric', month: 'long' }),
    });
  }
  return options;
};
