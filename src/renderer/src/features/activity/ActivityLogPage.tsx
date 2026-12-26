import { useState } from 'react';
import { Alert, Chip, MenuItem, TableBody, TableCell, TableHead, TableRow, TextField, Typography } from '@mui/material';
import SettingsSuggestOutlinedIcon from '@mui/icons-material/SettingsSuggestOutlined';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import { SearchField, TablePager, TablePageShell, chipSx, tableSx } from '@/components/TableUI';
import { PeriodPicker } from '@/features/pharmacy/PeriodPicker';
import { todayYmd } from '@/features/pharmacy/pharmacyApi';
import { EmptyRow, IconText, NameCell } from '@/features/pharmacy/PharmacyTable';
import type { ActivityInput, ActivityPage } from '@shared/activity';

const PER_PAGE = 25;
const when = (iso: string): string =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const selectProps = { select: { displayEmpty: true }, inputLabel: { shrink: true } } as const;

async function load(input: ActivityInput): Promise<ActivityPage> {
  if (!window.clinic?.activity) throw new Error('Please restart CareFlow to see the Activity Log.');
  return window.clinic.activity.list(input);
}

/** Admin only: who did what, the newest first. */
export function ActivityLogPage(): React.JSX.Element {
  const [filter, setFilter] = useState({ from: todayYmd(), to: todayYmd(), search: '', area: '', userId: '' });
  const [page, setPage] = useState(0);
  const change = (next: Partial<typeof filter>): void => {
    setFilter((f) => ({ ...f, ...next }));
    setPage(0);
  };
  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: ['activity', filter, page],
    queryFn: () => load({ ...filter, page, perPage: PER_PAGE }),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
  const people = data?.people ?? [];
  const filtered = Boolean(filter.search || filter.area || filter.userId);

  return (
    <TablePageShell
      title="Activity Log"
      subtitle="Who did what on this PC, and on the PCs that work through it."
      action={<PeriodPicker value={filter} onChange={(from, to) => change({ from, to })} />}
      toolbar={
        <>
          <SearchField value={filter.search} onChange={(search) => change({ search })} placeholder="Search patient, bill, medicine..." sx={{ minWidth: 280 }} />
          <TextField select size="small" label="User" value={filter.userId} onChange={(e) => change({ userId: e.target.value })} sx={{ minWidth: 190 }} slotProps={selectProps}>
            <MenuItem value="">All users</MenuItem>
            {/* A user without an entry in the chosen days is not in the list, but stays chosen. */}
            {filter.userId && !people.some((p) => p.id === filter.userId) && <MenuItem value={filter.userId}>Chosen user</MenuItem>}
            {people.map((p) => <MenuItem key={p.id} value={p.id}>{p.name}</MenuItem>)}
          </TextField>
          <TextField select size="small" label="Area" value={filter.area} onChange={(e) => change({ area: e.target.value })} sx={{ minWidth: 170 }} slotProps={selectProps}>
            <MenuItem value="">All areas</MenuItem>
            {(data?.areas ?? (filter.area ? [filter.area] : [])).map((a) => <MenuItem key={a} value={a}>{a}</MenuItem>)}
          </TextField>
        </>
      }
      error={error && <Alert severity="error" sx={{ m: 2 }}>{error.message}</Alert>}
      fetching={isFetching && !isLoading}
      pager={data && data.total > PER_PAGE ? <TablePager page={page} rowsPerPage={PER_PAGE} total={data.total} onPageChange={setPage} /> : undefined}
      sx={{ pb: 9 }}
    >
      <TableHead sx={tableSx.head}>
        <TableRow>
          <TableCell>Time</TableCell>
          <TableCell>User</TableCell>
          <TableCell>Area</TableCell>
          <TableCell>Activity</TableCell>
          <TableCell>Details</TableCell>
        </TableRow>
      </TableHead>
      <TableBody>
        {isLoading && <TableRowsSkeleton cols={5} />}
        {data && data.rows.length === 0 && (
          <EmptyRow cols={5}>{filtered ? 'Nothing matches these filters.' : 'Nothing was done in this period.'}</EmptyRow>
        )}
        {data?.rows.map((r) => (
          <TableRow key={r.id} sx={tableSx.row}>
            <TableCell><IconText>{when(r.at)}</IconText></TableCell>
            <TableCell>{r.who ? <NameCell name={r.who} /> : <NameCell name="Nobody logged in" icon={<SettingsSuggestOutlinedIcon />} tone="info" />}</TableCell>
            <TableCell><Chip size="small" variant="outlined" label={r.area} sx={chipSx} /></TableCell>
            <TableCell sx={{ whiteSpace: 'nowrap' }}><Typography fontSize={13.5} fontWeight={600}>{r.title}</Typography></TableCell>
            <TableCell sx={{ overflowWrap: 'anywhere' }}>{r.text || '—'}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </TablePageShell>
  );
}
