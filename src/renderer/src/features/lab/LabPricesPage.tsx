import BiotechOutlinedIcon from '@mui/icons-material/BiotechOutlined';
import { Alert, Avatar, Box, Button, Chip, FormControl, InputLabel, MenuItem, Select, Stack, Tab, Tabs, TextField, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useBlocker } from 'react-router-dom';
import { ConfirmDialog } from '@/components/DialogUI';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import { SearchField, TableBody, TableCell, TableHead, TablePager, TablePageShell, TableRow, chipSx, tableSx } from '@/components/TableUI';
import { DateField } from '@/features/pharmacy/DateFields';
import type { LabCatalogItem } from '@/types/lab';
import { errorText } from '@/utils/errorText';
import { LAB_TEST_CATALOG } from './labTestCatalog';

const rs = (n: number) => `Rs. ${new Intl.NumberFormat('en-PK', { maximumFractionDigits: 2 }).format(n)}`;
const today = () => new Date().toLocaleDateString('en-CA');

const priceText = (saved?: LabCatalogItem) => (saved ? String(Number(saved.price)) : '');

const TESTS = LAB_TEST_CATALOG.filter((t) => t.key !== 'custom');
const ROWS_PER_PAGE = 10;
const countChipSx = { borderRadius: '6px', fontWeight: 600, fontSize: 11.5, height: 26, '& .MuiChip-label': { px: 1 } };

function TestName({ name }: { name: string }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25 }}>
      <Avatar sx={{ width: 34, height: 34, color: 'primary.main', bgcolor: (theme) => alpha(theme.palette.primary.main, 0.12) }}>
        <BiotechOutlinedIcon sx={{ fontSize: 18 }} />
      </Avatar>
      <Typography fontSize={13.5} fontWeight={600}>{name}</Typography>
    </Box>
  );
}

/** One test row: price saved to the clinic's price list (new lab orders take it). */
function PriceRow({
  testKey, name, specimen, saved, canEdit, typed, onType,
}: {
  testKey: string;
  name: string;
  specimen?: string;
  saved?: LabCatalogItem;
  canEdit: boolean;
  /** What was typed and not saved yet. */
  typed?: string;
  onType: (price: string | undefined) => void;
}) {
  const qc = useQueryClient();
  const price = typed ?? priceText(saved);
  const save = useMutation({
    mutationFn: () => window.clinic.lab.saveCatalog({ id: saved?.id, key: testKey, name, specimen: specimen ?? null, price: Number(price), isActive: true }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['lab-catalog'] });
      onType(undefined);
    },
    meta: { toast: `${name}: price saved`, errorToast: 'Could not save the price.' },
  });
  const changed = typed !== undefined;
  const error = !changed ? '' : price === '' ? 'Enter a price' : Number(price) < 0 ? 'Cannot be below 0' : '';
  const canSave = changed && !error && !save.isPending;
  return (
    <TableRow sx={tableSx.row}>
      <TableCell><TestName name={name} /></TableCell>
      <TableCell>{specimen}</TableCell>
      <TableCell>
        <Chip size="small" color={saved ? 'success' : 'warning'} label={saved ? 'PRICE SET' : 'NOT SET'} sx={chipSx} />
      </TableCell>
      <TableCell sx={{ width: 170 }}>
        <TextField
          size="small"
          type="number"
          value={price}
          disabled={!canEdit || save.isPending}
          onChange={(e) => onType(e.target.value === priceText(saved) ? undefined : e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && canSave) save.mutate();
          }}
          placeholder="Enter price"
          error={Boolean(error)}
          helperText={error}
          slotProps={{ htmlInput: { min: 0, 'aria-label': `${name} price` } }}
        />
      </TableCell>
      <TableCell align="right" sx={{ width: 110 }}>
        {canEdit && (
          <Button size="small" variant={changed ? 'contained' : 'outlined'} sx={{ borderRadius: 1.5, fontSize: 12, py: 0.25, px: 1.25 }} loading={save.isPending} disabled={!canSave} onClick={() => save.mutate()}>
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
export function LabPricesPage(): React.JSX.Element {
  const [tab, setTab] = useState<'prices' | 'income'>('prices');
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const [typed, setTyped] = useState<Record<string, string | undefined>>({});
  const [search, setSearch] = useState('');
  const [show, setShow] = useState<'ALL' | 'SET' | 'NOT_SET'>('ALL');
  const [page, setPage] = useState(0);
  const rangeError = from && to && from > to ? 'Must not be before From' : '';
  const catalog = useQuery({ queryKey: ['lab-catalog'], queryFn: () => window.clinic.lab.catalog(true), staleTime: 0 });
  const income = useQuery({
    queryKey: ['lab-income', from, to],
    queryFn: () => window.clinic.lab.income(from, to),
    staleTime: 0,
    enabled: tab === 'income' && Boolean(from && to) && !rangeError,
  });
  const byKey = new Map((catalog.data ?? []).map((c) => [c.key, c]));
  const r = income.data;
  const setCount = TESTS.filter((t) => byKey.has(t.key)).length;
  const q = search.trim().toLowerCase();
  const filtered = TESTS.filter(
    (t) => (!q || t.name.toLowerCase().includes(q)) && (show === 'ALL' || byKey.has(t.key) === (show === 'SET')),
  );
  // Saving under "Not set" takes the row out: the last page can become empty.
  const shownPage = Math.min(page, Math.max(0, Math.ceil(filtered.length / ROWS_PER_PAGE) - 1));

  const unsaved = Object.values(typed).some((p) => p !== undefined);
  // Logging out goes to the login page: that must not be held up.
  const leaving = useBlocker(({ currentLocation, nextLocation }) => unsaved && nextLocation.pathname !== currentLocation.pathname && nextLocation.pathname !== '/login');

  return (
    <>
      <TablePageShell
        title="Prices & income"
        subtitle="Lab test prices and what the lab earned."
        fetching={tab === 'income' ? income.isFetching : catalog.isFetching}
        action={
          <Tabs value={tab} onChange={(_, v) => setTab(v)}>
            <Tab value="prices" label="Test prices" />
            <Tab value="income" label="Income" />
          </Tabs>
        }
        toolbar={
          tab === 'prices' ? (
            <>
              <SearchField value={search} onChange={(v) => { setSearch(v); setPage(0); }} placeholder="Search by test" sx={{ flex: 1, maxWidth: 280 }} />
              <FormControl size="small" sx={{ minWidth: 150 }}>
                <InputLabel>Status</InputLabel>
                <Select label="Status" value={show} onChange={(e) => { setShow(e.target.value); setPage(0); }} sx={{ borderRadius: 2, fontSize: 13.5 }}>
                  <MenuItem value="ALL">All</MenuItem>
                  <MenuItem value="SET">Price set</MenuItem>
                  <MenuItem value="NOT_SET">Not set</MenuItem>
                </Select>
              </FormControl>
              <Stack direction="row" gap={1} sx={{ ml: 'auto' }}>
                <Chip label={`${setCount} Price set`} color="success" variant="outlined" sx={countChipSx} />
                <Chip label={`${TESTS.length - setCount} Not set`} color="warning" variant="outlined" sx={countChipSx} />
              </Stack>
            </>
          ) : (
            <>
              <DateField size="small" label="From" value={from} onChange={setFrom} sx={{ width: 190 }} />
              <DateField size="small" label="To" value={to} onChange={setTo} sx={{ width: 190 }} {...(rangeError ? { error: true, helperText: rangeError } : {})} />
            </>
          )
        }
        error={
          tab === 'prices' ? (
            catalog.isError && <Alert severity="error" sx={{ mx: 2, mt: 2 }}>Could not load the price list.</Alert>
          ) : income.isError ? (
            <Alert severity="error" sx={{ mx: 2, mt: 2 }}>{errorText((income.error as Error)?.message || 'Could not load the income report.')}</Alert>
          ) : (
            r && (
              <Box sx={{ px: 2, pt: 2, display: 'grid', gap: 1.5, gridTemplateColumns: { xs: 'repeat(2, 1fr)', sm: 'repeat(4, 1fr)' } }}>
                {[
                  ['Income', rs(r.totalIncome)],
                  ['Orders', String(r.totalOrders)],
                  ['Completed', String(r.completedOrders)],
                  ['Pending', String(r.pendingOrders)],
                ].map(([l, v]) => (
                  <Box key={l} sx={{ p: 1.5, borderRadius: 1, border: '1px solid', borderColor: 'divider', bgcolor: (theme) => alpha(theme.palette.primary.main, 0.05) }}>
                    <Typography variant="caption" color="text.secondary">
                      {l}
                    </Typography>
                    <Typography fontSize={17} fontWeight={700}>{v}</Typography>
                  </Box>
                ))}
              </Box>
            )
          )
        }
        pager={
          tab === 'prices' ? (
            filtered.length > ROWS_PER_PAGE ? (
              <TablePager page={shownPage} rowsPerPage={ROWS_PER_PAGE} total={filtered.length} onPageChange={setPage} />
            ) : undefined
          ) : r ? (
            <Typography variant="caption" color="text.secondary" sx={{ display: 'block', px: 2.5, py: 1.25 }}>
              Orders made before a test had a price count as Rs. 0.
            </Typography>
          ) : undefined
        }
      >
        {tab === 'prices' ? (
          <>
            <TableHead sx={tableSx.head}>
              <TableRow>
                <TableCell>Test</TableCell>
                <TableCell>Specimen</TableCell>
                <TableCell>Status</TableCell>
                <TableCell>Price (Rs.)</TableCell>
                <TableCell align="right">Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {catalog.isLoading ? (
                <TableRowsSkeleton cols={5} />
              ) : filtered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} sx={{ py: 6, textAlign: 'center', color: 'text.secondary', fontSize: 13 }}>No tests found.</TableCell>
                </TableRow>
              ) : (
                filtered.slice(shownPage * ROWS_PER_PAGE, (shownPage + 1) * ROWS_PER_PAGE).map((t) => (
                  <PriceRow
                    key={t.key}
                    testKey={t.key}
                    name={t.name}
                    specimen={t.specimen}
                    saved={byKey.get(t.key)}
                    // Without the saved prices, one could be typed over an unseen one.
                    canEdit={catalog.isSuccess}
                    typed={typed[t.key]}
                    onType={(p) => setTyped((prev) => ({ ...prev, [t.key]: p }))}
                  />
                ))
              )}
            </TableBody>
          </>
        ) : (
          <>
            <TableHead sx={tableSx.head}>
              <TableRow>
                <TableCell>Test</TableCell>
                <TableCell align="right">Orders</TableCell>
                <TableCell align="right">Income</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {income.isLoading && <TableRowsSkeleton cols={3} />}
              {r?.byTest.map((b) => (
                <TableRow key={b.test} sx={tableSx.row}>
                  <TableCell><TestName name={b.test} /></TableCell>
                  <TableCell align="right">{b.count}</TableCell>
                  <TableCell align="right">{rs(b.totalIncome)}</TableCell>
                </TableRow>
              ))}
              {r?.byTest.length === 0 && (
                <TableRow>
                  <TableCell colSpan={3} sx={{ py: 6, textAlign: 'center', color: 'text.secondary', fontSize: 13 }}>
                    No lab orders in these dates.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </>
        )}
      </TablePageShell>

      <ConfirmDialog
        open={leaving.state === 'blocked'}
        title="Leave without saving?"
        message="The prices you typed and did not save will be lost."
        confirmLabel="Leave"
        cancelLabel="Keep editing"
        onClose={() => leaving.reset?.()}
        onConfirm={() => leaving.proceed?.()}
      />
    </>
  );
}
