import AddOutlinedIcon from '@mui/icons-material/AddOutlined';
import CalendarMonthOutlinedIcon from '@mui/icons-material/CalendarMonthOutlined';
import DeleteOutlineIcon from '@mui/icons-material/DeleteOutline';
import EditOutlinedIcon from '@mui/icons-material/EditOutlined';
import OpenInNewOutlinedIcon from '@mui/icons-material/OpenInNewOutlined';
import {
  Alert,
  Box,
  Button,
  IconButton,
  Stack,
  Tooltip,
  Typography,
} from '@mui/material';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useEffect, useState } from 'react';
import { useDebounce } from '@/hooks/useDebounce';
import { useNavigate } from 'react-router-dom';
import { doctorsService } from '@/services/doctors.service';
import { useAuth } from '@/features/auth/AuthContext';
import type { Doctor } from '@/types/doctor';
import { DoctorDialog } from './DoctorDialog';
import { tableSx, actionBtnSx, TablePageShell, SearchField, TablePager, Table, TableHead, TableBody, TableRow, TableCell } from '@/components/TableUI';
import { TableRowsSkeleton } from '@/components/LoadingUI';
import { ConfirmDialog } from '@/components/DialogUI';
import { DoctorAvatar } from '@/components/DoctorAvatar';

export function DoctorsPage(): React.JSX.Element {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [page, setPage] = useState(0);
  const [rowsPerPage] = useState(10);
  const [dialogDoctor, setDialogDoctor] = useState<Doctor | undefined>();
  const [isDialogOpen, setDialogOpen] = useState(false);
  const [deleteDoctor, setDeleteDoctor] = useState<Doctor | undefined>();

  const doctorsQuery = useQuery({
    queryKey: ['doctors', { page, rowsPerPage, search: debouncedSearch }],
    queryFn: () => doctorsService.list({ page: page + 1, pageSize: rowsPerPage, search: debouncedSearch }),
    placeholderData: keepPreviousData,
  });
  const deleteMutation = useMutation({
    mutationFn: (id: string) => doctorsService.delete(id),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ['doctors'] }); setDeleteDoctor(undefined); },
    meta: { toast: 'Doctor deleted', errorToast: 'Unable to delete this doctor.' },
  });
  const doctors = doctorsQuery.data?.data ?? [];

  return (
    <>
      <TablePageShell
        title="Doctors"
        subtitle="Manage doctor accounts and profiles."
        action={
          <Button onClick={() => { setDialogDoctor(undefined); setDialogOpen(true); }} startIcon={<AddOutlinedIcon />} variant="contained" sx={{ borderRadius: 2, fontWeight: 600 }}>Add doctor</Button>
        }
        toolbar={<SearchField value={search} onChange={(v) => { setSearch(v); setPage(0); }} placeholder="Search by name, email, or specialization" sx={{ flex: 1, maxWidth: 360 }} />}
        pager={
          (doctorsQuery.data?.total ?? 0) > rowsPerPage ? (
            <TablePager page={page} rowsPerPage={rowsPerPage} total={doctorsQuery.data?.total ?? 0} onPageChange={setPage} />
          ) : undefined
        }
        error={doctorsQuery.isError && <Alert severity="error" sx={{ mx: 2, mb: 1 }}>Unable to load doctors.</Alert>}
        fetching={doctorsQuery.isFetching && !doctorsQuery.isLoading}
      >
        <TableHead sx={tableSx.head}>
          <TableRow>
            <TableCell>Doctor</TableCell>
            <TableCell>Specialization</TableCell>
            <TableCell>Qualification</TableCell>
            <TableCell>Experience</TableCell>
            <TableCell>Fee</TableCell>
            <TableCell>Status</TableCell>
            <TableCell align="right">Actions</TableCell>
          </TableRow>
        </TableHead>
        <TableBody>
          {doctorsQuery.isLoading ? (
            <TableRowsSkeleton cols={7} />
          ) : doctors.length === 0 ? (
            <TableRow><TableCell colSpan={7} sx={{ py: 6, textAlign: 'center', color: 'text.secondary', fontSize: 13 }}>No doctors found.</TableCell></TableRow>
          ) : (
            doctors.map((doc: Doctor) => {
              return (
                <TableRow key={doc.id} sx={tableSx.row}>
                  <TableCell>
                    <Stack direction="row" alignItems="center" spacing={1.5}>
                      <DoctorAvatar src={doc.doctorProfile?.avatar} name={`Dr. ${doc.firstName} ${doc.lastName}`} size={32} />
                      <Box>
                        <Typography fontSize={13.5} fontWeight={600}>Dr. {doc.firstName} {doc.lastName}</Typography>
                        <Typography variant="caption" color="text.secondary">{doc.email}</Typography>
                      </Box>
                    </Stack>
                  </TableCell>
                  <TableCell>{doc.doctorProfile?.specialization ?? '—'}</TableCell>
                  <TableCell>{doc.doctorProfile?.qualification ?? '—'}</TableCell>
                  <TableCell>{doc.doctorProfile ? `${doc.doctorProfile.experienceYears} yr${doc.doctorProfile.experienceYears !== 1 ? 's' : ''}` : '—'}</TableCell>
                  <TableCell>
                    {`Rs. ${new Intl.NumberFormat('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(Number(doc.doctorProfile?.consultationFee ?? 0))}`}
                  </TableCell>
                  <TableCell>
                    <Box sx={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 0.75,
                      px: 1,
                      py: 0.25,
                      borderRadius: '6px',
                      border: '1px solid',
                      borderColor: doc.isActive ? 'rgba(46,125,50,0.12)' : 'rgba(0,0,0,0.06)',
                      bgcolor: doc.isActive ? 'rgba(46,125,50,0.1)' : 'rgba(0,0,0,0.06)',
                    }}>
                      <Box component="span" sx={{ width: 7, height: 7, borderRadius: '50%', bgcolor: doc.isActive ? 'success.main' : 'text.disabled', flexShrink: 0 }} />
                      <Typography fontSize={12} fontWeight={600} color={doc.isActive ? 'success.dark' : 'text.secondary'}>{doc.isActive ? 'Active' : 'Inactive'}</Typography>
                    </Box>
                  </TableCell>
                  <TableCell align="right">
                    <Stack direction="row" gap={0.5} justifyContent="flex-end">
                      <Tooltip title="View details"><IconButton sx={actionBtnSx} onClick={() => navigate(`/doctors/${doc.id}`)}><OpenInNewOutlinedIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>
                      <Tooltip title="Edit schedule"><IconButton sx={actionBtnSx} onClick={() => navigate(`/schedule?doctorId=${doc.id}`)}><CalendarMonthOutlinedIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>
                      <Tooltip title="Edit"><IconButton sx={actionBtnSx} onClick={() => { setDialogDoctor(doc); setDialogOpen(true); }}><EditOutlinedIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>
                      <Tooltip title="Delete"><IconButton sx={actionBtnSx} onClick={() => setDeleteDoctor(doc)}><DeleteOutlineIcon sx={{ fontSize: 17 }} /></IconButton></Tooltip>
                    </Stack>
                  </TableCell>
                </TableRow>
              );
            })
          )}
        </TableBody>
      </TablePageShell>
      {isDialogOpen && <DoctorDialog open={isDialogOpen} doctor={dialogDoctor} onClose={() => setDialogOpen(false)} />}
      <ConfirmDialog
        open={Boolean(deleteDoctor)}
        title="Delete doctor?"
        message={deleteDoctor ? `Delete Dr. ${deleteDoctor.firstName} ${deleteDoctor.lastName}?` : ''}
        loading={deleteMutation.isPending}
        error={deleteMutation.isError ? <Alert severity="error" sx={{ mt: 2 }}>Unable to delete. This doctor may have linked appointments.</Alert> : undefined}
        onClose={() => setDeleteDoctor(undefined)}
        onConfirm={() => deleteDoctor && deleteMutation.mutate(deleteDoctor.id)}
      />
    </>
  );
}
