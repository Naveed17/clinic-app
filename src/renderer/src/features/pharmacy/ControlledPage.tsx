import { Fragment, useState } from 'react';
import { Alert, Button, MenuItem, Stack, TextField, Typography } from '@mui/material';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import PrintOutlinedIcon from '@mui/icons-material/PrintOutlined';
import { useMutation } from '@tanstack/react-query';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import { TableBody, TableCell, TableHead, TablePageShell, TablePager, TableRow, tableSx } from '@/components/TableUI';
import { escapeHtml } from '@/utils/printInvoiceReceipt';
import type { ControlledMedicine } from '@shared/pharmacy';
import { PeriodPicker } from './PeriodPicker';
import { expiryText, formatExpiry, saveCsv, thisMonth, usePharmacyQuery, type Period } from './pharmacyApi';
import { EmptyRow, Figure, IconText, MedicineCell } from './PharmacyTable';

type Row = ControlledMedicine['rows'][number];
const PER_PAGE = 25;
const when = (iso: string): string =>
  new Date(iso).toLocaleString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const batchText = (r: Row): string => [r.batchNumber, r.expiryDate && `Exp ${formatExpiry(r.expiryDate)}`].filter(Boolean).join(', ');

function registerHtml(medicines: ControlledMedicine[], range: Period, licence: string, clinicName: string): string {
  const cell = (v: string | number, right = false): string => `<td${right ? ' class="n"' : ''}>${escapeHtml(String(v))}</td>`;
  const tables = medicines.map((m) => `
    <h2>${escapeHtml(m.name)} <small>(${escapeHtml(m.unit)})</small></h2>
    <table>
      <thead><tr><th>Date</th><th>Entry</th><th>Patient / supplier</th><th>Doctor</th><th>Bill</th><th>Batch</th><th class="n">In</th><th class="n">Out</th><th class="n">Left</th><th>By</th></tr></thead>
      <tbody>
        <tr><td colspan="8">Left before ${expiryText(range.from)}</td>${cell(m.opening, true)}<td></td></tr>
        ${m.rows.map((r) => `<tr>${cell(when(r.at))}${cell(r.what)}${cell([r.who, r.contact].filter(Boolean).join(', '))}${cell(r.doctor)}${cell(r.bill)}${cell(batchText(r))}${cell(r.quantity > 0 ? r.quantity : '', true)}${cell(r.quantity < 0 ? -r.quantity : '', true)}${cell(r.balance, true)}${cell(r.by ?? '')}</tr>`).join('')}
        <tr class="end"><td colspan="8">Left on ${expiryText(range.to)}</td>${cell(m.closing, true)}<td></td></tr>
      </tbody>
    </table>`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>Controlled medicines register</title><style>
    @page { size: A4; margin: 10mm; }
    body { font-family: Arial, sans-serif; font-size: 10px; color: #000; background: #fff; margin: 0; padding: 10px; }
    h1 { font-size: 16px; margin: 0 0 2px; } h2 { font-size: 12px; margin: 14px 0 4px; } small { font-weight: normal; }
    table { width: 100%; border-collapse: collapse; } th, td { border: 1px solid #777; padding: 3px 4px; text-align: left; vertical-align: top; }
    thead { display: table-header-group; } tr { break-inside: avoid; } .n { text-align: right; } .end td { font-weight: bold; }
    .sign { margin-top: 36px; }
  </style></head><body>
    <h1>${escapeHtml(clinicName)}</h1>
    <div>Register of controlled medicines, ${expiryText(range.from)} to ${expiryText(range.to)}${licence ? ` · Drug Licence No: ${escapeHtml(licence)}` : ''}</div>
    ${tables}
    <div class="sign">Signature of the pharmacist: ______________________</div>
  </body></html>`;
}

/** Every movement of the medicines that are marked as controlled in Products. */
export function ControlledPage(): React.JSX.Element {
  const [range, setRange] = useState<Period>(thisMonth);
  const [medicineId, setMedicineId] = useState('');
  const [page, setPage] = useState(0);
  const { data, isLoading, isFetching, error } = usePharmacyQuery('reports.controlled', range);
  const all = data?.medicines ?? [];
  const chosen = all.some((m) => m.id === medicineId) ? medicineId : '';
  const medicines = all.filter((m) => !chosen || m.id === chosen);
  // The newest first on the screen. On paper the oldest first, as in a book.
  const rows = medicines
    .flatMap((m) => m.rows.map((r, i) => ({ ...r, medicine: m, i })))
    .sort((a, b) => b.at.localeCompare(a.at) || b.i - a.i);
  const current = Math.min(page, Math.max(0, Math.ceil(rows.length / PER_PAGE) - 1));

  const print = useMutation({
    mutationFn: async () => {
      const clinic = await window.clinic.settings.get();
      const result = await window.clinic.print.html(registerHtml(medicines, range, data?.licence ?? '', clinic.clinicName || 'Clinic'), { paper: 'A4' });
      if (!result.ok) throw new Error(result.error || 'The register could not be printed.');
    },
  });

  function download(): void {
    saveCsv(
      `Controlled_register_${range.from}_${range.to}`,
      ['Medicine', 'Unit', 'Date', 'Entry', 'Patient / supplier', 'Contact', 'Doctor', 'Bill', 'Batch', 'Expiry', 'In', 'Out', 'Left', 'By'],
      medicines.flatMap((m) => [
        [m.name, m.unit, range.from, 'Left before', '', '', '', '', '', '', '', '', m.opening, ''],
        ...m.rows.map((r) => [
          m.name, m.unit, when(r.at), r.what, r.who, r.contact, r.doctor, r.bill, r.batchNumber, r.expiryDate ? formatExpiry(r.expiryDate) : '',
          r.quantity > 0 ? r.quantity : '', r.quantity < 0 ? -r.quantity : '', r.balance, r.by ?? '',
        ]),
      ]),
    );
  }

  return (
    <TablePageShell
      title="Controlled Register"
      subtitle="Where each controlled medicine came from, who received it and what is left."
      action={
        <Stack direction="row" spacing={1}>
          <Button startIcon={<FileDownloadOutlinedIcon />} disabled={medicines.length === 0} onClick={download}>Export CSV</Button>
          <Button variant="contained" startIcon={<PrintOutlinedIcon />} disabled={medicines.length === 0} loading={print.isPending} onClick={() => print.mutate()}>Print</Button>
        </Stack>
      }
      toolbar={
        <>
          <TextField
            select size="small" label="Medicine" value={chosen} sx={{ minWidth: 240 }}
            onChange={(e) => { setMedicineId(e.target.value); setPage(0); }}
            slotProps={{ select: { displayEmpty: true }, inputLabel: { shrink: true } }}
          >
            <MenuItem value="">All controlled medicines</MenuItem>
            {all.map((m) => <MenuItem key={m.id} value={m.id}>{m.name}</MenuItem>)}
          </TextField>
          <PeriodPicker value={range} onChange={(from, to) => { setRange({ from, to }); setPage(0); }} />
          {chosen && medicines[0] && (
            <Typography fontSize={13} color="text.secondary" sx={{ ml: 'auto' }}>
              Before {medicines[0].opening} · Left <b>{medicines[0].closing}</b> {medicines[0].unit}
            </Typography>
          )}
        </>
      }
      error={error && <Alert severity="error" sx={{ m: 2 }}>{error.message}</Alert>}
      fetching={isFetching && !isLoading}
      pager={rows.length > PER_PAGE ? <TablePager page={current} rowsPerPage={PER_PAGE} total={rows.length} onPageChange={setPage} /> : undefined}
    >
      <TableHead sx={tableSx.head}>
        <TableRow>
          <TableCell>Date</TableCell>
          <TableCell>Medicine</TableCell>
          <TableCell>Patient or supplier</TableCell>
          <TableCell>Doctor</TableCell>
          <TableCell>Batch</TableCell>
          <TableCell align="right">In</TableCell>
          <TableCell align="right">Out</TableCell>
          <TableCell align="right">Left</TableCell>
          <TableCell>By</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {isLoading && <TableRowsSkeleton cols={9} />}
        {data && rows.length === 0 && (
          <EmptyRow cols={9}>
            {all.length === 0 ? 'No controlled medicines yet. Open a medicine in Products and turn on "Controlled medicine".' : 'Nothing came in or went out in this period.'}
          </EmptyRow>
        )}
        {rows.slice(current * PER_PAGE, (current + 1) * PER_PAGE).map((r) => (
          <TableRow key={r.id} sx={tableSx.row}>
            <TableCell><IconText>{when(r.at)}</IconText></TableCell>
            <TableCell><MedicineCell name={r.medicine.name} sub={r.what} /></TableCell>
            <TableCell>
              <Typography fontSize={13.5}>{r.who || '—'}</Typography>
              <Typography fontSize={11.5} color="text.secondary">
                {[r.contact, r.bill].filter(Boolean).map((t, i) => <Fragment key={t}>{i > 0 && ' · '}{t}</Fragment>)}
              </Typography>
            </TableCell>
            <TableCell>{r.doctor || '—'}</TableCell>
            <TableCell><Figure value={r.batchNumber} sub={r.expiryDate && `Exp ${formatExpiry(r.expiryDate)}`} /></TableCell>
            <TableCell align="right">{r.quantity > 0 ? r.quantity : ''}</TableCell>
            <TableCell align="right">{r.quantity < 0 ? -r.quantity : ''}</TableCell>
            <TableCell align="right"><Figure value={r.balance} /></TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}>{r.by || '—'}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </TablePageShell>
  );
}
