import { useMemo, useState } from 'react';
import {
  Alert, Box, Button, Dialog, DialogActions, DialogContent, LinearProgress, MenuItem, Stack,
  TableBody, TableCell, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import FileDownloadOutlinedIcon from '@mui/icons-material/FileDownloadOutlined';
import UploadFileOutlinedIcon from '@mui/icons-material/UploadFileOutlined';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogPaperProps,
} from '@/components/DialogUI';
import { tableSx } from '@/components/TableUI';
import type { ImportResult, ImportRow } from '@shared/pharmacy';
import { pharmacyCall } from './pharmacyApi';
import { CardTable, MedicineCell } from './PharmacyTable';
import {
  IMPORT_FIELDS, guessColumns, readRows, templateCsv, type ColumnMap, type FileUnit,
} from './productImport';
import { readSheet, type SheetRow } from './readSheet';

const CHUNK = 50;
const SHOWN = 100;
const UNITS: Array<{ value: FileUnit; label: string }> = [
  { value: 'base', label: 'Single (tablet, bottle…)' },
  { value: 'strip', label: 'Strip' },
  { value: 'box', label: 'Box' },
];

function downloadTemplate(): void {
  const url = URL.createObjectURL(new Blob([templateCsv()], { type: 'text/csv;charset=utf-8;' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'pharmacy-products-template.csv';
  link.click();
  URL.revokeObjectURL(url);
}

export function ProductImportDialog({ onClose }: { onClose: () => void }): React.JSX.Element {
  const qc = useQueryClient();
  const [fileName, setFileName] = useState('');
  const [sheet, setSheet] = useState<SheetRow[]>([]);
  const [columns, setColumns] = useState<ColumnMap>({});
  const [priceUnit, setPriceUnit] = useState<FileUnit>('base');
  const [quantityUnit, setQuantityUnit] = useState<FileUnit>('base');
  const [error, setError] = useState('');
  const [sent, setSent] = useState(0);
  const [result, setResult] = useState<ImportResult | null>(null);

  const header = sheet[0]?.cells ?? [];
  const rows = useMemo(
    () => (columns.name === undefined ? [] : readRows(sheet.slice(1), columns, priceUnit, quantityUnit)),
    [sheet, columns, priceUnit, quantityUnit],
  );
  const good = rows.filter((r) => r.row);
  const bad = rows.filter((r) => r.problems.length > 0);
  // Rows with a problem first: they are what has to be looked at.
  const shown = [...bad, ...good].slice(0, SHOWN);

  async function pick(file: File | undefined): Promise<void> {
    if (!file) return;
    setError('');
    setSheet([]);
    try {
      const data = await readSheet(file);
      if (data.length < 2) throw new Error('The file needs a heading row and at least one medicine.');
      setFileName(file.name);
      setSheet(data);
      setColumns(guessColumns(data[0]?.cells ?? []));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'This file could not be read.');
    }
  }

  const mutation = useMutation({
    mutationFn: async () => {
      const list = good.map((r) => r.row as ImportRow);
      const total: ImportResult = { created: 0, updated: 0, stockAdded: 0, stockSkipped: [], failed: [] };
      for (let i = 0; i < list.length; i += CHUNK) {
        const part = await pharmacyCall('products.import', { rows: list.slice(i, i + CHUNK) });
        total.created += part.created;
        total.updated += part.updated;
        total.stockAdded += part.stockAdded;
        total.stockSkipped.push(...part.stockSkipped);
        total.failed.push(...part.failed);
        setSent(Math.min(list.length, i + CHUNK));
      }
      return total;
    },
    onSuccess: setResult,
    onError: (err) =>
      setError(`${err.message} ${sent} of ${good.length} rows were done. You can press Import again: nothing is counted twice.`),
    onSettled: () => qc.invalidateQueries({ queryKey: ['pharmacy'] }),
    meta: { silent: true },
  });

  const notSaved = result ? [...result.failed, ...result.stockSkipped] : [];

  return (
    <Dialog open onClose={mutation.isPending ? undefined : onClose} fullWidth maxWidth="lg" PaperProps={dialogPaperProps}>
      <FormDialogTitle
        title="Import products"
        subtitle="From an Excel (.xlsx) or CSV file. Medicines already in the list are updated, not added twice."
      />
      <DialogContent sx={dialogContentSx}>
        {error && <Alert severity="error" sx={{ mb: 2 }}>{error}</Alert>}
        {result ? (
          <Stack spacing={2}>
            <Alert severity={notSaved.length ? 'warning' : 'success'}>
              {result.created} added, {result.updated} updated, {result.stockAdded} with opening stock.
              {result.failed.length > 0 && ` Not saved: ${result.failed.length}.`}
              {result.stockSkipped.length > 0 && ` Saved without the stock: ${result.stockSkipped.length}.`}
            </Alert>
            {notSaved.map((f) => (
              <Typography key={`${f.line}-${f.reason}`} variant="body2">
                Row {f.line} · {f.name}: {f.reason}
              </Typography>
            ))}
          </Stack>
        ) : (
          <Stack spacing={2.5}>
            <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap>
              <Button component="label" variant="contained" startIcon={<UploadFileOutlinedIcon />} disabled={mutation.isPending}>
                {fileName ? 'Choose another file' : 'Choose file'}
                <input
                  type="file"
                  hidden
                  accept=".xlsx,.csv,.txt"
                  onChange={(e) => {
                    void pick(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              </Button>
              <Button variant="outlined" startIcon={<FileDownloadOutlinedIcon />} onClick={downloadTemplate}>
                Download template
              </Button>
              {sheet.length > 0 && <Typography variant="body2">{fileName}</Typography>}
            </Stack>

            {sheet.length > 0 && (
              <>
                <Box>
                  <Typography fontWeight={700} sx={{ mb: 1 }}>Which column is which</Typography>
                  <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(auto-fill, minmax(170px, 1fr))' }}>
                    {IMPORT_FIELDS.map((f) => (
                      <TextField
                        key={f.key}
                        select
                        label={f.label}
                        required={f.key === 'name'}
                        value={columns[f.key] ?? ''}
                        slotProps={{ inputLabel: { shrink: true }, select: { displayEmpty: true } }}
                        onChange={(e) =>
                          setColumns({ ...columns, [f.key]: e.target.value === '' ? undefined : Number(e.target.value) })
                        }
                      >
                        <MenuItem value="">Not in file</MenuItem>
                        {header.map((h, i) => (
                          <MenuItem key={i} value={i}>{h || `Column ${i + 1}`}</MenuItem>
                        ))}
                      </TextField>
                    ))}
                  </Box>
                </Box>
                <Stack direction="row" spacing={1.5}>
                  <TextField select label="Prices in the file are for one" value={priceUnit} sx={{ minWidth: 230 }}
                    onChange={(e) => setPriceUnit(e.target.value as FileUnit)}>
                    {UNITS.map((u) => <MenuItem key={u.value} value={u.value}>{u.label}</MenuItem>)}
                  </TextField>
                  <TextField select label="Stock quantity is counted in" value={quantityUnit} sx={{ minWidth: 230 }}
                    onChange={(e) => setQuantityUnit(e.target.value as FileUnit)}>
                    {UNITS.map((u) => <MenuItem key={u.value} value={u.value}>{u.label}</MenuItem>)}
                  </TextField>
                </Stack>
                {columns.name === undefined ? (
                  <Alert severity="warning">Choose the column that has the medicine name.</Alert>
                ) : (
                  <>
                    <Alert severity={bad.length ? 'warning' : 'info'}>
                      Ready to import: {good.length}.
                      {bad.length > 0 && ` Left out because of a problem: ${bad.length}.`}
                    </Alert>
                    <CardTable>
                      <TableHead sx={tableSx.head}>
                        <TableRow>
                          <TableCell>Row</TableCell>
                          <TableCell>Medicine</TableCell>
                          <TableCell align="right">Sale price (single)</TableCell>
                          <TableCell align="right">Opening stock (single)</TableCell>
                          <TableCell>Problem</TableCell>
                        </TableRow>
                      </TableHead>
                      <TableBody>
                        {shown.map((r) => (
                          <TableRow key={r.line} sx={tableSx.row}>
                            <TableCell>{r.line}</TableCell>
                            <TableCell><MedicineCell wrap name={`${r.name || '—'}${r.row?.mg ? ` ${r.row.mg}mg` : ''}`} /></TableCell>
                            <TableCell align="right">{r.row?.salePrice ?? '—'}</TableCell>
                            <TableCell align="right">{r.row?.opening?.quantity ?? '—'}</TableCell>
                            <TableCell sx={{ color: 'error.main' }}>{r.problems.join('. ')}</TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </CardTable>
                    {rows.length > SHOWN && (
                      <Typography variant="body2" color="text.secondary">Showing {SHOWN} of {rows.length} rows.</Typography>
                    )}
                  </>
                )}
              </>
            )}
            {mutation.isPending && <LinearProgress variant="determinate" value={(sent / Math.max(1, good.length)) * 100} />}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>{result ? 'Close' : 'Cancel'}</Button>
        {!result && (
          <SubmitButton
            loading={mutation.isPending}
            disabled={good.length === 0}
            onClick={() => {
              setError('');
              setSent(0);
              mutation.mutate();
            }}
          >
            Import {good.length || ''} products
          </SubmitButton>
        )}
      </DialogActions>
    </Dialog>
  );
}
