import {
  Alert,
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  Stack,
  Tab,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tabs,
  TextField,
  Typography,
} from '@mui/material';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { FormDialogTitle, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogPaperProps } from '@/components/DialogUI';
import type { LabCatalogItem } from '@/types/lab';
import { LAB_TEST_CATALOG } from './labTestCatalog';

const rs = (n: number) => `Rs. ${new Intl.NumberFormat('en-PK', { maximumFractionDigits: 2 }).format(n)}`;
const today = () => new Date().toLocaleDateString('en-CA');

/** One test row: price saved to the clinic's price list (new lab orders take it). */
function PriceRow({ testKey, name, specimen, saved, canEdit }: { testKey: string; name: string; specimen?: string; saved?: LabCatalogItem; canEdit: boolean }) {
  const qc = useQueryClient();
  const [price, setPrice] = useState(saved ? String(Number(saved.price)) : '');
  const save = useMutation({
    mutationFn: () => window.clinic.lab.saveCatalog({ id: saved?.id, key: testKey, name, specimen: specimen ?? null, price: Number(price || 0), isActive: true }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['lab-catalog'] }),
    meta: { toast: `${name}: price saved`, errorToast: 'Could not save the price.' },
  });
  const changed = price !== (saved ? String(Number(saved.price)) : '');
  return (
    <TableRow>
      <TableCell sx={{ fontWeight: 600 }}>{name}</TableCell>
      <TableCell sx={{ color: 'text.secondary' }}>{specimen}</TableCell>
      <TableCell sx={{ width: 160 }}>
        <TextField size="small" type="number" value={price} disabled={!canEdit} onChange={(e) => setPrice(e.target.value)} placeholder="Not set" slotProps={{ htmlInput: { min: 0 } }} />
      </TableCell>
      <TableCell sx={{ width: 90 }}>
        {canEdit && (
          <Button size="small" variant={changed ? 'contained' : 'text'} disabled={!changed || save.isPending || price === ''} onClick={() => save.mutate()}>
            Save
          </Button>
        )}
      </TableCell>
    </TableRow>
  );
}

/**
 * Lab test prices and lab income (CareFlow issue 14). Prices go to the DB
 * catalogue; a new lab order for a test takes its price, and the income report
 * adds up the orders of a period.
 */
export function LabPricesDialog({ canEdit, onClose }: { canEdit: boolean; onClose: () => void }): React.JSX.Element {
  const [tab, setTab] = useState<'prices' | 'income'>('prices');
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const catalog = useQuery({ queryKey: ['lab-catalog'], queryFn: () => window.clinic.lab.catalog(true) });
  const income = useQuery({ queryKey: ['lab-income', from, to], queryFn: () => window.clinic.lab.income(from, to), enabled: tab === 'income' });
  const byKey = new Map((catalog.data ?? []).map((c) => [c.key, c]));
  const r = income.data;
  return (
    <Dialog open onClose={onClose} fullWidth maxWidth="md" PaperProps={dialogPaperProps}>
      <FormDialogTitle title="Lab prices & income" subtitle="Set each test's price once; new orders take it, and the income report adds them up." />
      <DialogContent sx={dialogContentSx}>
        <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
          <Tab value="prices" label="Test prices" />
          <Tab value="income" label="Income" />
        </Tabs>
        {tab === 'prices' && (
          <>
            {catalog.isError && <Alert severity="error">Could not load the price list.</Alert>}
            {!canEdit && <Alert severity="info" sx={{ mb: 1 }}>Only the admin or lab technician can change prices.</Alert>}
            <Table size="small">
              <TableHead>
                <TableRow>
                  <TableCell>Test</TableCell>
                  <TableCell>Specimen</TableCell>
                  <TableCell>Price (Rs.)</TableCell>
                  <TableCell />
                </TableRow>
              </TableHead>
              <TableBody>
                {LAB_TEST_CATALOG.filter((t) => t.key !== 'custom').map((t) => (
                  <PriceRow key={`${t.key}-${byKey.get(t.key)?.id ?? 'new'}`} testKey={t.key} name={t.name} specimen={t.specimen} saved={byKey.get(t.key)} canEdit={canEdit} />
                ))}
              </TableBody>
            </Table>
          </>
        )}
        {tab === 'income' && (
          <Stack spacing={2}>
            <Stack direction="row" spacing={1.5}>
              <TextField size="small" type="date" label="From" value={from} onChange={(e) => setFrom(e.target.value || today())} slotProps={{ inputLabel: { shrink: true } }} />
              <TextField size="small" type="date" label="To" value={to} onChange={(e) => setTo(e.target.value || today())} slotProps={{ inputLabel: { shrink: true } }} />
            </Stack>
            {income.isError && <Alert severity="error">{(income.error as Error)?.message || 'Could not load the income report.'}</Alert>}
            {r && (
              <>
                <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: 'repeat(4, 1fr)' }}>
                  {[
                    ['Income', rs(r.totalIncome)],
                    ['Orders', String(r.totalOrders)],
                    ['Completed', String(r.completedOrders)],
                    ['Pending', String(r.pendingOrders)],
                  ].map(([l, v]) => (
                    <Box key={l} sx={{ p: 1.5, borderRadius: 2, border: '1px solid', borderColor: 'divider' }}>
                      <Typography variant="caption" color="text.secondary" fontWeight={700}>
                        {l}
                      </Typography>
                      <Typography fontWeight={800}>{v}</Typography>
                    </Box>
                  ))}
                </Box>
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Test</TableCell>
                      <TableCell align="right">Orders</TableCell>
                      <TableCell align="right">Income</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {r.byTest.map((b) => (
                      <TableRow key={b.test}>
                        <TableCell>{b.test}</TableCell>
                        <TableCell align="right">{b.count}</TableCell>
                        <TableCell align="right">{rs(b.totalIncome)}</TableCell>
                      </TableRow>
                    ))}
                    {r.byTest.length === 0 && (
                      <TableRow>
                        <TableCell colSpan={3} align="center" sx={{ color: 'text.secondary' }}>
                          No lab orders in these dates.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
                <Typography variant="caption" color="text.secondary">
                  Orders made before a test had a price count as Rs. 0.
                </Typography>
              </>
            )}
          </Stack>
        )}
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button onClick={onClose} sx={dialogCancelBtnSx}>
          Close
        </Button>
      </DialogActions>
    </Dialog>
  );
}
