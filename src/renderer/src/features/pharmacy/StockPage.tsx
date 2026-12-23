import { useMemo, useState } from 'react';
import { Alert, Button, Chip, MenuItem, Stack, TextField, Typography } from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { SubmitButton } from '@/components/DialogUI';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import {
  SearchField, TableBody, TableCell, TableHead, TablePageShell, TablePager, TableRow, chipSx, tableSx,
} from '@/components/TableUI';
import { COUNT_REASONS, expiresSoon, formatStock, type StockBatch } from '@shared/pharmacy';
import { formatExpiry, money, num, pharmacyCall, typeLabel, usePharmacyQuery } from './pharmacyApi';
import { NumberField } from './PharmacyFields';
import { EmptyRow, Figure, IconText, MedicineCell } from './PharmacyTable';

const PER_PAGE = 25;
type Show = 'all' | 'soon' | 'expired';

const stateOf = (b: StockBatch): 'expired' | 'soon' | 'ok' =>
  b.expired ? 'expired' : b.expiryDate && expiresSoon(new Date(b.expiryDate)) ? 'soon' : 'ok';

/** What was typed for a batch, with the stock the screen showed at that moment. */
type Counted = Record<string, { text: string; expected: number }>;
const OTHER = 'Other';

export function StockPage(): React.JSX.Element {
  const qc = useQueryClient();
  const { data: batches = [], isLoading, isFetching, error } = usePharmacyQuery('stock.list', undefined);
  const [search, setSearch] = useState('');
  const [show, setShow] = useState<Show>('all');
  const [page, setPage] = useState(0);
  /** Id of the open count, so saving twice counts once. Null: only looking. */
  const [countId, setCountId] = useState<string | null>(null);
  const [counted, setCounted] = useState<Counted>({});
  const [reason, setReason] = useState<string>(COUNT_REASONS[0]);
  const [note, setNote] = useState('');

  function openCount(open: boolean): void {
    setCountId(open ? crypto.randomUUID() : null);
    setCounted({});
    setReason(COUNT_REASONS[0]);
    setNote('');
    mutation.reset();
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return batches.filter(
      (b) =>
        (countId !== null || b.quantity !== 0) &&
        (show === 'all' || stateOf(b) === show) &&
        [b.name, b.batchNumber, b.rack].some((v) => v?.toLowerCase().includes(q)),
    );
  }, [batches, search, show, countId]);
  const value = filtered.reduce((sum, b) => sum + Math.max(0, b.quantity) * b.unitCost, 0);
  // Sold from since it was typed: the count is dropped, and the row asks for it again.
  const isStale = (b: StockBatch): boolean => (counted[b.batchId]?.expected ?? b.quantity) !== b.quantity;
  const typed = batches.flatMap((b) => {
    const text = counted[b.batchId]?.text.trim();
    return text && !isStale(b) ? [{ batchId: b.batchId, expected: b.quantity, counted: num(text) }] : [];
  });
  const badCount = typed.some((l) => !(Number.isInteger(l.counted) && l.counted >= 0));
  const mutation = useMutation({
    mutationFn: () =>
      pharmacyCall('stock.count', {
        id: countId ?? '',
        reason: [reason === OTHER ? '' : reason, note.trim()].filter(Boolean).join(': '),
        lines: typed,
      }),
    onSuccess: () => openCount(false),
    // Also after a refusal: the row then shows the new stock.
    onSettled: () => qc.invalidateQueries({ queryKey: ['pharmacy'] }),
    meta: { toast: 'Stock saved', errorToast: false },
  });
  const current = Math.min(page, Math.max(0, Math.ceil(filtered.length / PER_PAGE) - 1));

  return (
    <TablePageShell
      title="Stock"
      subtitle={
        countId
          ? 'Type what is really on the shelf, in single units. Rows you leave empty do not change.'
          : 'Each batch on the shelf, the one that expires first on top.'
      }
      action={
        countId ? undefined : <Button variant="contained" onClick={() => openCount(true)}>Count or correct stock</Button>
      }
      toolbar={
        <>
          <SearchField
            value={search}
            onChange={(v) => { setSearch(v); setPage(0); }}
            placeholder="Search medicine, batch or rack"
            sx={{ flex: 1, maxWidth: 380 }}
          />
          <TextField select size="small" label="Show" value={show} sx={{ minWidth: 190 }}
            onChange={(e) => { setShow(e.target.value as Show); setPage(0); }}>
            <MenuItem value="all">All batches</MenuItem>
            <MenuItem value="soon">Expiring in 90 days</MenuItem>
            <MenuItem value="expired">Expired</MenuItem>
          </TextField>
          <Typography variant="body2" fontWeight={700} sx={{ ml: 'auto' }}>Value at cost: {money(value)}</Typography>
        </>
      }
      error={
        <>
          {error && <Alert severity="error" sx={{ m: 2 }}>{error.message}</Alert>}
          {countId && (
            <Stack direction="row" spacing={1.5} alignItems="center" flexWrap="wrap" useFlexGap sx={{ px: 2.5, py: 1.5, borderBottom: '1px solid', borderColor: 'divider' }}>
              <TextField select label="Reason" value={reason} onChange={(e) => setReason(e.target.value)} sx={{ minWidth: 200 }}>
                {COUNT_REASONS.map((r) => <MenuItem key={r} value={r}>{r}</MenuItem>)}
              </TextField>
              <TextField label="Note" required={reason === OTHER} value={note} onChange={(e) => setNote(e.target.value)} sx={{ flex: 1, minWidth: 160 }} />
              <Typography variant="body2" color="text.secondary">{typed.length} entered</Typography>
              <Button onClick={() => openCount(false)} disabled={mutation.isPending}>Cancel</Button>
              <SubmitButton
                loading={mutation.isPending}
                disabled={typed.length === 0 || badCount || (reason === OTHER && !note.trim())}
                onClick={() => mutation.mutate()}
              >
                Save stock
              </SubmitButton>
              {mutation.error && <Alert severity="error" sx={{ width: '100%' }}>{mutation.error.message}</Alert>}
            </Stack>
          )}
        </>
      }
      fetching={isFetching && !isLoading}
      pager={
        filtered.length > PER_PAGE
          ? <TablePager page={current} rowsPerPage={PER_PAGE} total={filtered.length} onPageChange={setPage} />
          : undefined
      }
    >
      <TableHead sx={tableSx.head}>
        <TableRow>
          <TableCell>Medicine</TableCell>
          <TableCell>Batch</TableCell>
          <TableCell>Expiry</TableCell>
          <TableCell>In stock</TableCell>
          {countId && <TableCell>Counted</TableCell>}
          <TableCell align="right">Cost</TableCell>
          <TableCell align="right">Sale price</TableCell>
          <TableCell align="right">Value at cost</TableCell>
          <TableCell>Rack</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {isLoading ? (
          <TableRowsSkeleton cols={countId ? 9 : 8} />
        ) : filtered.length === 0 ? (
          <EmptyRow cols={countId ? 9 : 8}>
            {batches.length === 0 ? 'No stock yet. Enter a purchase in Stock In, or add opening stock in Products.' : 'No batches found.'}
          </EmptyRow>
        ) : (
          filtered.slice(current * PER_PAGE, (current + 1) * PER_PAGE).map((b) => {
            const state = stateOf(b);
            return (
              <TableRow key={b.batchId} sx={tableSx.row}>
                <TableCell><MedicineCell name={b.name} sub={typeLabel(b.type)} /></TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>{b.batchNumber}</TableCell>
                <TableCell>
                  <IconText tone={state === 'expired' ? 'error' : state === 'soon' ? 'warning' : 'info'}>
                    {formatExpiry(b.expiryDate)}
                    {state !== 'ok' && (
                      <Chip size="small" color={state === 'expired' ? 'error' : 'warning'} label={state === 'expired' ? 'Expired' : 'Soon'} sx={{ ...chipSx, ml: 1 }} />
                    )}
                  </IconText>
                </TableCell>
                <TableCell sx={{ whiteSpace: 'nowrap' }}>
                  {formatStock(b.quantity, b.packs, b.baseUnit)}
                  {countId && b.quantity > 0 && b.packs.length > 0 && <Typography fontSize={11.5} color="text.secondary">{b.quantity} single</Typography>}
                </TableCell>
                {countId && (
                  <TableCell sx={{ width: 180 }}>
                    <NumberField
                      value={isStale(b) ? '' : (counted[b.batchId]?.text ?? '')}
                      helperText={isStale(b) ? 'Stock changed, count again' : undefined}
                      slotProps={{ htmlInput: { min: 0, step: 1, 'aria-label': `Counted ${b.name} ${b.batchNumber}` } }}
                      onChange={(e) => setCounted({ ...counted, [b.batchId]: { text: e.target.value, expected: b.quantity } })}
                    />
                  </TableCell>
                )}
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(b.unitCost)}</TableCell>
                <TableCell align="right" sx={{ whiteSpace: 'nowrap' }}>{money(b.salePrice)}</TableCell>
                <TableCell align="right"><Figure value={money(b.quantity * b.unitCost)} /></TableCell>
                <TableCell>{b.rack ?? '—'}</TableCell>
              </TableRow>
            );
          })
        )}
      </TableBody>
    </TablePageShell>
  );
}
