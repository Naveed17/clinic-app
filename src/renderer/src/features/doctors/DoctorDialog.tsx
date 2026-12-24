import MedicalServicesOutlinedIcon from '@mui/icons-material/MedicalServicesOutlined';
import VisibilityOutlinedIcon from '@mui/icons-material/VisibilityOutlined';
import VisibilityOffOutlinedIcon from '@mui/icons-material/VisibilityOffOutlined';
import { zodResolver } from '@hookform/resolvers/zod';
import {
  Alert, Autocomplete, Box, Button, Dialog, DialogActions, DialogContent, Divider, FormControlLabel, IconButton,
  InputAdornment, Stack, Switch, TextField, Typography,
} from '@mui/material';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { z } from 'zod';
import {
  FormDialogTitle, SubmitButton, dialogActionsSx, dialogCancelBtnSx, dialogContentSx, dialogFormSx, dialogPaperProps,
  telInputDialogProps,
} from '@/components/DialogUI';
import { DoctorAvatarPicker } from '@/components/DoctorAvatar';
import { PhoneInputField } from '@/components/PhoneInputField';
import { doctorsService } from '@/services/doctors.service';
import { MEDICAL_SPECIALIZATIONS, type Doctor, type DoctorInput, type DoctorUpdateInput } from '@/types/doctor';

const baseSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required.'),
  lastName: z.string().trim().min(1, 'Last name is required.'),
  email: z.string().trim().email('Enter a valid email address.'),
  isActive: z.boolean(),
  specialization: z.string().trim().min(1, 'Specialization is required.'),
  qualification: z.string().trim(),
  experienceYears: z.coerce.number().int('Whole years only.').min(0, 'Cannot be less than 0.').max(60, 'At most 60 years.'),
  consultationFee: z.coerce.number().min(0, 'Cannot be less than 0.'),
  phone: z.string().trim(),
  bio: z.string().trim(),
});

type FormValues = z.infer<typeof baseSchema> & { password: string };

const createSchema: z.ZodType<FormValues> = baseSchema.extend({
  password: z.string().min(6, 'Password must be at least 6 characters.'),
});

const editSchema: z.ZodType<FormValues> = baseSchema.extend({
  password: z.string().refine((v) => !v || v.length >= 6, 'Password must be at least 6 characters.'),
});

const emptyValues: FormValues = {
  firstName: '',
  lastName: '',
  email: '',
  password: '',
  isActive: true,
  specialization: '',
  qualification: '',
  experienceYears: 0,
  consultationFee: 0,
  phone: '',
  bio: '',
};

function toFormValues(doctor?: Doctor): FormValues {
  if (!doctor) return emptyValues;
  return {
    firstName: doctor.firstName,
    lastName: doctor.lastName,
    email: doctor.email,
    password: '',
    isActive: doctor.isActive,
    specialization: doctor.doctorProfile?.specialization ?? '',
    qualification: doctor.doctorProfile?.qualification ?? '',
    experienceYears: doctor.doctorProfile?.experienceYears ?? 0,
    consultationFee: Number(doctor.doctorProfile?.consultationFee ?? 0),
    phone: doctor.doctorProfile?.phone ?? '',
    bio: doctor.doctorProfile?.bio ?? '',
  };
}

/** Add and edit, for the list and the profile page. */
export function DoctorDialog({ doctor, open, onClose }: { doctor?: Doctor; open: boolean; onClose: () => void }): React.JSX.Element {
  const queryClient = useQueryClient();
  const isEditing = Boolean(doctor);
  const schema: z.ZodType<FormValues> = isEditing ? editSchema : createSchema;

  const form = useForm<FormValues, unknown, FormValues>({
    resolver: zodResolver<FormValues, unknown, FormValues>(schema as any),
    defaultValues: emptyValues,
  });

  const [showPw, setShowPw] = useState(false);
  const [avatar, setAvatar] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: (values: FormValues) => {
      const profile = {
        specialization: values.specialization,
        qualification: values.qualification || undefined,
        experienceYears: values.experienceYears,
        consultationFee: values.consultationFee,
        phone: values.phone || undefined,
        bio: values.bio || undefined,
        avatar,
      };
      if (doctor) {
        const input: DoctorUpdateInput = {
          firstName: values.firstName, lastName: values.lastName,
          email: values.email, isActive: values.isActive,
          ...(values.password ? { password: values.password } : {}),
          ...profile,
        };
        return doctorsService.update(doctor.id, input);
      }
      return doctorsService.create({ ...values, ...profile } as DoctorInput);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['doctors'] });
      if (doctor) await queryClient.invalidateQueries({ queryKey: ['doctor', doctor.id] });
      onClose();
    },
    meta: {
      toast: doctor ? 'Doctor updated' : 'Doctor created',
      errorToast: 'Unable to save doctor.',
    },
  });
  const handleSubmit = (values: FormValues) => {
    mutation.mutate(values);
  };

  useEffect(() => {
    if (open) {
      form.reset(toFormValues(doctor));
      setShowPw(false);
      setAvatar(doctor?.doctorProfile?.avatar ?? null);
    }
  }, [form, open, doctor]);

  const { errors } = form.formState;

  return (
    <Dialog fullWidth maxWidth="sm" open={open} onClose={onClose} PaperProps={dialogPaperProps} {...telInputDialogProps}>
      <FormDialogTitle
        icon={<MedicalServicesOutlinedIcon />}
        title={isEditing ? 'Edit doctor' : 'Add doctor'}
        subtitle={isEditing ? 'Update doctor profile and account.' : 'Register a new doctor account.'}
      />
      <Box
        component="form"
        noValidate
        onSubmit={form.handleSubmit(handleSubmit)}
        sx={dialogFormSx}
      >
        <DialogContent sx={dialogContentSx}>
          <Stack spacing={2.5} sx={{ pt: 0.5 }}>
            {mutation.isError && <Alert severity="error">Unable to save. Please try again.</Alert>}

            <Typography fontSize={15} fontWeight={700}>Account</Typography>
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <TextField autoFocus fullWidth label="First name" error={Boolean(errors.firstName)} helperText={errors.firstName?.message} {...form.register('firstName')} />
              <TextField fullWidth label="Last name" error={Boolean(errors.lastName)} helperText={errors.lastName?.message} {...form.register('lastName')} />
            </Box>
            <TextField fullWidth label="Email" type="email" error={Boolean(errors.email)} helperText={errors.email?.message} {...form.register('email')} />
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <TextField fullWidth label={isEditing ? 'New password (optional)' : 'Password'} type={showPw ? 'text' : 'password'} error={Boolean(errors.password)} helperText={errors.password?.message} {...form.register('password')}
                slotProps={{ input: { endAdornment: <InputAdornment position="end"><IconButton size="small" aria-label={showPw ? 'Hide password' : 'Show password'} onClick={() => setShowPw(v => !v)} edge="end">{showPw ? <VisibilityOutlinedIcon fontSize="small" /> : <VisibilityOffOutlinedIcon fontSize="small" />}</IconButton></InputAdornment> } }}
              />
              <Controller
                control={form.control}
                name="isActive"
                render={({ field }) => (
                  <FormControlLabel sx={{ height: 50, ml: 0 }} control={<Switch checked={field.value} onChange={field.onChange} />} label="Active" />
                )}
              />
            </Box>

            <Divider />
            <Typography fontSize={15} fontWeight={700}>Doctor Profile</Typography>
            <DoctorAvatarPicker value={avatar} onChange={setAvatar} />

            <Controller
              control={form.control}
              name="specialization"
              render={({ field }) => (
                <Autocomplete
                  freeSolo
                  options={MEDICAL_SPECIALIZATIONS as unknown as string[]}
                  value={field.value || ''}
                  onChange={(_, newValue) => field.onChange(newValue || '')}
                  onInputChange={(_, newInputValue) => field.onChange(newInputValue || '')}
                  renderInput={(params) => (
                    <TextField
                      {...params}
                      fullWidth
                      label="Specialization"
                      placeholder="Select specialization (e.g. Cardiologist)"
                      error={Boolean(errors.specialization)}
                      helperText={errors.specialization?.message}
                    />
                  )}
                />
              )}
            />
            <Box sx={{ display: 'grid', gap: 2, gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' } }}>
              <TextField fullWidth label="Qualification (e.g. MBBS, MD)" {...form.register('qualification')} />
              <TextField
                fullWidth
                label="Experience (years)"
                type="number"
                error={Boolean(errors.experienceYears)}
                helperText={errors.experienceYears?.message}
                slotProps={{ htmlInput: { min: 0, max: 60, step: 1 } }}
                {...form.register('experienceYears', {
                  setValueAs: (value) => (value === '' ? 0 : Number(value)),
                })}
              />
            </Box>
            <TextField
              fullWidth
              label="Consultation fee"
              type="number"
              error={Boolean(errors.consultationFee)}
              helperText={errors.consultationFee?.message}
              slotProps={{
                htmlInput: { min: 0, step: 'any' },
                input: { startAdornment: <InputAdornment position="start">Rs.</InputAdornment> },
              }}
              {...form.register('consultationFee', {
                setValueAs: (value) => (value === '' ? 0 : Number(value)),
              })}
            />
            <Controller
              control={form.control}
              name="phone"
              render={({ field }) => (
                <PhoneInputField label="Contact phone" value={field.value ?? ''} onChange={field.onChange} />
              )}
            />
            <TextField fullWidth label="Bio" multiline minRows={2} {...form.register('bio')} />
          </Stack>
        </DialogContent>
        <DialogActions sx={dialogActionsSx}>
          <Button onClick={onClose} disabled={mutation.isPending} sx={dialogCancelBtnSx}>Cancel</Button>
          <SubmitButton type="submit" loading={mutation.isPending}>
            {isEditing ? 'Save changes' : 'Add doctor'}
          </SubmitButton>
        </DialogActions>
      </Box>
    </Dialog>
  );
}
